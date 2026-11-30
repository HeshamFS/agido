import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Activity } from '../src/shared/contracts.ts';
import { conversationsOf, visibleIn } from '../src/shared/crew/visibility.ts';
import { activityIn, conversationStream } from '../src/web/lib/crew-chat.ts';
import { initialStreamState, streamReducer } from '../src/web/lib/streams.ts';
import { createCrewRuntime } from '../src/server/crew/runtime.ts';
import type { Pool } from 'pg';
import { groupAddressee } from '../src/shared/crew/mentions.ts';
import { crewTools, toolRefusal } from '../src/runtime/crew/index.ts';
import { allScope } from '../src/shared/crew/scope.ts';
import type { RuntimeAgent } from '../src/shared/crew/runtime.ts';

test('live events show only in the conversation their turn is bound to', () => {
  const thread = randomUUID();
  const writer = randomUUID();
  const job = randomUUID();
  const writerFresh = randomUUID();
  const writerEvent = conversationsOf({ conversationId: writer }, thread);
  const jobEvent = conversationsOf({ conversationId: job }, thread);
  const mainEvent = conversationsOf(null, thread);
  const delegated = conversationsOf({ conversationId: job, originConversationId: thread }, thread);
  assert.equal(visibleIn(writerEvent, writer), true);
  assert.equal(visibleIn(writerEvent, thread), false);
  assert.equal(visibleIn(writerEvent, job), false);
  assert.equal(visibleIn(jobEvent, writer), false);
  assert.equal(visibleIn(mainEvent, thread), true);
  assert.equal(visibleIn(mainEvent, writer), false);
  assert.equal(visibleIn(delegated, thread), true);
  assert.equal(visibleIn(delegated, job), true);
  assert.equal(visibleIn(delegated, writer), false);
  assert.equal(visibleIn(writerEvent, writerFresh), false);
  assert.equal(visibleIn(undefined, thread), false);
  assert.equal(visibleIn(writerEvent, undefined), false);
  const item = (turnId: string, conversations?: string[]) =>
    ({
      turnId,
      taskId: null,
      title: null,
      step: null,
      site: null,
      since: new Date().toISOString(),
      doing: 'model',
      quietSince: new Date().toISOString(),
      ...(conversations ? { conversations } : {}),
    }) as Activity;
  const items = [
    item('writer', writerEvent),
    item('main', mainEvent),
    item('job', jobEvent),
    item('unannotated'),
  ];
  assert.deepEqual(
    activityIn(items, writer).map((entry) => entry.turnId),
    ['writer'],
  );
  assert.deepEqual(
    activityIn(items, thread).map((entry) => entry.turnId),
    ['main'],
  );
  assert.deepEqual(activityIn(items, writerFresh), []);
});

test('a fresh agent conversation keeps no buffered text from the retired one', () => {
  const thread = randomUUID();
  const agent = randomUUID();
  const retired = randomUUID();
  const fresh = randomUUID();
  let state = streamReducer(initialStreamState, {
    type: 'thread',
    threadId: conversationStream(thread, agent, retired),
  });
  state = streamReducer(state, {
    type: 'delta',
    threadId: conversationStream(thread, agent, retired),
    turnId: randomUUID(),
    text: 'Synthetic retired text',
    streamId: 'synthetic-stream',
  });
  assert.equal(Object.keys(state.active).length, 1);
  state = streamReducer(state, {
    type: 'persisted',
    threadId: conversationStream(thread, agent, fresh),
    streamIds: [],
  });
  assert.deepEqual(state.active, {});
  assert.equal(conversationStream(thread, undefined, thread), thread);
});

test('recalled messages are dropped when the turn has no source message', async () => {
  const runtime = createCrewRuntime(
    {
      query: async () => {
        throw new Error('No query is expected.');
      },
    } as unknown as Pool,
    'synthetic-owner',
  );
  assert.deepEqual(
    await runtime.relatedIn(null, [{ id: randomUUID(), role: 'user', text: 'Synthetic' }]),
    [],
  );
});

test('the first mentioned member answers, otherwise the replied member or the lead', () => {
  const agents = [
    { id: 'writer', name: 'Writer' },
    { id: 'hunter', name: 'Job Hunter' },
    { id: 'job', name: 'Job' },
    { id: 'inbox', name: 'Inbox' },
    { id: 'sigma', name: '\u039f\u03a3' },
    { id: 'sage', name: 'Sage' },
    { id: 'cafe', name: 'Caf\u00e9' },
    { id: 'cafe-composed', name: 'Cafe\u0301' },
    { id: 'cafe-writer', name: 'Caf\u00e9 Writer' },
  ];
  const cases: Array<[string, string[], string | null, string]> = [
    ['@Writer tighten the second paragraph', ['writer', 'hunter'], null, 'writer'],
    ['@Job Hunter is the Leiden post still open?', ['writer', 'hunter'], null, 'hunter'],
    ['@job hunter, lower case', ['writer', 'hunter'], null, 'hunter'],
    ['@Job, the short name', ['writer', 'job'], null, 'job'],
    ['@Job Hunter check the posting', ['writer', 'job'], null, 'lead'],
    ['@Job Hunter look, then @Writer read', ['writer', 'job'], null, 'writer'],
    ['@writer and @Job Hunter, check the second paragraph', ['writer', 'hunter'], null, 'writer'],
    ['@Inbox sort the mail, then @Job Hunter look', ['writer', 'hunter'], null, 'hunter'],
    ["What's next?", ['writer', 'hunter'], null, 'lead'],
    ['@Inbox sort the landlord mail', ['writer', 'hunter'], null, 'lead'],
    ['mail me at someone@Writer.example', ['writer', 'hunter'], null, 'lead'],
    ['@Writers is no member', ['writer', 'hunter'], null, 'lead'],
    ['@\u03bf\u03c3 please', ['writer', 'sigma'], null, 'sigma'],
    ['@\u039f\u03a3 please', ['writer', 'sigma'], null, 'sigma'],
    ['@\u03bf\u03c2 please', ['writer', 'sigma'], null, 'sigma'],
    ['@\u017fage, the long s', ['writer', 'sage'], null, 'sage'],
    ['@Caf\u00e9 opens late', ['cafe', 'cafe-composed'], null, 'lead'],
    ['@Cafe\u0301 opens late', ['cafe', 'cafe-composed'], null, 'lead'],
    ['@Caf\u00e9 opens late, @Writer reads', ['cafe', 'cafe-composed', 'writer'], null, 'writer'],
    ['@Cafe\u0301 Writer please', ['cafe-writer', 'cafe-composed'], null, 'cafe-writer'],
    ['no mention in this reply', ['writer', 'hunter'], 'writer', 'writer'],
    ['no mention in this reply', ['writer', 'hunter'], 'inbox', 'lead'],
    ['@Job Hunter wins over the reply', ['writer', 'hunter'], 'writer', 'hunter'],
  ];
  for (const [text, members, replied, expected] of cases)
    assert.equal(groupAddressee(text, agents, members, 'lead', replied), expected, text);
  for (const [name, text] of [
    ['Caf\u00e9', '@Cafe\u0301 please'],
    ['Caf\u00e9', '@Caf\u00e9 please'],
    ['Cafe\u0301', '@Caf\u00e9 please'],
  ])
    assert.equal(groupAddressee(text, [{ id: 'cafe', name }], ['cafe'], 'lead'), 'cafe', text);
});

test('a primary agent in a group is offered and allowed no group-barred tool', () => {
  const primary: RuntimeAgent = {
    id: 'primary',
    name: 'Primary',
    role: '',
    persona: '',
    primary: true,
    place: 'group',
    scope: allScope,
    roster: [],
  };
  const barred = ['task', 'sign_in', 'pay', 'computer', 'files'];
  const tools = (names: string[]) =>
    names.map((name) => ({ name, description: name, parameters: {} as never }));
  for (const name of barred) assert.ok(toolRefusal(primary, name), name);
  assert.equal(toolRefusal(primary, 'crew'), undefined);
  assert.deepEqual(
    crewTools(primary, tools([...barred, 'crew', 'send_message'])).map((tool) => tool.name),
    ['crew', 'send_message'],
  );
  assert.deepEqual(
    crewTools({ ...primary, place: 'chat' }, tools(barred)).map((tool) => tool.name),
    barred,
  );
});

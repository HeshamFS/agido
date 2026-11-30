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
    { id: 'sigma', name: 'ΟΣ' },
    { id: 'sage', name: 'Sage' },
    { id: 'cafe', name: 'Café' },
    { id: 'cafe-composed', name: 'Café' },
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
    ['@οσ please', ['writer', 'sigma'], null, 'sigma'],
    ['@ΟΣ please', ['writer', 'sigma'], null, 'sigma'],
    ['@ος please', ['writer', 'sigma'], null, 'sigma'],
    ['@ſage, the long s', ['writer', 'sage'], null, 'sage'],
    ['@Café opens late', ['cafe', 'cafe-composed'], null, 'lead'],
    ['@Café opens late', ['cafe', 'cafe-composed'], null, 'lead'],
    ['@Café opens late, @Writer reads', ['cafe', 'cafe-composed', 'writer'], null, 'writer'],
    ['no mention in this reply', ['writer', 'hunter'], 'writer', 'writer'],
    ['no mention in this reply', ['writer', 'hunter'], 'inbox', 'lead'],
    ['@Job Hunter wins over the reply', ['writer', 'hunter'], 'writer', 'hunter'],
  ];
  for (const [text, members, replied, expected] of cases)
    assert.equal(groupAddressee(text, agents, members, 'lead', replied), expected, text);
});

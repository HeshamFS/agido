import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Activity } from '../src/shared/contracts.ts';
import { conversationsOf, visibleIn } from '../src/shared/crew/visibility.ts';
import { activityIn } from '../src/web/lib/crew-chat.ts';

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
    activityIn(items, writer, thread).map((entry) => entry.turnId),
    ['writer'],
  );
  assert.deepEqual(
    activityIn(items, thread, thread).map((entry) => entry.turnId),
    ['main', 'unannotated'],
  );
  assert.deepEqual(activityIn(items, writerFresh, thread), []);
});

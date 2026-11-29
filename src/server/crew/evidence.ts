import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool } from 'pg';
import { withdrawnSql } from '../turn-chain.ts';

export const otherConversationMessages = 10;

const acting = new AsyncLocalStorage<string>();

export function actingTrust<
  T extends { check(turn: { turnId: string }, ...rest: never[]): Promise<unknown> },
>(trust: T): T {
  const check = ((turn: { turnId: string }, ...rest: never[]) =>
    acting.run(turn.turnId, () => trust.check(turn, ...rest))) as T['check'];
  return { ...trust, check };
}

interface Binding {
  agent_id: string | null;
  place: string | null;
  conversation_id: string | null;
  origin_conversation_id: string | null;
}

const columns = 'ct.agent_id,ct.place,ct.conversation_id,ct.origin_conversation_id';

export async function ownerWordsScope(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  threadId: string,
  requestIds: string[],
  taskId: string | null,
) {
  const legacy = (row: Binding | undefined): Binding =>
    row?.conversation_id
      ? row
      : {
          agent_id: null,
          place: 'legacy',
          conversation_id: threadId,
          origin_conversation_id: null,
        };
  const candidates = (
    await pool.query<Binding>(
      `SELECT ${columns} FROM messages m
       LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
       WHERE m.owner_id=$1 AND m.id=ANY($2::uuid[])`,
      [ownerId, requestIds],
    )
  ).rows.map(legacy);
  const turnId = acting.getStore();
  const authority = taskId
    ? (
        await pool.query<Binding>(
          `SELECT ${columns} FROM tasks t
           LEFT JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
           WHERE t.id=$1 AND t.owner_id=$2`,
          [taskId, ownerId],
        )
      ).rows[0]
    : turnId
      ? (
          await pool.query<Binding>(
            `SELECT ${columns} FROM (SELECT 1) one
             LEFT JOIN crew_turns ct ON ct.owner_id=$1 AND ct.turn_id=$2`,
            [ownerId, turnId],
          )
        ).rows[0]
      : candidates[0];
  const active = Boolean(
    (await pool.query('SELECT 1 FROM crew_activation WHERE owner_id=$1', [ownerId])).rowCount,
  );
  const unresolved = active && !authority?.conversation_id;
  const scope = legacy(authority);
  const group = scope.place === 'group';
  const inside = (binding: Binding) =>
    (binding.conversation_id === scope.conversation_id ||
      binding.conversation_id === scope.origin_conversation_id) &&
    ((!group && binding.place !== 'group') || binding.agent_id === scope.agent_id);
  return [
    scope.conversation_id,
    scope.origin_conversation_id,
    scope.agent_id,
    group,
    unresolved || !candidates.every(inside),
  ];
}

export function ownerWordsSql(first: number) {
  const [conversation, origin, agent, group, mixed] = [0, 1, 2, 3, 4].map(
    (offset) => `$${first + offset}`,
  );
  return {
    inside: (message: string) =>
      `(NOT ${mixed}::boolean AND COALESCE((SELECT (ct.conversation_id=${conversation}::uuid OR ct.conversation_id IS NOT DISTINCT FROM ${origin}::uuid)
         AND ((NOT ${group}::boolean AND ct.place<>'group') OR ct.agent_id IS NOT DISTINCT FROM ${agent}::uuid)
         FROM crew_turns ct WHERE ct.owner_id=${message}.owner_id AND ct.turn_id=${message}.turn_id),
       ${message}.thread_id=${conversation}::uuid OR ${message}.thread_id IS NOT DISTINCT FROM ${origin}::uuid))`,
    others: `(SELECT v.id FROM visible v JOIN messages o ON o.id=v.id,cleared
           WHERE NOT v.inside AND o.role='user' AND o.text<>'' AND o.approval_answer IS NULL AND NOT ${withdrawnSql('o')}
           AND o.text NOT IN (SELECT task->>'title' FROM messages offer,jsonb_array_elements(offer.suggestions->'tasks') task
             WHERE offer.owner_id=o.owner_id AND offer.thread_id=o.thread_id AND offer.suggestions IS NOT NULL AND task->>'title' IS NOT NULL)
           AND v.created_at>=cleared.at AND v.created_at>now()-interval '24 hours'
           ORDER BY v.created_at DESC,v.id DESC LIMIT ${otherConversationMessages})`,
  };
}

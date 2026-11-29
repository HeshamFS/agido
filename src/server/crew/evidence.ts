import type { Pool } from 'pg';

export const otherConversationMessages = 10;

interface ActingBinding {
  agent_id: string | null;
  place: string | null;
  conversation_id: string | null;
  origin_conversation_id: string | null;
}

export async function ownerWordsScope(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  threadId: string,
  requestIds: string[],
  taskId: string | null,
) {
  const { rows } = taskId
    ? await pool.query<ActingBinding>(
        `SELECT ct.agent_id,ct.place,ct.conversation_id,ct.origin_conversation_id FROM tasks t
         LEFT JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
         WHERE t.id=$1 AND t.owner_id=$2`,
        [taskId, ownerId],
      )
    : await pool.query<ActingBinding>(
        `SELECT ct.agent_id,ct.place,ct.conversation_id,ct.origin_conversation_id FROM messages m
         LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
         WHERE m.owner_id=$1 AND m.id=ANY($2::uuid[])`,
        [ownerId, requestIds],
      );
  const bindings = rows.map((row) =>
    row.conversation_id
      ? row
      : {
          agent_id: null,
          place: 'legacy',
          conversation_id: threadId,
          origin_conversation_id: null,
        },
  );
  const acting = bindings[0] ?? {
    agent_id: null,
    place: 'legacy',
    conversation_id: threadId,
    origin_conversation_id: null,
  };
  const key = (binding: ActingBinding) =>
    `${binding.conversation_id}:${binding.place === 'group' ? (binding.agent_id ?? 'primary') : ''}`;
  return [
    acting.conversation_id,
    acting.origin_conversation_id,
    acting.agent_id,
    acting.place === 'group',
    new Set(bindings.map(key)).size > 1,
  ];
}

export function ownerWordsSql(first: number) {
  const [conversation, origin, agent, group, mixed] = [0, 1, 2, 3, 4].map(
    (offset) => `$${first + offset}`,
  );
  return {
    inside: (message: string) =>
      `(NOT ${mixed}::boolean AND COALESCE((SELECT (ct.conversation_id=${conversation}::uuid OR ct.conversation_id IS NOT DISTINCT FROM ${origin}::uuid)
         AND (NOT ${group}::boolean OR ct.agent_id IS NOT DISTINCT FROM ${agent}::uuid)
         FROM crew_turns ct WHERE ct.owner_id=${message}.owner_id AND ct.turn_id=${message}.turn_id),
       ${message}.thread_id=${conversation}::uuid OR ${message}.thread_id IS NOT DISTINCT FROM ${origin}::uuid))`,
    others: `(SELECT v.id FROM visible v,cleared WHERE NOT v.inside AND v.role='user' AND v.created_at>=cleared.at
           AND v.created_at>now()-interval '24 hours'
           ORDER BY v.created_at DESC,v.id DESC LIMIT ${otherConversationMessages})`,
  };
}

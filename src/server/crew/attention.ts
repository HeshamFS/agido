import type { Pool } from 'pg';
import {
  primarySeenError,
  type AttentionState,
  type CrewAgent,
} from '../../shared/crew/contract.ts';
import { laterSupersedingTurnSql, waitingTurnSql } from '../turn-chain.ts';
import { otherGroupMemberSql, withMemberSupersession } from './bindings.ts';
import {
  archivedError,
  archivedGroupError,
  crewFailure,
  missingAgentError,
  uuidPattern,
} from './admission.ts';

export interface Attention {
  state: AttentionState;
  unread: number;
}

export const primaryKey = 'primary';

export function attentionState(
  needsYou: boolean,
  working: boolean,
  unread: number,
): AttentionState {
  if (needsYou) return 'needs_you';
  if (working) return 'working';
  return unread > 0 ? 'unread' : 'idle';
}

const memberWaitingSql = (() => {
  const waiting = waitingTurnSql('u');
  const newer = 'newer.started_at>=u.started_at';
  if (!waiting.includes(newer))
    throw new Error('The waiting-turn predicate changed, so the crew member rule cannot apply.');
  return waiting.replace(
    newer,
    `(${newer} AND NOT ${otherGroupMemberSql('u.owner_id', 'newer.id', 'u.id')})`,
  );
})();

export async function readAttention(pool: Pool, ownerId: string) {
  const [flags, unread, groupUnread] = await Promise.all([
    pool.query<{ agent_id: string | null; needs: boolean; working: boolean }>(
      `SELECT ct.agent_id,
         COALESCE(bool_or((${memberWaitingSql}) AND CASE u.waiting_reason
           WHEN 'approval' THEN EXISTS (SELECT 1 FROM approvals p WHERE p.owner_id=u.owner_id AND p.turn_id=u.id AND p.status='pending')
           WHEN 'question' THEN NOT ${withMemberSupersession(laterSupersedingTurnSql, laterSupersedingTurnSql)}
           ELSE true END),false) AS needs,
         COALESCE(bool_or(u.status IN ('queued','running')),false) AS working
       FROM turns u
       JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
       LEFT JOIN crew_agents a ON a.owner_id=ct.owner_id AND a.id=ct.agent_id
       WHERE u.owner_id=$1 AND u.status IN ('queued','running','waiting') AND NOT u.withdrawn
         AND (ct.agent_id IS NULL OR ct.place<>'chat' OR ct.conversation_id=a.session_id)
       GROUP BY ct.agent_id`,
      [ownerId],
    ),
    pool.query<{ id: string; unread: number }>(
      `SELECT a.id,count(*)::int AS unread
       FROM crew_agents a
       JOIN crew_turns ct ON ct.owner_id=a.owner_id AND ct.agent_id=a.id AND ct.conversation_id=a.session_id
       JOIN messages m ON m.owner_id=a.owner_id AND m.turn_id=ct.turn_id
       WHERE a.owner_id=$1 AND a.archived_at IS NULL AND NOT a.is_primary
         AND m.role='assistant' AND m.hidden_at IS NULL
         AND (a.seen_at IS NULL OR m.created_at>a.seen_at)
       GROUP BY a.id`,
      [ownerId],
    ),
    pool.query<{ id: string; unread: number }>(
      `SELECT g.id,count(m.id)::int AS unread
       FROM crew_groups g
       LEFT JOIN crew_turns ct ON ct.owner_id=g.owner_id AND ct.conversation_id=g.session_id AND ct.place='group'
       LEFT JOIN messages m ON m.owner_id=ct.owner_id AND m.turn_id=ct.turn_id
         AND m.role='assistant' AND m.hidden_at IS NULL AND (g.seen_at IS NULL OR m.created_at>g.seen_at)
       WHERE g.owner_id=$1 AND g.archived_at IS NULL
       GROUP BY g.id`,
      [ownerId],
    ),
  ]);
  const unreadBy = new Map(unread.rows.map((row) => [row.id, row.unread]));
  const groupUnreadBy = new Map(groupUnread.rows.map((row) => [row.id, row.unread]));
  const flagsBy = new Map(flags.rows.map((row) => [row.agent_id ?? primaryKey, row]));
  const of = (agent: Pick<CrewAgent, 'id' | 'isPrimary'>): Attention => {
    const key = agent.isPrimary ? primaryKey : agent.id;
    const flag = flagsBy.get(key);
    const count = agent.isPrimary ? 0 : (unreadBy.get(agent.id) ?? 0);
    return {
      state: attentionState(flag?.needs ?? false, flag?.working ?? false, count),
      unread: count,
    };
  };
  return Object.assign(of, { group: (id: string) => groupUnreadBy.get(id) ?? 0 });
}

export interface SeenInput {
  targetId: string;
  conversationId: string;
  messageId: string;
}

export async function markSeen(pool: Pool, ownerId: string, input: SeenInput) {
  const { targetId, conversationId, messageId } = input;
  if (!uuidPattern.test(targetId)) throw crewFailure(404, missingAgentError);
  const group = (
    await pool.query<{ name: string; session_id: string; archived: boolean }>(
      'SELECT name,session_id,archived_at IS NOT NULL AS archived FROM crew_groups WHERE owner_id=$1 AND id=$2',
      [ownerId, targetId],
    )
  ).rows[0];
  if (group) return markGroupSeen(pool, ownerId, targetId, group, input);
  const row = (
    await pool.query<{
      name: string;
      is_primary: boolean;
      archived_at: Date | null;
      session_id: string | null;
    }>(
      'SELECT name,is_primary,archived_at,session_id FROM crew_agents WHERE owner_id=$1 AND id=$2',
      [ownerId, targetId],
    )
  ).rows[0];
  if (!row) throw crewFailure(404, missingAgentError);
  if (row.is_primary) throw crewFailure(400, primarySeenError);
  if (row.archived_at) throw crewFailure(409, archivedError(row.name));
  if (!uuidPattern.test(conversationId) || row.session_id !== conversationId)
    return { ok: true as const, advanced: false };
  if (!uuidPattern.test(messageId)) throw crewFailure(404, 'This message is not in this chat.');
  const result = await pool.query(
    `UPDATE crew_agents a SET seen_at=GREATEST(COALESCE(a.seen_at,m.created_at),m.created_at)
     FROM messages m JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
     WHERE a.owner_id=$1 AND a.id=$2 AND a.archived_at IS NULL AND a.session_id=$3
       AND m.owner_id=a.owner_id AND m.id=$4 AND m.role='assistant' AND m.hidden_at IS NULL
       AND m.created_at<=now() AND ct.agent_id=a.id AND ct.conversation_id=$3`,
    [ownerId, targetId, conversationId, messageId],
  );
  if (!result.rowCount) throw crewFailure(404, 'This message is not in this chat.');
  return { ok: true as const, advanced: true };
}

async function markGroupSeen(
  pool: Pool,
  ownerId: string,
  groupId: string,
  group: { name: string; session_id: string; archived: boolean },
  input: SeenInput,
) {
  if (group.archived) throw crewFailure(409, archivedGroupError(group.name));
  if (!uuidPattern.test(input.conversationId) || group.session_id !== input.conversationId)
    return { ok: true as const, advanced: false };
  if (!uuidPattern.test(input.messageId))
    throw crewFailure(404, 'This message is not in this chat.');
  const result = await pool.query(
    `UPDATE crew_groups g SET seen_at=GREATEST(COALESCE(g.seen_at,m.created_at),m.created_at)
     FROM messages m JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
     WHERE g.owner_id=$1 AND g.id=$2 AND g.archived_at IS NULL AND g.session_id=$3
       AND m.owner_id=g.owner_id AND m.id=$4 AND m.role='assistant' AND m.hidden_at IS NULL
       AND m.created_at<=now() AND ct.place='group' AND ct.conversation_id=$3`,
    [ownerId, groupId, input.conversationId, input.messageId],
  );
  if (!result.rowCount) throw crewFailure(404, 'This message is not in this chat.');
  return { ok: true as const, advanced: true };
}

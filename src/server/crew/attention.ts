import type { Pool } from 'pg';
import {
  primarySeenError,
  type AttentionState,
  type CrewAgent,
} from '../../shared/crew/contract.ts';
import { laterSupersedingTurnSql, waitingTurnSql } from '../turn-chain.ts';
import { archivedError, crewFailure, missingAgentError, uuidPattern } from './admission.ts';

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

export async function readAttention(pool: Pool, ownerId: string) {
  const [flags, unread] = await Promise.all([
    pool.query<{ agent_id: string | null; needs: boolean; working: boolean }>(
      `SELECT ct.agent_id,
         COALESCE(bool_or((${waitingTurnSql('u')}) AND CASE u.waiting_reason
           WHEN 'approval' THEN EXISTS (SELECT 1 FROM approvals p WHERE p.owner_id=u.owner_id AND p.turn_id=u.id AND p.status='pending')
           WHEN 'question' THEN NOT ${laterSupersedingTurnSql}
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
  ]);
  const unreadBy = new Map(unread.rows.map((row) => [row.id, row.unread]));
  const flagsBy = new Map(flags.rows.map((row) => [row.agent_id ?? primaryKey, row]));
  return (agent: Pick<CrewAgent, 'id' | 'isPrimary'>): Attention => {
    const key = agent.isPrimary ? primaryKey : agent.id;
    const flag = flagsBy.get(key);
    const count = agent.isPrimary ? 0 : (unreadBy.get(agent.id) ?? 0);
    return {
      state: attentionState(flag?.needs ?? false, flag?.working ?? false, count),
      unread: count,
    };
  };
}

export interface SeenInput {
  targetId: string;
  conversationId: string;
  messageId: string;
}

export async function markSeen(pool: Pool, ownerId: string, input: SeenInput) {
  const { targetId, conversationId, messageId } = input;
  if (!uuidPattern.test(targetId)) throw crewFailure(404, missingAgentError);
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
  const eligible = `m.owner_id=a.owner_id AND m.role='assistant' AND m.hidden_at IS NULL AND m.created_at<=now()
       AND ct.agent_id=a.id AND ct.conversation_id=$3`;
  const result = await pool.query(
    `UPDATE crew_agents a SET seen_at=GREATEST(COALESCE(a.seen_at,reached.at),reached.at)
     FROM (
       SELECT max(m.created_at) AS at
       FROM crew_agents a
       JOIN messages m ON m.owner_id=a.owner_id
       JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
       WHERE a.owner_id=$1 AND a.id=$2 AND ${eligible}
         AND date_trunc('milliseconds',m.created_at)<=(
           SELECT date_trunc('milliseconds',x.created_at) FROM messages x
           JOIN crew_turns xt ON xt.owner_id=x.owner_id AND xt.turn_id=x.turn_id
           WHERE x.owner_id=$1 AND x.id=$4 AND x.role='assistant' AND x.hidden_at IS NULL
             AND x.created_at<=now() AND xt.agent_id=$2 AND xt.conversation_id=$3)
     ) reached
     WHERE a.owner_id=$1 AND a.id=$2 AND a.archived_at IS NULL AND a.session_id=$3 AND reached.at IS NOT NULL`,
    [ownerId, targetId, conversationId, messageId],
  );
  if (!result.rowCount) throw crewFailure(404, 'This message is not in this chat.');
  return { ok: true as const, advanced: true };
}

import type { Pool, PoolClient } from 'pg';
import { conversationsOf, visibleIn } from '../../shared/crew/visibility.ts';
import { logFailure } from '../failure-log.ts';
import { admitAgent } from './admission.ts';
import { unboundTurnError } from './bindings.ts';

const agentActions = new Set([
  'memory_find',
  'memory_read',
  'memory_learn',
  'history_search',
  'skill_read',
  'skill_overlays',
  'skill_save',
  'skill_patch',
  'channels_get',
  'usage_get',
  'bug_report_draft',
  'bug_report_send',
]);

const primaryOnlyActions: Array<[(action: string) => boolean, string]> = [
  [(action) => action.startsWith('schedule_'), 'Schedules'],
  [(action) => action === 'limits_update', 'Spending limits'],
  [(action) => action === 'models_get' || action === 'model_select', 'Model settings'],
  [(action) => action.startsWith('notification_preferences_'), 'Notification preferences'],
  [(action) => action === 'memory_control' || action === 'memory_forget', 'Memory controls'],
  [(action) => action.startsWith('prepared_'), 'Prepared work'],
];

export const unknownActionError = (name: string) =>
  `${name} cannot run this action: it is not one an agent can use in this version. Nothing was run or changed.`;

export function primaryOnlyGroup(action: string) {
  return primaryOnlyActions.find(([matches]) => matches(action))?.[1];
}
export function createCrewGuard(pool: Pool, ownerId: string) {
  async function boundAgent(turnId: string) {
    const row = (
      await pool.query<{
        bound: boolean;
        agent_id: string | null;
        name: string | null;
        is_primary: boolean | null;
        activated: boolean;
      }>(
        `SELECT ct.turn_id IS NOT NULL AS bound,ct.agent_id,ca.name,ca.is_primary,
           EXISTS (SELECT 1 FROM crew_activation WHERE owner_id=$1) AS activated
         FROM (SELECT 1) one
         LEFT JOIN crew_turns ct ON ct.owner_id=$1 AND ct.turn_id=$2
         LEFT JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id`,
        [ownerId, turnId],
      )
    ).rows[0]!;
    if (!row.bound && row.activated) throw new Error(unboundTurnError);
    return row.agent_id && !row.is_primary ? (row.name ?? 'This agent') : undefined;
  }

  function refusal(name: string, group: string, action: string) {
    return new Error(
      `${group} are for the primary agent only in this version, so ${name} cannot run ${action}. Nothing was run or changed.`,
    );
  }

  return {
    async manage(turn: { turnId: string }, action: string) {
      const name = await boundAgent(turn.turnId);
      if (!name || agentActions.has(action)) return;
      const group = primaryOnlyGroup(action);
      if (group) throw refusal(name, group, action);
      const error = new Error(unknownActionError(name));
      logFailure('crew_manage_refused', error, { actionLength: action.length });
      throw error;
    },
    async integration(turn: { turnId: string }, action: string) {
      if (!action.startsWith('COMPUTER_') && !action.startsWith('LOCAL_FILES_')) {
        await boundAgent(turn.turnId);
        return;
      }
      const name = await boundAgent(turn.turnId);
      if (name) throw refusal(name, 'The computer and local files', action);
    },
    async taskReply<T extends { id: string }>(
      client: PoolClient,
      threadId: string,
      conversationId: string,
      target: T | undefined,
    ) {
      if (!target) return undefined;
      const bound = (
        await client.query<{
          agent_id: string | null;
          conversation_id: string;
          origin_conversation_id: string | null;
        }>(
          'SELECT agent_id,conversation_id,origin_conversation_id FROM crew_turns WHERE owner_id=$1 AND turn_id=$2',
          [ownerId, target.id],
        )
      ).rows[0];
      const binding = bound && {
        conversationId: bound.conversation_id,
        originConversationId: bound.origin_conversation_id,
      };
      if (!visibleIn(conversationsOf(binding, threadId), conversationId)) return undefined;
      if (bound?.agent_id) await admitAgent(client, ownerId, { agentId: bound.agent_id }, false);
      return target;
    },
  };
}

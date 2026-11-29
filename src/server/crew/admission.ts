import type { PoolClient } from 'pg';
import { isAllScope, type CrewScope } from '../../shared/crew/scope.ts';

type Query = Pick<PoolClient, 'query'>;

export const restrictedChatError = "This agent's limits take effect in the next update.";
export const missingAgentError = 'This agent does not exist.';
export const staleChatError = 'This chat was started fresh. Reload it before sending.';

export const archivedError = (name: string) => `${name} is archived.`;

export function crewFailure(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function admitAgent(
  client: Query,
  ownerId: string,
  binding: { agentId: string | null; place?: string; conversationId?: string },
  explicit = true,
) {
  if (!binding.agentId) return undefined;
  const agent = (
    await client.query<{
      name: string;
      is_primary: boolean;
      scope: CrewScope;
      archived_at: Date | null;
      session_id: string | null;
    }>(
      'SELECT name,is_primary,scope,archived_at,session_id FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR SHARE',
      [ownerId, binding.agentId],
    )
  ).rows[0];
  if (!agent) throw crewFailure(404, missingAgentError);
  if (agent.archived_at) throw crewFailure(409, archivedError(agent.name));
  if (!explicit) return agent;
  if (!agent.is_primary && !isAllScope(agent.scope)) throw crewFailure(409, restrictedChatError);
  if (binding.place === 'chat' && binding.conversationId !== agent.session_id)
    throw crewFailure(409, staleChatError);
  return agent;
}

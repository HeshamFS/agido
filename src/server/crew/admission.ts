import type { PoolClient } from 'pg';
import { isAllScope, type CrewScope } from '../../shared/crew/scope.ts';

type Query = Pick<PoolClient, 'query'>;

export const restrictedChatError = "This agent's limits take effect in the next update.";
export const missingAgentError = 'This agent does not exist.';

export const archivedError = (name: string) => `${name} is archived.`;

export function crewFailure(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function admitAgent(client: Query, ownerId: string, agentId: string) {
  const agent = (
    await client.query<{
      name: string;
      is_primary: boolean;
      scope: CrewScope;
      archived_at: Date | null;
    }>(
      'SELECT name,is_primary,scope,archived_at FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR SHARE',
      [ownerId, agentId],
    )
  ).rows[0];
  if (!agent) throw crewFailure(404, missingAgentError);
  if (agent.archived_at) throw crewFailure(409, archivedError(agent.name));
  if (!agent.is_primary && !isAllScope(agent.scope)) throw crewFailure(409, restrictedChatError);
  return agent;
}

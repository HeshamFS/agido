import type { PoolClient } from 'pg';
import type { CrewScope } from '../../shared/crew/scope.ts';

type Query = Pick<PoolClient, 'query'>;

export const missingAgentError = 'This agent does not exist.';
export const staleChatError = 'This chat was started fresh. Reload it before sending.';
export const missingGroupError = 'This group does not exist.';
export const archivedGroupError = (name: string) =>
  `The group '${name}' is archived, so nothing was changed.`;
export const groupMemberError = (agent: string, group: string) =>
  `${agent} is no longer in the group '${group}', so nothing was sent.`;
export const groupMemberRequiredError =
  'Work in a group must name one of its members, so nothing was sent.';

export const archivedError = (name: string) => `${name} is archived.`;

export function crewFailure(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function admitGroupMember(
  client: Query,
  ownerId: string,
  agent: { id: string; name: string },
  sessionId: string | undefined,
) {
  const group = uuidPattern.test(sessionId ?? '')
    ? (
        await client.query<{ name: string; member: boolean; archived: boolean }>(
          `SELECT name,$3::uuid=ANY(members) AS member,archived_at IS NOT NULL AS archived
           FROM crew_groups WHERE owner_id=$1 AND session_id=$2 FOR SHARE`,
          [ownerId, sessionId, agent.id],
        )
      ).rows[0]
    : undefined;
  if (!group) throw crewFailure(404, missingGroupError);
  if (group.archived) throw crewFailure(409, archivedGroupError(group.name));
  if (!group.member) throw crewFailure(409, groupMemberError(agent.name, group.name));
}

export async function admitAgent(
  client: Query,
  ownerId: string,
  binding: { agentId: string | null; place?: string; conversationId?: string },
  explicit = true,
) {
  if (binding.place === 'group' && !binding.agentId)
    throw crewFailure(400, groupMemberRequiredError);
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
  if (binding.place === 'group')
    await admitGroupMember(
      client,
      ownerId,
      { id: binding.agentId, name: agent.name },
      binding.conversationId,
    );
  if (!explicit) return agent;
  if (binding.place === 'chat' && binding.conversationId !== agent.session_id)
    throw crewFailure(409, staleChatError);
  return agent;
}

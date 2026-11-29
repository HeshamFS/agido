import type { PoolClient } from 'pg';
import { archivedError, crewFailure } from './admission.ts';
import { unboundTurnError, type TurnBinding } from './bindings.ts';

type Query = Pick<PoolClient, 'query'>;

interface Acting {
  bound: boolean;
  activated: boolean;
  agent_id: string | null;
  place: string | null;
  conversation_id: string | null;
  name: string | null;
  is_primary: boolean | null;
  archived: boolean;
  chat: boolean;
}

async function actingTurn(client: Query, ownerId: string, turnId: string) {
  return (
    await client.query<Acting>(
      `SELECT ct.turn_id IS NOT NULL AS bound,EXISTS (SELECT 1 FROM crew_activation a WHERE a.owner_id=u.owner_id) AS activated,
         ct.agent_id,ct.place,ct.conversation_id,ca.name,ca.is_primary,ca.archived_at IS NOT NULL AS archived,
         (u.session_id=u.thread_id OR EXISTS (SELECT 1 FROM crew_sessions cs
           WHERE cs.owner_id=u.owner_id AND cs.session_id=u.session_id AND cs.kind='chat')) AS chat
       FROM turns u
       LEFT JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
       LEFT JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id
       WHERE u.owner_id=$1 AND u.id=$2`,
      [ownerId, turnId],
    )
  ).rows[0];
}

async function ownedTasks(client: Query, ownerId: string, agentId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const { rows } = await client.query<{ id: string }>(
    `SELECT t.id FROM tasks t JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
     WHERE t.owner_id=$1 AND t.id=ANY($2::uuid[]) AND ct.agent_id=$3`,
    [ownerId, ids, agentId],
  );
  return new Set(rows.map((row) => row.id));
}

export async function crewTaskRules(
  client: Query,
  ownerId: string,
  turnId: string,
  request: { action: string; id?: string; ids?: string[] },
) {
  const acting = await actingTurn(client, ownerId, turnId);
  if (!acting || (acting.activated && !acting.bound)) throw crewFailure(409, unboundTurnError);
  const agentId = acting.agent_id && !acting.is_primary ? acting.agent_id : null;
  const chat = acting.chat;
  if (agentId) {
    const name = acting.name ?? 'This agent';
    if (acting.archived || acting.name === null) throw crewFailure(409, archivedError(name));
    if (acting.place === 'group' || acting.place === 'note')
      throw crewFailure(400, 'Tasks are not available in this conversation.');
    if (chat && request.action === 'stop' && !request.id)
      throw crewFailure(
        400,
        `${name} can stop only its own tasks: name the task to stop. Nothing was stopped.`,
      );
    const named = request.action === 'reply' ? (request.ids ?? []) : request.id ? [request.id] : [];
    const owned = await ownedTasks(client, ownerId, agentId, named);
    if (named.some((id) => !owned.has(id)))
      throw crewFailure(403, `${name} can work only on its own tasks. Nothing was changed.`);
  }
  return {
    chat,
    async visible<T extends { id: string }>(tasks: T[]) {
      if (!agentId) return tasks;
      const owned = await ownedTasks(
        client,
        ownerId,
        agentId,
        tasks.map((task) => task.id),
      );
      return tasks.filter((task) => owned.has(task.id));
    },
  };
}

export async function crewTaskStart(
  client: Query,
  ownerId: string,
  turnId: string,
  taskId: string,
): Promise<TurnBinding | undefined> {
  const acting = await actingTurn(client, ownerId, turnId);
  if (!acting?.agent_id || acting.is_primary || !acting.conversation_id) return undefined;
  await client.query(
    "INSERT INTO crew_sessions(session_id,owner_id,agent_id,kind) VALUES($1,$2,$3,'task')",
    [taskId, ownerId, acting.agent_id],
  );
  return { agentId: acting.agent_id, place: 'task', conversationId: acting.conversation_id };
}

export async function crewTaskDelivery(
  client: Query,
  ownerId: string,
  taskTurnId: string,
): Promise<TurnBinding | undefined> {
  const bound = (
    await client.query<{
      agent_id: string | null;
      conversation_id: string;
      origin_conversation_id: string | null;
    }>(
      'SELECT agent_id,conversation_id,origin_conversation_id FROM crew_turns WHERE owner_id=$1 AND turn_id=$2',
      [ownerId, taskTurnId],
    )
  ).rows[0];
  if (!bound?.agent_id) return undefined;
  return {
    agentId: bound.agent_id,
    place: 'task',
    conversationId: bound.conversation_id,
    originConversationId: bound.origin_conversation_id,
  };
}

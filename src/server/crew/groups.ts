import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import {
  archiveGroupSchema,
  createGroupSchema,
  groupLeadError,
  updateGroupSchema,
  type CrewArchiveBlocker,
  type CrewGroup,
} from '../../shared/crew/contract.ts';
import { transaction } from '../transaction.ts';
import {
  archivedError,
  archivedGroupError,
  crewFailure,
  missingAgentError,
  missingGroupError,
  uuidPattern,
} from './admission.ts';
import type { AgentControls, CancelTurns } from './chats.ts';

type Query = Pick<PoolClient, 'query'>;

export { archivedGroupError, missingGroupError };
export const primaryMemberError =
  'The primary agent cannot join a group in M1: a group is made of your other agents.';
export const staleGroupError =
  'This group was changed somewhere else, so nothing was saved. Reload it and make your change again.';
export const leadLeftError =
  'The new members leave out the lead. Choose a new lead from the new members in the same change.';
export const groupHref = (groupId: string) => `/crew#group-${groupId}`;

interface GroupRow {
  id: string;
  name: string;
  session_id: string;
  members: string[];
  lead_agent_id: string;
  revision: number;
  created_at: Date;
  archived_at: Date | null;
}

const groupColumns =
  'id,name,session_id,members::text[] AS members,lead_agent_id,revision,created_at,archived_at';

function view(row: GroupRow): CrewGroup {
  return {
    id: row.id,
    name: row.name,
    members: row.members,
    leadAgentId: row.lead_agent_id,
    sessionId: row.session_id,
    revision: row.revision,
    createdAt: row.created_at.toISOString(),
  };
}

function translate(error: unknown, name: string): never {
  const database = error as { code?: string; constraint?: string };
  if (database.code === '23505' && database.constraint === 'crew_groups_active_name')
    throw crewFailure(409, `An active group is already called ${name}.`);
  throw error;
}

async function admitMembers(client: Query, ownerId: string, members: string[]) {
  const { rows } = await client.query<{
    id: string;
    name: string;
    is_primary: boolean;
    archived_at: Date | null;
  }>(
    `SELECT id,name,is_primary,archived_at FROM crew_agents
     WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE`,
    [ownerId, members],
  );
  if (rows.length !== new Set(members).size) throw crewFailure(404, missingAgentError);
  if (rows.some((row) => row.is_primary)) throw crewFailure(400, primaryMemberError);
  const archived = rows.find((row) => row.archived_at);
  if (archived) throw crewFailure(409, archivedError(archived.name));
}

async function activeGroup(client: Query, ownerId: string, groupId: string, lock: string) {
  const group = (
    await client.query<GroupRow>(
      `SELECT ${groupColumns} FROM crew_groups WHERE owner_id=$1 AND id=$2 ${lock}`,
      [ownerId, groupId],
    )
  ).rows[0];
  if (!group) throw crewFailure(404, missingGroupError);
  if (group.archived_at) throw crewFailure(409, archivedGroupError(group.name));
  return group;
}

const findGroup = (client: Query, ownerId: string, groupId: string) =>
  activeGroup(client, ownerId, groupId, '');

const lockGroup = (client: Query, ownerId: string, groupId: string) =>
  activeGroup(client, ownerId, groupId, 'FOR UPDATE');

async function cancelGroupTurns(
  client: Query,
  ownerId: string,
  sessionId: string,
  agentId: string | null,
  cancel: CancelTurns,
) {
  const { rows } = await client.query<{ id: string }>(
    `SELECT u.id FROM turns u
     LEFT JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
     WHERE u.owner_id=$1 AND u.status IN ('queued','running','waiting')
       AND CASE WHEN $3::uuid IS NULL THEN u.session_id=$2 OR ct.conversation_id=$2
           ELSE ct.place='group' AND ct.agent_id=$3 AND ct.conversation_id=$2 END
     ORDER BY u.created_at,u.id`,
    [ownerId, sessionId, agentId],
  );
  const cancelled = await cancel(rows.map((row) => row.id));
  if (cancelled.length)
    await client.query(
      "UPDATE approvals SET status='expired' WHERE owner_id=$1 AND status='pending' AND turn_id=ANY($2::uuid[])",
      [ownerId, cancelled],
    );
  return cancelled;
}

export async function readGroups(pool: Pool, ownerId: string) {
  const { rows } = await pool.query<GroupRow>(
    `SELECT ${groupColumns} FROM crew_groups WHERE owner_id=$1 AND archived_at IS NULL
     ORDER BY created_at,id`,
    [ownerId],
  );
  return rows.map(view);
}

export async function groupBlockers(
  client: Query,
  ownerId: string,
  agentId: string,
): Promise<CrewArchiveBlocker[]> {
  const { rows } = await client.query<{ id: string; name: string }>(
    `SELECT id,name FROM crew_groups WHERE owner_id=$1 AND lead_agent_id=$2 AND archived_at IS NULL
     ORDER BY created_at,id`,
    [ownerId, agentId],
  );
  return rows.map((row) => ({
    kind: 'group',
    id: row.id,
    title: row.name,
    fix: `Choose a new lead for '${row.name}' first.`,
    href: groupHref(row.id),
  }));
}

export async function leaveGroups(
  client: Query,
  ownerId: string,
  agentId: string,
  cancel: CancelTurns,
) {
  const { rows } = await client.query<GroupRow>(
    `SELECT ${groupColumns} FROM crew_groups
     WHERE owner_id=$1 AND archived_at IS NULL AND $2::uuid=ANY(members) ORDER BY id FOR UPDATE`,
    [ownerId, agentId],
  );
  for (const group of rows) {
    const members = group.members.filter((member) => member !== agentId);
    await cancelGroupTurns(client, ownerId, group.session_id, agentId, cancel);
    const closing = members.length < 2;
    if (closing) await cancelGroupTurns(client, ownerId, group.session_id, null, cancel);
    await client.query(
      `UPDATE crew_groups SET members=$3::uuid[],revision=revision+1,archived_at=CASE WHEN $4 THEN now() END
       WHERE owner_id=$1 AND id=$2`,
      [ownerId, group.id, members, closing],
    );
  }
}

export function registerGroupRoutes(
  app: FastifyInstance,
  pool: Pool,
  ownerId: string,
  controls: AgentControls,
) {
  const bodyLimit = 16 * 1024;
  const groupId = (request: { params: unknown }) => {
    const id = (request.params as { id: string }).id;
    if (!uuidPattern.test(id)) throw crewFailure(404, missingGroupError);
    return id;
  };

  app.post('/api/crew/groups', { bodyLimit }, async (request, reply) => {
    const input = createGroupSchema.parse(request.body ?? {});
    try {
      const group = await transaction(async (client) => {
        await admitMembers(client, ownerId, input.members);
        const sessionId = randomUUID();
        const created = (
          await client.query<GroupRow>(
            `INSERT INTO crew_groups(id,owner_id,name,session_id,members,lead_agent_id)
             VALUES($1,$2,$3,$4,$5::uuid[],$6) RETURNING ${groupColumns}`,
            [
              randomUUID(),
              ownerId,
              input.name,
              sessionId,
              input.members,
              input.lead ?? input.members[0],
            ],
          )
        ).rows[0]!;
        await client.query(
          "INSERT INTO crew_sessions(session_id,owner_id,group_id,kind) VALUES($1,$2,$3,'group')",
          [sessionId, ownerId, created.id],
        );
        return view(created);
      }, pool);
      return reply.code(201).send({ group });
    } catch (error) {
      translate(error, input.name);
    }
  });

  app.patch('/api/crew/groups/:id', { bodyLimit }, async (request) => {
    const id = groupId(request);
    const input = updateGroupSchema.parse(request.body ?? {});
    try {
      return {
        group: await controls.cancelling(async (client, _threadId, cancel) => {
          await findGroup(client, ownerId, id);
          const admitted = input.members ?? (input.lead ? [input.lead] : []);
          if (admitted.length) await admitMembers(client, ownerId, admitted);
          const current = await lockGroup(client, ownerId, id);
          if (current.revision !== input.revision) throw crewFailure(409, staleGroupError);
          const members = input.members ?? current.members;
          const lead = input.lead ?? current.lead_agent_id;
          if (!members.includes(lead))
            throw crewFailure(400, input.lead ? groupLeadError : leadLeftError);
          const updated = (
            await client.query<GroupRow>(
              `UPDATE crew_groups SET name=$3,members=$4::uuid[],lead_agent_id=$5,revision=revision+1
               WHERE owner_id=$1 AND id=$2 RETURNING ${groupColumns}`,
              [ownerId, id, input.name ?? current.name, members, lead],
            )
          ).rows[0]!;
          for (const removed of current.members.filter((member) => !members.includes(member)))
            await cancelGroupTurns(client, ownerId, current.session_id, removed, cancel);
          return view(updated);
        }),
      };
    } catch (error) {
      translate(error, input.name ?? '');
    }
  });

  app.post('/api/crew/groups/:id/stop', { bodyLimit }, async (request) => {
    const id = groupId(request);
    archiveGroupSchema.parse(request.body === undefined ? {} : request.body);
    const stopped = await controls.cancelling(async (client, _threadId, cancel) => {
      const group = (
        await client.query<{ session_id: string }>(
          'SELECT session_id FROM crew_groups WHERE owner_id=$1 AND id=$2 FOR SHARE',
          [ownerId, id],
        )
      ).rows[0];
      if (!group) throw crewFailure(404, missingGroupError);
      return cancelGroupTurns(client, ownerId, group.session_id, null, cancel);
    });
    return { ok: true as const, stopped: stopped.length };
  });

  app.post('/api/crew/groups/:id/archive', { bodyLimit }, async (request) => {
    const id = groupId(request);
    archiveGroupSchema.parse(request.body === undefined ? {} : request.body);
    await controls.cancelling(async (client, _threadId, cancel) => {
      const group = await lockGroup(client, ownerId, id);
      await cancelGroupTurns(client, ownerId, group.session_id, null, cancel);
      await client.query('UPDATE crew_groups SET archived_at=now() WHERE owner_id=$1 AND id=$2', [
        ownerId,
        id,
      ]);
    });
    return { ok: true as const };
  });
}

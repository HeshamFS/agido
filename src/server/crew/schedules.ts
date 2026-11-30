import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import {
  assignScheduleSchema,
  type CrewArchiveBlocker,
  type CrewQuiescedSchedule,
  type CrewScheduleChoice,
  type CrewScheduleItem,
} from '../../shared/crew/contract.ts';
import { logFailure } from '../failure-log.ts';
import { transaction } from '../transaction.ts';
import { archivedError, crewFailure, missingAgentError, uuidPattern } from './admission.ts';
import { ensureChatSession } from './chats.ts';
import type { TurnBinding } from './bindings.ts';
import type { ModelSelection } from '../../shared/models.ts';

type Query = Pick<PoolClient, 'query'>;

export type ScheduleAgent =
  | { kind: 'primary'; model: ModelSelection | null; token: string }
  | {
      kind: 'agent';
      agentId: string;
      conversationId: string;
      model: ModelSelection | null;
      token: string;
    }
  | { kind: 'refused'; reason: 'archived' | 'missing'; name?: string };

export type ScheduleAdmission =
  | { refused: false; binding: TurnBinding; model: ModelSelection | null; token: string }
  | { refused: true };

export const missingScheduleError = 'This schedule does not exist.';

export const scheduleSourceId = (sourceId: string | null) => {
  const id = sourceId?.split(':')[1];
  return id && uuidPattern.test(id) ? id : undefined;
};

async function schedulesReady(client: Query) {
  return Boolean(
    (await client.query<{ ready: boolean }>("SELECT to_regclass('schedules') IS NOT NULL AS ready"))
      .rows[0]?.ready,
  );
}

const assignmentSql =
  'SELECT agent_id,updated_at FROM crew_schedules WHERE owner_id=$1 AND schedule_id=$2';

async function primaryModel(client: Query, ownerId: string) {
  return (
    (
      await client.query<{ model: ModelSelection | null }>(
        'SELECT model FROM crew_agents WHERE owner_id=$1 AND is_primary AND archived_at IS NULL',
        [ownerId],
      )
    ).rows[0]?.model ?? null
  );
}

async function scheduleAgent(
  client: Query,
  ownerId: string,
  scheduleId: string,
): Promise<ScheduleAgent> {
  const assigned = (
    await client.query<{ agent_id: string; updated_at: Date }>(assignmentSql, [ownerId, scheduleId])
  ).rows[0];
  if (!assigned)
    return { kind: 'primary', model: await primaryModel(client, ownerId), token: 'primary' };
  const token = `${assigned.agent_id}:${assigned.updated_at.toISOString()}`;
  const agent = (
    await client.query<{
      name: string;
      is_primary: boolean;
      archived_at: Date | null;
      model: ModelSelection | null;
    }>(
      'SELECT name,is_primary,archived_at,model FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE',
      [ownerId, assigned.agent_id],
    )
  ).rows[0];
  if (!agent) return { kind: 'refused', reason: 'missing' };
  if (agent.archived_at) return { kind: 'refused', reason: 'archived', name: agent.name };
  if (agent.is_primary) return { kind: 'primary', model: agent.model, token };
  const chat = await ensureChatSession(client, ownerId, assigned.agent_id);
  return {
    kind: 'agent',
    agentId: assigned.agent_id,
    conversationId: chat.session_id!,
    model: agent.model,
    token,
  };
}

function bindingOf(found: ScheduleAgent, threadId: string): TurnBinding {
  return found.kind === 'agent'
    ? { agentId: found.agentId, place: 'schedule', conversationId: found.conversationId }
    : { agentId: null, place: 'schedule', conversationId: threadId };
}

export async function scheduleBinding(
  client: Query,
  ownerId: string,
  sourceId: string | null,
  threadId: string,
) {
  const scheduleId = scheduleSourceId(sourceId);
  const found = scheduleId
    ? await scheduleAgent(client, ownerId, scheduleId)
    : ({ kind: 'refused', reason: 'missing' } as const);
  if (found.kind === 'refused')
    throw found.reason === 'archived'
      ? crewFailure(409, `${archivedError(found.name!)} Its schedule did not run.`)
      : crewFailure(404, `${missingAgentError} Its schedule did not run.`);
  return bindingOf(found, threadId);
}

const lookupCode = (error: unknown) => {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'lookup_failed';
};

export async function scheduleAdmission(
  client: Query,
  ownerId: string,
  scheduleId: string,
  lockThread: () => Promise<{ id: string }>,
  record = true,
): Promise<ScheduleAdmission> {
  await client.query('SAVEPOINT crew_schedule_run');
  let found: ScheduleAgent;
  let threadId: string;
  try {
    threadId = (await lockThread()).id;
    found = await scheduleAgent(client, ownerId, scheduleId);
    await client.query('RELEASE SAVEPOINT crew_schedule_run');
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT crew_schedule_run');
    if (!record) return { refused: true };
    await client.query('SAVEPOINT crew_schedule_mark');
    try {
      await client.query(
        "UPDATE crew_schedules SET blocked_reason='lookup_failed' WHERE owner_id=$1 AND schedule_id=$2",
        [ownerId, scheduleId],
      );
      await client.query('RELEASE SAVEPOINT crew_schedule_mark');
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT crew_schedule_mark');
    }
    logFailure('crew_schedule_run_blocked', {
      name: 'CrewScheduleLookupFailed',
      code: lookupCode(error),
    });
    return { refused: true };
  }
  if (found.kind === 'refused') {
    if (record)
      logFailure('crew_schedule_run_blocked', {
        name: 'CrewScheduleRunBlocked',
        code: found.reason,
      });
    return { refused: true };
  }
  return {
    refused: false,
    binding: bindingOf(found, threadId),
    model: found.model,
    token: found.token,
  };
}

export const sameAdmission = (earlier: ScheduleAdmission | undefined, current: ScheduleAdmission) =>
  Boolean(earlier && !earlier.refused && !current.refused && earlier.token === current.token);

export async function scheduleRunStarting(client: Query, ownerId: string, scheduleId: string) {
  await client.query(
    'UPDATE crew_schedules SET blocked_reason=NULL WHERE owner_id=$1 AND schedule_id=$2 AND blocked_reason IS NOT NULL',
    [ownerId, scheduleId],
  );
}

export const observationPeerSql = (run: string, turn: string) =>
  `(SELECT ct.agent_id FROM crew_turns ct WHERE ct.owner_id=${run}.owner_id AND ct.turn_id=${run}.turn_id)
     IS NOT DISTINCT FROM (SELECT ct.agent_id FROM crew_turns ct WHERE ct.owner_id=${run}.owner_id AND ct.turn_id=${turn})
   AND NOT EXISTS (SELECT 1 FROM crew_turns ct JOIN crew_agents a ON a.owner_id=ct.owner_id AND a.id=ct.agent_id
     WHERE ct.owner_id=${run}.owner_id AND ct.turn_id=${turn} AND NOT a.is_primary AND ${run}.observed_at<a.updated_at)`;

export async function retireQuiesced(client: Query, ownerId: string, scheduleId: string) {
  await client.query('DELETE FROM crew_quiesced WHERE owner_id=$1 AND schedule_id=$2', [
    ownerId,
    scheduleId,
  ]);
}

export class ArchiveBlocked extends Error {
  readonly statusCode = 409;
  constructor(readonly blockers: CrewArchiveBlocker[]) {
    const titles = blockers.map((blocker) => `'${blocker.title}'`);
    const listed =
      titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}` : titles[0];
    super(`Move ${listed} to another agent first.`);
  }
}

export const schedulesHref = (agentId: string) => `/crew#schedules-${agentId}`;

export async function scheduleBlockers(
  client: Query,
  ownerId: string,
  agentId: string,
): Promise<CrewArchiveBlocker[]> {
  if (!(await schedulesReady(client))) return [];
  const { rows } = await client.query<{ id: string; title: string }>(
    `SELECT s.id,s.title FROM crew_schedules cs
     JOIN schedules s ON s.owner_id=cs.owner_id AND s.id=cs.schedule_id
     WHERE cs.owner_id=$1 AND cs.agent_id=$2 ORDER BY s.created_at,s.id`,
    [ownerId, agentId],
  );
  return rows.map((row) => ({
    kind: 'schedule',
    id: row.id,
    title: row.title,
    fix: `Move '${row.title}' to another agent first.`,
    href: schedulesHref(agentId),
  }));
}

export async function assertNoBlockers(client: Query, ownerId: string, agentId: string) {
  const blockers = await scheduleBlockers(client, ownerId, agentId);
  if (blockers.length) throw new ArchiveBlocked(blockers);
}

export async function readSchedules(pool: Pool, ownerId: string) {
  const empty = {
    of: (_agentId: string) => ({
      assigned: [] as CrewScheduleItem[],
      available: [] as CrewScheduleChoice[],
    }),
    orphanedSchedules: [] as CrewScheduleItem[],
    quiesced: [] as CrewQuiescedSchedule[],
  };
  if (!(await schedulesReady(pool))) return empty;
  const [schedules, quiesced] = await Promise.all([
    pool.query<{
      id: string;
      title: string;
      enabled: boolean;
      agent_id: string | null;
      blocked: 'archived' | 'missing' | 'lookup_failed' | null;
    }>(
      `SELECT s.id,s.title,s.enabled,cs.agent_id,
         CASE WHEN cs.agent_id IS NULL THEN NULL WHEN a.id IS NULL THEN 'missing'
              WHEN a.archived_at IS NOT NULL THEN 'archived' ELSE cs.blocked_reason END AS blocked
       FROM schedules s
       LEFT JOIN crew_schedules cs ON cs.owner_id=s.owner_id AND cs.schedule_id=s.id
       LEFT JOIN crew_agents a ON a.owner_id=cs.owner_id AND a.id=cs.agent_id
       WHERE s.owner_id=$1 ORDER BY s.created_at,s.id`,
      [ownerId],
    ),
    pool.query<{ id: string; title: string; at: Date }>(
      `SELECT s.id,s.title,q.at FROM crew_quiesced q
       JOIN schedules s ON s.owner_id=q.owner_id AND s.id=q.schedule_id
       WHERE q.owner_id=$1 AND NOT s.enabled ORDER BY q.at,s.id`,
      [ownerId],
    ),
  ]);
  const item = (row: (typeof schedules.rows)[number]): CrewScheduleItem => ({
    id: row.id,
    title: row.title,
    enabled: row.enabled,
    ...(row.blocked ? { blocked: row.blocked } : {}),
  });
  return {
    of: (agentId: string) => ({
      assigned: schedules.rows.filter((row) => row.agent_id === agentId).map(item),
      available: schedules.rows
        .filter((row) => row.agent_id !== agentId)
        .map((row) => ({
          id: row.id,
          title: row.title,
          enabled: row.enabled,
          agentId: row.blocked === 'missing' ? null : row.agent_id,
        })),
    }),
    orphanedSchedules: schedules.rows.filter((row) => row.blocked === 'missing').map(item),
    quiesced: quiesced.rows.map((row) => ({
      id: row.id,
      title: row.title,
      at: row.at.toISOString(),
    })),
  };
}

export function registerScheduleRoutes(app: FastifyInstance, pool: Pool, ownerId: string) {
  app.get('/api/crew/messages/:id/chat', async (request) => {
    const messageId = (request.params as { id: string }).id;
    if (!uuidPattern.test(messageId)) throw crewFailure(404, 'This message does not exist.');
    const row = (
      await pool.query<{ agent_id: string | null }>(
        `SELECT CASE WHEN a.is_primary THEN NULL ELSE ct.agent_id END AS agent_id FROM messages m
         LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
         LEFT JOIN crew_agents a ON a.owner_id=ct.owner_id AND a.id=ct.agent_id
         WHERE m.owner_id=$1 AND m.id=$2 AND m.hidden_at IS NULL`,
        [ownerId, messageId],
      )
    ).rows[0];
    if (!row) throw crewFailure(404, 'This message does not exist.');
    return { agentId: row.agent_id };
  });
  app.put('/api/crew/schedules/:id/agent', { bodyLimit: 1024 }, async (request) => {
    const scheduleId = (request.params as { id: string }).id;
    const { agentId } = assignScheduleSchema.parse(request.body ?? {});
    return transaction(async (client) => {
      if (!uuidPattern.test(scheduleId) || !(await schedulesReady(client)))
        throw crewFailure(404, missingScheduleError);
      const schedule = (
        await client.query('SELECT id FROM schedules WHERE owner_id=$1 AND id=$2 FOR UPDATE', [
          ownerId,
          scheduleId,
        ])
      ).rows[0];
      if (!schedule) throw crewFailure(404, missingScheduleError);
      let target: string | null = null;
      if (agentId) {
        const agent = (
          await client.query<{ name: string; is_primary: boolean; archived_at: Date | null }>(
            'SELECT name,is_primary,archived_at FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE',
            [ownerId, agentId],
          )
        ).rows[0];
        if (!agent) throw crewFailure(404, missingAgentError);
        if (agent.archived_at) throw crewFailure(409, archivedError(agent.name));
        if (!agent.is_primary) target = agentId;
      }
      if (target)
        await client.query(
          `INSERT INTO crew_schedules(schedule_id,owner_id,agent_id) VALUES($1,$2,$3)
           ON CONFLICT (schedule_id) DO UPDATE SET agent_id=EXCLUDED.agent_id,blocked_reason=NULL,updated_at=now()
           WHERE crew_schedules.owner_id=EXCLUDED.owner_id`,
          [scheduleId, ownerId, target],
        );
      else
        await client.query('DELETE FROM crew_schedules WHERE owner_id=$1 AND schedule_id=$2', [
          ownerId,
          scheduleId,
        ]);
      await client.query('DELETE FROM crew_quiesced WHERE owner_id=$1 AND schedule_id=$2', [
        ownerId,
        scheduleId,
      ]);
      return { scheduleId, agentId: target };
    }, pool);
  });
}

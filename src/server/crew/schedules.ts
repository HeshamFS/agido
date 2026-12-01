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
import { groupAllowed, listed, readScope, type CrewScope } from '../../shared/crew/scope.ts';
import { sharedScope } from './scope-gate.ts';

type Query = Pick<PoolClient, 'query'>;

export interface RunGeneration {
  assignment: string;
  revision: string;
}

export type ScheduleAgent =
  | { kind: 'primary'; model: ModelSelection | null; token: string; generation: RunGeneration }
  | {
      kind: 'agent';
      agentId: string;
      conversationId: string;
      model: ModelSelection | null;
      scope: CrewScope;
      token: string;
      generation: RunGeneration;
    }
  | { kind: 'refused'; reason: 'archived' | 'missing'; name?: string };

export type ScheduleAdmission =
  | {
      refused: false;
      binding: TurnBinding;
      model: ModelSelection | null;
      token: string;
      agentId: string | null;
      scope?: CrewScope;
    }
  | { refused: true };

export const missingScheduleError = 'This schedule does not exist.';
export const unknownScheduleRunError =
  'This scheduled run does not name its schedule, so it did not run. Nothing was sent or changed.';

const crewActivated = async (client: Query, ownerId: string) =>
  Boolean(
    (await client.query('SELECT 1 FROM crew_activation WHERE owner_id=$1', [ownerId])).rowCount,
  );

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

const assignmentSql = `SELECT cs.agent_id,
    COALESCE((SELECT g.generation FROM crew_schedule_generations g
      WHERE g.owner_id=$1 AND g.schedule_id=$2),0)::text AS generation
  FROM (SELECT 1) one
  LEFT JOIN crew_schedules cs ON cs.owner_id=$1 AND cs.schedule_id=$2`;

async function primaryAgent(client: Query, ownerId: string, generation: string) {
  const row = (
    await client.query<{ model: ModelSelection | null; updated_at: Date }>(
      'SELECT model,updated_at FROM crew_agents WHERE owner_id=$1 AND is_primary AND archived_at IS NULL',
      [ownerId],
    )
  ).rows[0];
  const revision = row?.updated_at.toISOString() ?? 'none';
  return {
    kind: 'primary' as const,
    model: row?.model ?? null,
    token: `primary:${generation}:${revision}`,
    generation: { assignment: generation, revision },
  };
}

async function scheduleAgent(
  client: Query,
  ownerId: string,
  scheduleId: string,
): Promise<ScheduleAgent> {
  const assigned = (
    await client.query<{ agent_id: string | null; generation: string }>(assignmentSql, [
      ownerId,
      scheduleId,
    ])
  ).rows[0]!;
  if (!assigned.agent_id) return primaryAgent(client, ownerId, assigned.generation);
  const agent = (
    await client.query<{
      name: string;
      is_primary: boolean;
      archived_at: Date | null;
      model: ModelSelection | null;
      scope: unknown;
      updated_at: Date;
    }>(
      'SELECT name,is_primary,archived_at,model,scope,updated_at FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE',
      [ownerId, assigned.agent_id],
    )
  ).rows[0];
  if (!agent) return { kind: 'refused', reason: 'missing' };
  if (agent.archived_at) return { kind: 'refused', reason: 'archived', name: agent.name };
  const generation = {
    assignment: assigned.generation,
    revision: agent.updated_at.toISOString(),
  };
  const token = `${assigned.agent_id}:${generation.assignment}:${generation.revision}`;
  if (agent.is_primary) return { kind: 'primary', model: agent.model, token, generation };
  const chat = await ensureChatSession(client, ownerId, assigned.agent_id);
  return {
    kind: 'agent',
    agentId: assigned.agent_id,
    conversationId: chat.session_id!,
    model: agent.model,
    scope: readScope(agent.scope),
    token,
    generation,
  };
}

function bindingOf(
  found: Exclude<ScheduleAgent, { kind: 'refused' }>,
  threadId: string,
): TurnBinding {
  return found.kind === 'agent'
    ? {
        agentId: found.agentId,
        place: 'schedule',
        conversationId: found.conversationId,
        generation: found.generation,
      }
    : { agentId: null, place: 'schedule', conversationId: threadId, generation: found.generation };
}

export async function scheduleBinding(
  client: Query,
  ownerId: string,
  sourceId: string | null,
  threadId: string,
) {
  const scheduleId = scheduleSourceId(sourceId);
  if (sourceId && !scheduleId && (await crewActivated(client, ownerId)))
    throw crewFailure(404, unknownScheduleRunError);
  const found = scheduleId
    ? await scheduleAgent(client, ownerId, scheduleId)
    : await primaryAgent(client, ownerId, 'none');
  if (found.kind === 'refused')
    throw found.reason === 'archived'
      ? crewFailure(409, `${archivedError(found.name!)} Its schedule did not run.`)
      : crewFailure(404, `${missingAgentError} Its schedule did not run.`);
  return bindingOf(found, threadId);
}

export type ScheduleBlock = 'watch_out_of_scope' | 'lookup_failed';

async function watchedAppsInScope(
  client: Query,
  ownerId: string,
  scope: CrewScope,
  connectionIds: string[],
) {
  const apps = (
    await client.query<{ id: string; slug: string }>(
      'SELECT id::text AS id,slug FROM app_connections WHERE owner_id=$1 AND id::text=ANY($2::text[])',
      [ownerId, connectionIds],
    )
  ).rows;
  return (
    new Set(apps.map((app) => app.id)).size === new Set(connectionIds).size &&
    groupAllowed(scope, 'apps') &&
    apps.every((app) => listed(scope.apps, app.slug))
  );
}

export async function scheduleWatchState(
  pool: Pool,
  ownerId: string,
  admission: ScheduleAdmission,
  connectionIds: string[],
  poll: (connectionIds: string[]) => Promise<string | null | undefined>,
): Promise<{ marker: string | null; failed?: boolean }> {
  if (admission.refused) return { marker: null };
  if (!admission.agentId) return { marker: (await poll(connectionIds)) ?? null };
  const agentId = admission.agentId;
  return sharedScope(agentId, async () => {
    let allowed: boolean;
    try {
      const agent = (
        await pool.query<{ scope: unknown; archived_at: Date | null }>(
          'SELECT scope,archived_at FROM crew_agents WHERE owner_id=$1 AND id=$2',
          [ownerId, agentId],
        )
      ).rows[0];
      allowed = Boolean(
        agent &&
        !agent.archived_at &&
        (await watchedAppsInScope(pool, ownerId, readScope(agent.scope), connectionIds)),
      );
    } catch {
      return { marker: null, failed: true };
    }
    return { marker: allowed ? ((await poll(connectionIds)) ?? null) : null };
  });
}

const lookupCode = (error: unknown) => {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'lookup_failed';
};

async function markBlocked(
  client: Query,
  ownerId: string,
  scheduleId: string,
  reason: ScheduleBlock,
  code: string,
) {
  await client.query('SAVEPOINT crew_schedule_mark');
  try {
    await client.query(
      'UPDATE crew_schedules SET blocked_reason=$3 WHERE owner_id=$1 AND schedule_id=$2',
      [ownerId, scheduleId, reason],
    );
    await client.query('RELEASE SAVEPOINT crew_schedule_mark');
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT crew_schedule_mark');
  }
  logFailure('crew_schedule_run_blocked', {
    name: reason === 'lookup_failed' ? 'CrewScheduleLookupFailed' : 'CrewScheduleRunBlocked',
    code,
  });
}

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
    if (record) await markBlocked(client, ownerId, scheduleId, 'lookup_failed', lookupCode(error));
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
    agentId: found.kind === 'agent' ? found.agentId : null,
    ...(found.kind === 'agent' ? { scope: found.scope } : {}),
  };
}

export async function scheduleWatchAllowed(
  client: Query,
  ownerId: string,
  scheduleId: string,
  admission: ScheduleAdmission,
  connectionIds: string[] | null,
  preflightFailed = false,
) {
  if (admission.refused || !connectionIds?.length) return true;
  if (preflightFailed) {
    await markBlocked(client, ownerId, scheduleId, 'lookup_failed', 'watch_lookup');
    return false;
  }
  if (!admission.agentId || !admission.scope) return true;
  await client.query('SAVEPOINT crew_schedule_watch');
  let allowed: boolean;
  try {
    allowed = await watchedAppsInScope(client, ownerId, admission.scope, connectionIds);
    await client.query('RELEASE SAVEPOINT crew_schedule_watch');
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT crew_schedule_watch');
    await markBlocked(client, ownerId, scheduleId, 'lookup_failed', lookupCode(error));
    return false;
  }
  if (!allowed) {
    await markBlocked(client, ownerId, scheduleId, 'watch_out_of_scope', 'watch_out_of_scope');
    return false;
  }
  await client.query(
    "UPDATE crew_schedules SET blocked_reason=NULL WHERE owner_id=$1 AND schedule_id=$2 AND blocked_reason='watch_out_of_scope'",
    [ownerId, scheduleId],
  );
  return true;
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
  `EXISTS (SELECT 1 FROM crew_run_generations theirs
     JOIN turns current ON current.owner_id=theirs.owner_id AND current.id=${turn}
     JOIN crew_run_generations mine ON mine.owner_id=current.owner_id AND mine.turn_id=current.session_id
     WHERE theirs.owner_id=${run}.owner_id AND theirs.turn_id=${run}.turn_id
       AND theirs.agent_id IS NOT DISTINCT FROM mine.agent_id
       AND theirs.assignment_generation=mine.assignment_generation
       AND theirs.agent_revision=mine.agent_revision)`;

export async function retireQuiesced(client: Query, ownerId: string, scheduleId: string) {
  await client.query('DELETE FROM crew_quiesced WHERE owner_id=$1 AND schedule_id=$2', [
    ownerId,
    scheduleId,
  ]);
}

export class ArchiveBlocked extends Error {
  readonly statusCode = 409;
  constructor(readonly blockers: CrewArchiveBlocker[]) {
    const listed = (kind: CrewArchiveBlocker['kind']) => {
      const titles = blockers
        .filter((blocker) => blocker.kind === kind)
        .map((blocker) => `'${blocker.title}'`);
      return titles.length > 1
        ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}`
        : titles[0];
    };
    const steps = [
      listed('schedule') && `move ${listed('schedule')} to another agent`,
      listed('group') && `choose a new lead for ${listed('group')}`,
    ].filter(Boolean);
    const sentence = `${steps.join(' and ')} first.`;
    super(sentence.charAt(0).toUpperCase() + sentence.slice(1));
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
      blocked: 'archived' | 'missing' | 'lookup_failed' | 'watch_out_of_scope' | null;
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

export const earlierChatError = (name: string) =>
  `This message is in an earlier chat with ${name}. Start fresh closed that chat, so it cannot be opened.`;

export function registerScheduleRoutes(app: FastifyInstance, pool: Pool, ownerId: string) {
  app.get('/api/crew/messages/:id/chat', async (request) => {
    const messageId = (request.params as { id: string }).id;
    if (!uuidPattern.test(messageId)) throw crewFailure(404, 'This message does not exist.');
    const row = (
      await pool.query<{ agent_id: string | null; name: string | null; earlier: boolean }>(
        `SELECT CASE WHEN a.is_primary THEN NULL ELSE ct.agent_id END AS agent_id,a.name,
           COALESCE(NOT a.is_primary AND ct.place<>'group' AND ct.conversation_id IS DISTINCT FROM a.session_id,false) AS earlier
         FROM messages m
         LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
         LEFT JOIN crew_agents a ON a.owner_id=ct.owner_id AND a.id=ct.agent_id
         WHERE m.owner_id=$1 AND m.id=$2 AND m.hidden_at IS NULL`,
        [ownerId, messageId],
      )
    ).rows[0];
    if (!row) throw crewFailure(404, 'This message does not exist.');
    if (row.earlier) throw crewFailure(409, earlierChatError(row.name ?? 'This agent'));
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
      await client.query(
        `INSERT INTO crew_schedule_generations(schedule_id,owner_id,generation) VALUES($1,$2,1)
         ON CONFLICT (schedule_id) DO UPDATE SET generation=crew_schedule_generations.generation+1
         WHERE crew_schedule_generations.owner_id=EXCLUDED.owner_id`,
        [scheduleId, ownerId],
      );
      await client.query('DELETE FROM crew_quiesced WHERE owner_id=$1 AND schedule_id=$2', [
        ownerId,
        scheduleId,
      ]);
      return { scheduleId, agentId: target };
    }, pool);
  });
}

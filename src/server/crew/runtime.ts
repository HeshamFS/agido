import type { Pool } from 'pg';
import { logFailure } from '../failure-log.ts';
import { visibleInSql } from './bindings.ts';
import type { RuntimeAgent } from '../../shared/crew/runtime.ts';
import { allScope, readScope } from '../../shared/crew/scope.ts';
import { primaryNoteSender } from '../../shared/crew/notes.ts';
import type { CrewPlace } from '../../shared/crew/visibility.ts';
import type { ModelSelection } from '../../shared/models.ts';

interface AgentRow {
  id: string | null;
  name: string | null;
  role: string | null;
  persona: string | null;
  is_primary: boolean | null;
  scope: unknown;
  archived: boolean | null;
  model: ModelSelection | null;
  place: CrewPlace | null;
  conversation_id?: string | null;
}

export const scheduleRunModel = (
  own: ModelSelection | null | undefined,
  agent: ModelSelection | null | undefined,
) => own ?? agent ?? null;

export function withAgentModel<
  T extends { kind: string; task?: ModelSelection | null; schedule?: ModelSelection | null },
>(origin: T, model: ModelSelection | null | undefined): T {
  if (origin.task) return origin;
  const chosen =
    origin.kind === 'schedule' ? scheduleRunModel(origin.schedule, model) : (model ?? null);
  if (!chosen || chosen === origin.schedule) return origin;
  return { ...origin, task: chosen };
}

const unreadable = (place: CrewPlace | null): AgentRow & { unread: true } => ({
  id: null,
  name: 'This agent',
  role: '',
  persona: '',
  is_primary: false,
  scope: { apps: [], tools: [], skills: [], mcp: [] },
  archived: false,
  model: null,
  place,
  unread: true,
});

export function createCrewRuntime(pool: Pool, ownerId: string) {
  async function profile(turnId: string): Promise<(AgentRow & { unread?: true }) | undefined> {
    try {
      const row = (
        await pool.query<AgentRow & { bound: string | null }>(
          `SELECT ct.agent_id AS bound,a.id,a.name,a.role,a.persona,a.is_primary,a.scope,a.archived_at IS NOT NULL AS archived,a.model,ct.place,ct.conversation_id
           FROM crew_turns ct
           LEFT JOIN crew_agents a ON a.owner_id=ct.owner_id
             AND ((ct.agent_id IS NOT NULL AND a.id=ct.agent_id)
               OR (ct.agent_id IS NULL AND a.is_primary AND a.archived_at IS NULL))
           WHERE ct.owner_id=$1 AND ct.turn_id=$2`,
          [ownerId, turnId],
        )
      ).rows[0];
      if (row?.id) return row;
      return row?.bound ? unreadable(row.place) : undefined;
    } catch (error) {
      logFailure('crew_agent_profile_unread', error);
      return unreadable(null);
    }
  }

  async function primaryNote(turnId: string): Promise<AgentRow | undefined> {
    const noted = await pool.query(
      "SELECT 1 FROM crew_turns WHERE owner_id=$1 AND turn_id=$2 AND agent_id IS NULL AND place='note'",
      [ownerId, turnId],
    );
    if (!noted.rowCount) return undefined;
    return {
      id: '',
      name: primaryNoteSender,
      role: '',
      persona: '',
      is_primary: true,
      scope: allScope,
      archived: false,
      model: null,
      place: 'note',
    };
  }

  async function groupOf(sessionId: string): Promise<RuntimeAgent['group']> {
    const group = (
      await pool.query<{ name: string; lead: string | null; members: string[] }>(
        `SELECT g.name,(SELECT a.name FROM crew_agents a WHERE a.owner_id=g.owner_id AND a.id=g.lead_agent_id) AS lead,
           g.members::text[] AS members
         FROM crew_groups g WHERE g.owner_id=$1 AND g.session_id=$2`,
        [ownerId, sessionId],
      )
    ).rows[0];
    if (!group) return undefined;
    const { rows } = await pool.query<{ name: string; role: string }>(
      `SELECT name,role FROM crew_agents WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL
       ORDER BY created_at,id`,
      [ownerId, group.members],
    );
    return { name: group.name, lead: group.lead ?? '', members: rows };
  }

  async function agent(turnId: string): Promise<RuntimeAgent | undefined> {
    const unread = (event: string, place: CrewPlace | null) => (error: unknown) => {
      logFailure(event, error);
      return unreadable(place);
    };
    let row: (AgentRow & { unread?: true }) | undefined =
      (await profile(turnId)) ??
      (await primaryNote(turnId).catch(unread('crew_agent_profile_unread', null)));
    if (!row) return undefined;
    let roster: Array<{ name: string; role: string }> = [];
    if (!row.unread)
      try {
        roster = (
          await pool.query<{ name: string; role: string }>(
            `SELECT name,role FROM crew_agents WHERE owner_id=$1 AND archived_at IS NULL
             ORDER BY is_primary DESC,created_at,id`,
            [ownerId],
          )
        ).rows;
      } catch (error) {
        logFailure('crew_agent_roster_unread', error);
        row = unreadable(row.place);
      }
    let group: RuntimeAgent['group'];
    if (!row.unread && row.place === 'group' && row.conversation_id)
      try {
        group = await groupOf(row.conversation_id);
      } catch (error) {
        row = unread('crew_agent_group_unread', row.place)(error);
        roster = [];
      }
    return {
      ...(group ? { group } : {}),
      ...(row.unread ? { unread: true } : {}),
      id: row.id ?? '',
      name: row.name!,
      role: row.role ?? '',
      persona: row.persona ?? '',
      primary: Boolean(row.is_primary),
      place: row.place ?? 'legacy',
      scope: readScope(row.scope),
      archived: Boolean(row.archived),
      roster,
    };
  }

  async function model(turnId: string) {
    return (await profile(turnId))?.model ?? null;
  }

  async function visibleTasks<T extends { id: string }>(
    turnId: string,
    tasks: T[] | undefined,
  ): Promise<T[] | undefined> {
    if (!tasks?.length) return tasks;
    const row = await profile(turnId);
    if (!row || row.is_primary) return tasks;
    if (row.unread) return [];
    try {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT t.id FROM tasks t JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
         WHERE t.owner_id=$1 AND t.id=ANY($2::uuid[]) AND ct.agent_id=$3`,
        [ownerId, tasks.map((task) => task.id), row.id],
      );
      const owned = new Set(rows.map((entry) => entry.id));
      return tasks.filter((task) => owned.has(task.id));
    } catch (error) {
      logFailure('crew_agent_tasks_unread', error);
      return [];
    }
  }

  async function relatedIn<T extends { id?: string }>(sourceMessageId: string | null, items: T[]) {
    if (!items.length) return items;
    if (!sourceMessageId) return [];
    const { rows } = await pool.query<{ id: string; main: boolean }>(
      `WITH source AS (
         SELECT COALESCE(ct.conversation_id,m.thread_id) AS conversation,m.thread_id FROM messages m
         LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
         WHERE m.owner_id=$1 AND m.id=$2
       )
       SELECT o.id,source.conversation=source.thread_id AS main FROM source
       JOIN messages o ON o.owner_id=$1 AND o.id=ANY($3::uuid[])
         AND ${visibleInSql('o.owner_id', 'o.turn_id', 'o.thread_id', 'source.conversation')}`,
      [ownerId, sourceMessageId, items.flatMap((item) => (item.id ? [item.id] : []))],
    );
    const visible = new Set(rows.map((row) => row.id));
    const main =
      rows[0]?.main ??
      Boolean(
        (
          await pool.query(
            `SELECT 1 FROM messages m LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
             WHERE m.owner_id=$1 AND m.id=$2 AND COALESCE(ct.conversation_id,m.thread_id)=m.thread_id`,
            [ownerId, sourceMessageId],
          )
        ).rowCount,
      );
    return items.filter((item) => (item.id ? visible.has(item.id) : main));
  }

  async function active() {
    return Boolean(
      (await pool.query('SELECT 1 FROM crew_activation WHERE owner_id=$1', [ownerId])).rowCount,
    );
  }

  return { agent, active, model, visibleTasks, relatedIn };
}

import type { Pool, PoolClient } from 'pg';
import { accents } from '../../shared/crew/contract.ts';
import { crewPlaces } from '../../shared/crew/visibility.ts';
import { lockKey } from '../locks.ts';
import { transaction } from '../transaction.ts';

const accentList = accents.map((accent) => `'${accent}'`).join(',');
const placeList = crewPlaces.map((place) => `'${place}'`).join(',');

export async function ensureCrewSchema(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS crew_agents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id text NOT NULL,
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
      role text NOT NULL DEFAULT '' CHECK (char_length(role) <= 120),
      persona text NOT NULL DEFAULT '' CHECK (char_length(persona) <= 4000),
      accent text NOT NULL CHECK (accent IN (${accentList})),
      voice text,
      model jsonb,
      is_primary boolean NOT NULL DEFAULT false,
      session_id uuid,
      scope jsonb NOT NULL DEFAULT '{"apps":"all","tools":"all","skills":"all","mcp":"all"}',
      seen_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      archived_at timestamptz
    );
    CREATE UNIQUE INDEX IF NOT EXISTS crew_agents_active_name
      ON crew_agents(owner_id, lower(name)) WHERE archived_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS crew_agents_active_primary
      ON crew_agents(owner_id) WHERE is_primary AND archived_at IS NULL;
    CREATE TABLE IF NOT EXISTS crew_sessions (
      session_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      agent_id uuid,
      group_id uuid,
      kind text NOT NULL CHECK (kind IN ('chat','group','task')),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS crew_turns (
      turn_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      agent_id uuid,
      place text NOT NULL CHECK (place IN (${placeList})),
      conversation_id uuid NOT NULL,
      origin_conversation_id uuid,
      chain_id uuid,
      seq integer,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS crew_turns_conversation ON crew_turns(owner_id, conversation_id);
    CREATE INDEX IF NOT EXISTS crew_turns_agent ON crew_turns(owner_id, agent_id);
    CREATE TABLE IF NOT EXISTS crew_activation (
      owner_id text PRIMARY KEY,
      activated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS crew_quiesced_tasks (
      task_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      turn_id uuid NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS crew_quiesce_runs (
      at timestamptz PRIMARY KEY DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS crew_schedules (
      schedule_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      agent_id uuid NOT NULL,
      blocked_reason text,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS crew_schedules_agent ON crew_schedules(owner_id, agent_id);
    CREATE TABLE IF NOT EXISTS crew_schedule_generations (
      schedule_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      generation integer NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS crew_run_generations (
      turn_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      agent_id uuid,
      assignment_generation text NOT NULL,
      agent_revision text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS crew_quiesced (
      schedule_id uuid PRIMARY KEY,
      owner_id text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS crew_groups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id text NOT NULL,
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
      session_id uuid NOT NULL UNIQUE,
      members uuid[] NOT NULL,
      lead_agent_id uuid NOT NULL,
      revision integer NOT NULL DEFAULT 0,
      seen_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      archived_at timestamptz,
      CHECK (cardinality(members) BETWEEN 1 AND 6),
      CHECK (archived_at IS NOT NULL OR cardinality(members) >= 2),
      CHECK (archived_at IS NOT NULL OR lead_agent_id = ANY(members))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS crew_groups_active_name
      ON crew_groups(owner_id, lower(name)) WHERE archived_at IS NULL;
    CREATE INDEX IF NOT EXISTS crew_groups_members ON crew_groups USING gin(members);
  `);
}

export async function activateCrew(client: PoolClient, ownerId: string) {
  await lockKey(client, `crew-activation:${ownerId}`);
  const activated = await client.query(
    'INSERT INTO crew_activation(owner_id) VALUES($1) ON CONFLICT (owner_id) DO NOTHING',
    [ownerId],
  );
  if (!activated.rowCount) return false;
  await client.query(
    `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id)
     SELECT u.id,u.owner_id,NULL,'legacy',u.thread_id FROM turns u
     WHERE u.owner_id=$1 AND NOT EXISTS (SELECT 1 FROM crew_turns ct WHERE ct.owner_id=u.owner_id AND ct.turn_id=u.id)
     ON CONFLICT (turn_id) DO NOTHING`,
    [ownerId],
  );
  return true;
}

export async function initializeCrew(pool: Pool, ownerId: string) {
  const counts = await transaction(async (client) => {
    const tasks = await client.query<{ present: boolean }>(
      "SELECT to_regclass('tasks') IS NOT NULL AS present",
    );
    if (tasks.rows[0]?.present)
      await client.query(
        `UPDATE tasks t SET turn_id=q.turn_id FROM crew_quiesced_tasks q
         WHERE q.owner_id=$1 AND t.owner_id=q.owner_id AND t.id=q.task_id AND t.turn_id IS NULL
           AND EXISTS (SELECT 1 FROM turns u WHERE u.owner_id=q.owner_id AND u.id=q.turn_id)`,
        [ownerId],
      );
    const agents = await client.query('SELECT 1 FROM crew_agents WHERE owner_id=$1 LIMIT 1', [
      ownerId,
    ]);
    if (agents.rowCount) await activateCrew(client, ownerId);
    else await lockKey(client, `crew-activation:${ownerId}`);
    const activation = (
      await client.query<{ activated_at: Date }>(
        'SELECT activated_at FROM crew_activation WHERE owner_id=$1',
        [ownerId],
      )
    ).rows[0];
    if (!activation) return undefined;
    const unbound = `u.owner_id=$1 AND NOT EXISTS (SELECT 1 FROM crew_turns ct WHERE ct.owner_id=u.owner_id AND ct.turn_id=u.id)`;
    const legacy = (condition: string, values: unknown[] = []) =>
      client.query(
        `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id)
         SELECT u.id,u.owner_id,NULL,'legacy',u.thread_id FROM turns u WHERE ${unbound} AND ${condition}
         ON CONFLICT (turn_id) DO NOTHING`,
        [ownerId, ...values],
      );
    const mainChatWork = `(u.session_id=u.thread_id OR u.created_at<$2)
      AND NOT EXISTS (SELECT 1 FROM crew_sessions cs WHERE cs.owner_id=u.owner_id AND cs.session_id=u.session_id)`;
    const finished = await legacy(
      `u.status NOT IN ('queued','running','waiting') AND ${mainChatWork}`,
      [activation.activated_at],
    );
    const open = await legacy(`u.status IN ('queued','running','waiting') AND ${mainChatWork}`, [
      activation.activated_at,
    ]);
    const cancelled = await client.query<{ id: string }>(
      `UPDATE turns u SET status='cancelled',finished_at=now()
       WHERE ${unbound} AND u.status IN ('queued','running','waiting') RETURNING u.id`,
      [ownerId],
    );
    if (cancelled.rowCount)
      await client.query(
        "UPDATE approvals SET status='expired' WHERE owner_id=$1 AND status='pending' AND turn_id=ANY($2::uuid[])",
        [ownerId, cancelled.rows.map((row) => row.id)],
      );
    return {
      finished: finished.rowCount ?? 0,
      open: open.rowCount ?? 0,
      cancelled: cancelled.rowCount ?? 0,
    };
  }, pool);
  if (counts && (counts.finished || counts.open || counts.cancelled))
    console.info(JSON.stringify({ event: 'crew_unbound_turns', ...counts }));
  return counts;
}

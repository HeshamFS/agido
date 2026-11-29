import type { Pool } from 'pg';
import { accents } from '../../shared/crew/contract.ts';

const accentList = accents.map((accent) => `'${accent}'`).join(',');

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
  `);
}

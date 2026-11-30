import type { Pool } from 'pg';

const zone = `COALESCE((SELECT time_zone FROM preferences WHERE owner_id=$1),'UTC')`;
const monthStart = `(date_trunc('month', now() AT TIME ZONE ${zone}) AT TIME ZONE ${zone})`;

export interface Cost {
  spentUsd: number;
  planUsd: number;
}

export async function readCosts(pool: Pool, ownerId: string) {
  const { rows } = await pool.query<{ agent_id: string | null; spent: number; plan: number }>(
    `SELECT CASE WHEN a.id IS NULL AND ct.agent_id IS NOT NULL THEN NULL
                 WHEN ct.turn_id IS NULL THEN NULL
                 ELSE COALESCE(a.id::text,'primary') END AS agent_id,
       COALESCE(sum(m.cost_usd) FILTER (WHERE extract(day FROM m.created_at AT TIME ZONE ${zone})<=extract(day FROM now() AT TIME ZONE ${zone})),0)::float8 AS spent,
       COALESCE(sum(CASE WHEN m.cost_usd IS NULL AND (m.details->>'estimateUsd')::float8>0
         THEN (m.details->>'estimateUsd')::float8 END),0)::float8 AS plan
     FROM model_usage m
     LEFT JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
     LEFT JOIN crew_agents a ON a.owner_id=ct.owner_id AND a.id=ct.agent_id
     WHERE m.owner_id=$1 AND m.created_at>=${monthStart}
     GROUP BY 1`,
    [ownerId],
  );
  const empty: Cost = { spentUsd: 0, planUsd: 0 };
  const tied = new Map<string, Cost>();
  let untied = empty;
  for (const row of rows) {
    const cost = { spentUsd: row.spent, planUsd: row.plan };
    if (row.agent_id === null) untied = cost;
    else tied.set(row.agent_id, cost);
  }
  return { of: (key: string) => tied.get(key) ?? empty, untied };
}

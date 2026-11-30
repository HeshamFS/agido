import type { Pool, PoolClient } from 'pg';
import { transaction } from '../transaction.ts';
import { primaryKey, readAttention } from './attention.ts';
import { activateCrew } from './schema.ts';
import { readCosts } from './usage.ts';
import { readSchedules } from './schedules.ts';
import { readGroups } from './groups.ts';
import {
  primaryArchiveError,
  primaryScopeError,
  type CreateAgentInput,
  type CrewAgent,
  type CrewOptionsResponse,
  type CrewResponse,
  type CrewStatus,
  type CrewTemplatesResponse,
  type UpdateAgentInput,
} from '../../shared/crew/contract.ts';
import { onboardingEmailProviders } from '../../shared/onboarding.ts';
import {
  allScope,
  isAllScope,
  primaryOnlyGroups,
  type CrewScope,
} from '../../shared/crew/scope.ts';
import { templates, type CrewTemplate } from '../../shared/crew/templates.ts';
import { busyScopeError, exclusiveScope } from './scope-gate.ts';
import type { ModelSelection } from '../../shared/models.ts';

export interface CrewReaders {
  connectedApps(ownerId: string): Promise<Array<{ slug: string; name: string }>>;
  mcpServers(): Promise<Array<{ connectionId: string; name: string }>>;
  skills(): Promise<Array<{ name: string; description: string }>>;
}

interface AgentRow {
  id: string;
  name: string;
  role: string;
  persona: string;
  accent: CrewAgent['accent'];
  voice: string | null;
  model: ModelSelection | null;
  is_primary: boolean;
  scope: CrewScope;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
}

const columns =
  'id,name,role,persona,accent,voice,model,is_primary,scope,created_at,updated_at,archived_at';

function failure(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

function view(row: AgentRow): CrewAgent {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    persona: row.persona,
    accent: row.accent,
    voice: row.voice,
    model: row.model,
    isPrimary: row.is_primary,
    scope: row.scope,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.archived_at?.toISOString() ?? null,
  };
}

function validateScope(scope: CrewScope, primary: boolean) {
  if (primary) {
    if (!isAllScope(scope)) throw failure(400, primaryScopeError);
    return;
  }
  if (Array.isArray(scope.tools)) {
    const restricted = scope.tools.filter((group) => primaryOnlyGroups.includes(group));
    if (restricted.length)
      throw failure(
        400,
        `Only the primary agent can use ${restricted.join(', ')} in M1. Remove it from the scope.`,
      );
  }
}

const scopeKeys = ['apps', 'tools', 'skills', 'mcp'] as const;

function createScope(sent: Partial<CrewScope> | undefined, base: CrewScope | undefined): CrewScope {
  if (base) return { ...base, ...sent };
  if (!sent) return allScope;
  if (scopeKeys.some((key) => sent[key] === undefined))
    throw failure(400, 'Send all four scope dimensions: apps, tools, skills and mcp.');
  return sent as CrewScope;
}

function translate(error: unknown, name: string): never {
  const database = error as { code?: string; constraint?: string };
  if (database.code === '55P03') throw failure(409, busyScopeError);
  if (database.code === '23505') {
    if (database.constraint === 'crew_agents_active_primary')
      throw failure(409, 'An active primary agent already exists.');
    throw failure(409, `An active agent is already called ${name}.`);
  }
  throw error;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isAgentId = (id: string) => uuid.test(id);

export function createCrewStore(pool: Pool, ownerId: string, readers: CrewReaders) {
  async function options(): Promise<CrewOptionsResponse> {
    const [apps, mcp, skills] = await Promise.all([
      readers.connectedApps(ownerId),
      readers.mcpServers(),
      readers.skills(),
    ]);
    return {
      apps: [
        ...new Map(apps.map((app) => [app.slug, { slug: app.slug, name: app.name }])).values(),
      ],
      mcp: [
        ...new Map(
          mcp.map((server) => [
            server.connectionId,
            { connectionId: server.connectionId, name: server.name },
          ]),
        ).values(),
      ],
      skills: [
        ...new Map(
          skills.map((skill) => [skill.name, { name: skill.name, description: skill.description }]),
        ).values(),
      ],
    };
  }

  async function resolvedTemplate(template: CrewTemplate): Promise<CrewTemplate> {
    if (template.id !== 'inbox') return template;
    const connected = new Set((await readers.connectedApps(ownerId)).map((app) => app.slug));
    return {
      ...template,
      scope: {
        ...template.scope,
        apps: onboardingEmailProviders.filter((slug) => connected.has(slug)),
      },
    };
  }

  async function listTemplates(): Promise<CrewTemplatesResponse> {
    return { templates: await Promise.all(templates.map(resolvedTemplate)) };
  }

  async function list(): Promise<CrewResponse> {
    const result = await pool.query<AgentRow>(
      `SELECT ${columns} FROM crew_agents WHERE owner_id=$1 ORDER BY created_at, id`,
      [ownerId],
    );
    const agents = result.rows.map(view);
    const [attention, costs, schedules, groups] = await Promise.all([
      readAttention(pool, ownerId),
      readCosts(pool, ownerId),
      readSchedules(pool, ownerId),
      readGroups(pool, ownerId),
    ]);
    const statusOf = (agent: CrewAgent): CrewStatus => {
      const { state, unread } = attention(agent);
      return {
        attention: state,
        unread,
        ...costs.of(agent.isPrimary ? primaryKey : agent.id),
      };
    };
    return {
      primary: agents.find((agent) => agent.isPrimary && !agent.archivedAt) ?? null,
      agents: agents.filter((agent) => !agent.isPrimary && !agent.archivedAt),
      archived: agents.filter((agent) => agent.archivedAt),
      groups,
      groupStatus: Object.fromEntries(
        groups.map((group) => [group.id, { unread: attention.group(group.id) }]),
      ),
      primaryStatus: statusOf({ id: primaryKey, isPrimary: true } as CrewAgent),
      status: Object.fromEntries(
        agents.filter((agent) => !agent.isPrimary).map((agent) => [agent.id, statusOf(agent)]),
      ),
      untied: costs.untied,
      schedules: Object.fromEntries(
        agents
          .filter((agent) => !agent.isPrimary)
          .map((agent) => [agent.id, schedules.of(agent.id)]),
      ),
      orphanedSchedules: schedules.orphanedSchedules,
      quiesced: schedules.quiesced,
    };
  }

  async function find(id: string) {
    if (!uuid.test(id)) throw failure(404, 'This agent does not exist.');
    const result = await pool.query<AgentRow>(
      `SELECT ${columns} FROM crew_agents WHERE owner_id=$1 AND id=$2`,
      [ownerId, id],
    );
    if (!result.rows[0]) throw failure(404, 'This agent does not exist.');
    return result.rows[0];
  }

  async function create(input: CreateAgentInput): Promise<CrewAgent> {
    const primary = input.primary === true;
    if (input.template === 'orchestrator' && !primary)
      throw failure(400, 'The Orchestrator template is only for the primary agent.');
    const template = input.template
      ? await resolvedTemplate(templates.find((entry) => entry.id === input.template)!)
      : undefined;
    const name = input.name ?? template?.name;
    if (!name) throw failure(400, 'Give the agent a name.');
    const scope = createScope(input.scope, primary ? allScope : template?.scope);
    validateScope(scope, primary);
    try {
      return await transaction(async (client: PoolClient) => {
        const result = await client.query<AgentRow>(
          `INSERT INTO crew_agents(owner_id,name,role,persona,accent,voice,model,is_primary,scope)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${columns}`,
          [
            ownerId,
            name,
            input.role ?? template?.role ?? '',
            input.persona ?? template?.persona ?? '',
            input.accent ?? template?.accent ?? 'teal',
            input.voice ?? null,
            input.model ? JSON.stringify(input.model) : null,
            primary,
            JSON.stringify(scope),
          ],
        );
        await activateCrew(client, ownerId);
        return view(result.rows[0]);
      }, pool);
    } catch (error) {
      translate(error, name);
    }
  }

  async function update(id: string, input: UpdateAgentInput): Promise<CrewAgent> {
    if (!uuid.test(id)) throw failure(404, 'This agent does not exist.');
    const changes: Array<[string, unknown]> = [];
    for (const key of ['name', 'role', 'persona', 'accent', 'voice'] as const)
      if (input[key] !== undefined) changes.push([key, input[key]]);
    if (input.model !== undefined)
      changes.push(['model', input.model ? JSON.stringify(input.model) : null]);
    if (input.scope !== undefined) changes.push(['scope', JSON.stringify(input.scope)]);
    const save = (remainingMs?: number) =>
      transaction(async (client: PoolClient) => {
        if (remainingMs !== undefined)
          await client.query(`SET LOCAL lock_timeout = '${Math.ceil(remainingMs)}ms'`);
        const current = await client.query<AgentRow>(
          `SELECT ${columns} FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE`,
          [ownerId, id],
        );
        if (!current.rows[0]) throw failure(404, 'This agent does not exist.');
        if (input.scope) validateScope(input.scope, current.rows[0].is_primary);
        const assignments = changes.map(([column], index) => `${column}=$${index + 3}`);
        const result = await client.query<AgentRow>(
          `UPDATE crew_agents SET ${[...assignments, 'updated_at=now()'].join(',')}
           WHERE owner_id=$1 AND id=$2 RETURNING ${columns}`,
          [ownerId, id, ...changes.map(([, value]) => value)],
        );
        return view(result.rows[0]);
      }, pool);
    try {
      return await (input.scope === undefined ? save() : exclusiveScope(id, (left) => save(left)));
    } catch (error) {
      translate(error, input.name ?? '');
    }
  }

  async function markArchived(client: Pick<PoolClient, 'query'>, id: string): Promise<CrewAgent> {
    if (!uuid.test(id)) throw failure(404, 'This agent does not exist.');
    const current = (
      await client.query<AgentRow>(
        `SELECT ${columns} FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE`,
        [ownerId, id],
      )
    ).rows[0];
    if (!current) throw failure(404, 'This agent does not exist.');
    if (current.is_primary) throw failure(400, primaryArchiveError);
    if (current.archived_at) return view(current);
    const result = await client.query<AgentRow>(
      `UPDATE crew_agents SET archived_at=now(),updated_at=now()
       WHERE owner_id=$1 AND id=$2 RETURNING ${columns}`,
      [ownerId, id],
    );
    return view(result.rows[0]);
  }

  async function archive(id: string): Promise<CrewAgent> {
    return transaction((client: PoolClient) => markArchived(client, id), pool);
  }

  async function restore(id: string): Promise<CrewAgent> {
    const current = await find(id);
    if (!current.archived_at) return view(current);
    try {
      const result = await pool.query<AgentRow>(
        `UPDATE crew_agents SET archived_at=NULL,updated_at=now()
         WHERE owner_id=$1 AND id=$2 RETURNING ${columns}`,
        [ownerId, id],
      );
      return view(result.rows[0]);
    } catch (error) {
      translate(error, current.name);
    }
  }

  return { options, listTemplates, list, create, update, archive, markArchived, restore };
}

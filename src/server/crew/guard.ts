import { setTimeout as delay } from 'node:timers/promises';
import type { Pool, PoolClient } from 'pg';
import { logFailure } from '../failure-log.ts';
import {
  groupAllowed,
  groupNeed,
  isAllScope,
  listed,
  noLongerInScope,
  outOfScope,
  primaryOnly,
  primaryOnlyGroups,
  readScope,
  unmappedNeed,
  type CrewScope,
  type ToolGroup,
} from '../../shared/crew/scope.ts';
import {
  archivedRefusal,
  skillAllowed,
  toolGroupOf,
  toolName,
  toolRefusal,
} from '../../shared/crew/tools.ts';
import { conversationsOf, visibleIn, type CrewPlace } from '../../shared/crew/visibility.ts';
import type { ConnectedMcpServer, RuntimeContext } from '../../ports/agent.ts';
import type { RuntimeAgent } from '../../shared/crew/runtime.ts';
import type { ThreadDependencies } from '../thread.ts';
import { admitAgent } from './admission.ts';
import { unboundTurnError } from './bindings.ts';
import { mcpAllowance, sharedScope } from './scope-gate.ts';

const memoryActions = new Set(['memory_find', 'memory_read', 'memory_learn', 'history_search']);

const agentActions = new Set([
  ...memoryActions,
  'skill_read',
  'skill_overlays',
  'skill_save',
  'skill_patch',
  'channels_get',
  'usage_get',
  'bug_report_draft',
  'bug_report_send',
]);

const primaryOnlyActions: Array<[(action: string) => boolean, string]> = [
  [(action) => action.startsWith('schedule_'), 'Schedules'],
  [(action) => action === 'limits_update', 'Spending limits'],
  [(action) => action === 'models_get' || action === 'model_select', 'Model settings'],
  [(action) => action.startsWith('notification_preferences_'), 'Notification preferences'],
  [(action) => action === 'memory_control' || action === 'memory_forget', 'Memory controls'],
  [(action) => action.startsWith('prepared_'), 'Prepared work'],
];

export const unknownActionError = (name: string) =>
  `${name} cannot run this action: it is not one an agent can use in this version. Nothing was run or changed.`;

export const scheduleObservationAction = 'schedule_record_observation';

export function primaryOnlyGroup(action: string) {
  return primaryOnlyActions.find(([matches]) => matches(action))?.[1];
}

export interface CrewGuardReaders {
  apps?(): Promise<Array<{ slug: string; name: string; connectionId?: string }>>;
  coreSkills?(): readonly string[];
  appOf?(action: string, connectionId?: string): Promise<string>;
  account?(connectionId: string): Promise<{ slug: string; name: string } | undefined>;
}

interface Acting {
  id: string;
  name: string;
  scope: CrewScope;
  place: CrewPlace;
  archived: boolean;
  delegated: boolean;
}

type Need =
  | null
  | 'unmapped'
  | { group: ToolGroup; app?: true; connection?: string; search?: true }
  | { mcp: string };

const settingsActions = new Set([
  'NOD_limits_update',
  'NOD_notification_preferences_update',
  'NOD_memory_control',
  'NOD_memory_forget',
  'NOD_rules',
]);

const nodActions = new Map<string, ToolGroup | null>([
  ['NOD_browser', 'browser'],
  ['NOD_sign_in', 'sign_in'],
  ['NOD_vault_allow', 'sign_in'],
  ['NOD_memory_save', 'memory'],
  ['NOD_workspace_command', 'workspace'],
  ['NOD_bug_report_send', null],
]);

const wakeGroups = new Map<unknown, ToolGroup>([
  ['url_change', 'web'],
  ['file_exists', 'workspace'],
]);

export function actionNeed(action: string, args: Record<string, unknown>): Need {
  if (action.startsWith('COMPUTER_') || action.startsWith('LOCAL_FILES_'))
    return { group: 'computer' };
  if (action === 'CONNECTED_MCP_CALL') return { mcp: String(args.connectionId ?? '') };
  if (action === 'CONNECTED_HTTP' || action === 'CONNECTED_CLI')
    return { group: 'apps', connection: String(args.connectionId ?? '') };
  if (action === 'SEARCH_TOOLS')
    return args.connectionId === undefined
      ? { group: 'apps', search: true }
      : { group: 'apps', connection: String(args.connectionId) };
  if (action === 'NOD_model_select') return args.scope === 'task' ? null : { group: 'settings' };
  if (action.startsWith('NOD_')) {
    if (action.startsWith('NOD_schedule_') || settingsActions.has(action))
      return { group: 'settings' };
    const group = nodActions.get(action);
    return group === undefined ? 'unmapped' : group && { group };
  }
  if (/^[A-Z][A-Z0-9_]*_[A-Z0-9_]+$/.test(action)) return { group: 'apps', app: true };
  return 'unmapped';
}

export const delegatedPaymentError = (name: string) =>
  `This needs a payment. Ask ${name} in its own chat to do it there.`;

export const approvalPlaceError = (name: string) =>
  `This needs your approval: ask in ${name}'s own chat.`;

export const scopeRefusal = (message: string) =>
  Object.assign(new Error(message), { notRun: true, scopeRefusal: true });

export const groupPlaceError = (name: string, what: string) =>
  `In a group chat ${name} cannot use ${what}: ask in ${name}'s own chat. Nothing was run or changed.`;

export const groupTurnError =
  'This group work is not bound to a member of the group, so it did not run. Nothing was sent or changed.';

const approvalGroups: readonly ToolGroup[] = ['sign_in', 'payments'];

function groupRefusal(agent: Acting, group: ToolGroup | 'task') {
  if (agent.place !== 'group') return undefined;
  if (group === 'task') return groupPlaceError(agent.name, 'tasks');
  if (approvalGroups.includes(group)) return approvalPlaceError(agent.name);
  if (group === 'computer') return groupPlaceError(agent.name, 'the computer or local files');
  return undefined;
}

export const noteTurnError =
  'This turn answers a note from another agent, so it can only send a note or a message to the owner. Nothing was run or changed.';

export const noteReplyError =
  'While answering a note, a message to the owner is plain text only: no card, file, reply target or question. Nothing was sent.';

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

const bounded = (value: string) => value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 64);

const titled = (action: string) => {
  const head = action.split('_')[0]!.toLowerCase();
  return head ? `${head.charAt(0).toUpperCase()}${head.slice(1)}` : 'this app';
};

const unheldTools = new Set(['delegate', 'bash', 'codemode', 'tool_search', 'nod_tool_search']);
const startLease = 1000;
const heldTool = (name: string) =>
  Boolean(toolGroupOf.get(toolName(name))) && !unheldTools.has(name);

const approvalPlace = (agent: Acting) => agent.archived || ['group', 'note'].includes(agent.place);

export function createCrewGuard(pool: Pool, ownerId: string, readers: CrewGuardReaders = {}) {
  async function acting(
    turnId: string,
    database: Pick<PoolClient, 'query'> = pool,
  ): Promise<Acting | undefined> {
    const row = (
      await database.query<{
        bound: boolean;
        agent_id: string | null;
        place: CrewPlace | null;
        name: string | null;
        is_primary: boolean | null;
        scope: unknown;
        archived: boolean | null;
        activated: boolean;
        delegated: boolean;
      }>(
        `SELECT ct.turn_id IS NOT NULL AS bound,ct.agent_id,ct.place,ca.name,ca.is_primary,ca.scope,
           ca.archived_at IS NOT NULL AS archived,
           EXISTS (SELECT 1 FROM crew_activation WHERE owner_id=$1) AS activated,
           COALESCE(ct.place='task' AND ct.origin_conversation_id IS NOT NULL,false) AS delegated
         FROM (SELECT 1) one
         LEFT JOIN crew_turns ct ON ct.owner_id=$1 AND ct.turn_id=$2
         LEFT JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id`,
        [ownerId, turnId],
      )
    ).rows[0]!;
    if (!row.bound && row.activated) throw new Error(unboundTurnError);
    if (row.place === 'note') throw scopeRefusal(noteTurnError);
    if (row.place === 'group' && (!row.agent_id || row.is_primary !== false))
      throw scopeRefusal(groupTurnError);
    if (!row.agent_id || row.is_primary) return undefined;
    if (database !== pool) {
      const locked = (
        await database.query<{ name: string; scope: unknown; archived: boolean }>(
          'SELECT name,scope,archived_at IS NOT NULL AS archived FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR SHARE',
          [ownerId, row.agent_id],
        )
      ).rows[0];
      row.name = locked?.name ?? row.name;
      row.scope = locked?.scope;
      row.archived = locked ? locked.archived : true;
    }
    return {
      id: row.agent_id,
      name: row.name ?? 'This agent',
      scope: readScope(row.scope),
      place: row.place ?? 'legacy',
      archived: Boolean(row.archived ?? true),
      delegated: row.delegated,
    };
  }

  async function taskAgent(taskId: string): Promise<Acting | undefined> {
    const row = (
      await pool.query<{
        id: string;
        name: string;
        is_primary: boolean;
        scope: unknown;
        place: CrewPlace;
        archived: boolean;
        delegated: boolean;
      }>(
        `SELECT ca.id,ca.name,ca.is_primary,ca.scope,ct.place,ca.archived_at IS NOT NULL AS archived,
           (ct.place='task' AND ct.origin_conversation_id IS NOT NULL) AS delegated
         FROM tasks t
         JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
         JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id
         WHERE t.owner_id=$1 AND t.id=$2`,
        [ownerId, taskId],
      )
    ).rows[0];
    return row && !row.is_primary ? { ...row, scope: readScope(row.scope) } : undefined;
  }

  async function noteGate(turnId: string, database: Pick<PoolClient, 'query'> = pool) {
    const noted = await database.query(
      "SELECT 1 FROM crew_turns WHERE owner_id=$1 AND turn_id=$2 AND place='note'",
      [ownerId, turnId],
    );
    return noted.rowCount ? noteTurnError : undefined;
  }

  function noteContext(
    agent: RuntimeAgent,
    reply: RuntimeContext['reply'] | undefined,
  ): Partial<RuntimeContext> {
    const refuse = () => Promise.reject(scopeRefusal(noteTurnError));
    return {
      reply: (text, streamId, replyToMessageId, presentation, handoff) =>
        !reply || replyToMessageId || presentation !== undefined || handoff
          ? Promise.reject(scopeRefusal(noteReplyError))
          : reply(text, streamId),
      connectedApps: [],
      mcpServers: [],
      learnedSkills: [],
      withScope: <T>(name: string, _params: unknown, run: () => Promise<T>) => {
        const refused = toolRefusal(agent, name);
        return refused ? Promise.reject(scopeRefusal(refused)) : run();
      },
      publish: refuse,
      createAudio: refuse,
    };
  }

  async function memoryHolder(turnId: string): Promise<string | boolean> {
    const row = (
      await pool.query<{ agent_id: string | null; bound: boolean; activated: boolean }>(
        `SELECT ct.agent_id,ct.turn_id IS NOT NULL AS bound,
           EXISTS (SELECT 1 FROM crew_activation WHERE owner_id=$1) AS activated
         FROM (SELECT 1) one
         LEFT JOIN crew_turns ct ON ct.owner_id=$1 AND ct.turn_id=$2`,
        [ownerId, turnId],
      )
    ).rows[0]!;
    return row.bound ? (row.agent_id ?? true) : !row.activated;
  }

  async function memoryDecision(agentId: string) {
    const row = (
      await pool.query<{ is_primary: boolean; scope: unknown; updated_at: Date }>(
        'SELECT is_primary,scope,updated_at FROM crew_agents WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL',
        [ownerId, agentId],
      )
    ).rows[0];
    return {
      allowed: Boolean(row && (row.is_primary || groupAllowed(readScope(row.scope), 'memory'))),
      primary: Boolean(row?.is_primary),
      revision: row?.updated_at.toISOString(),
    };
  }

  const memoryUnread = (error: unknown) => {
    logFailure('crew_memory_feed_unread', error);
    return false;
  };

  function memoryGate(turnId: string, unread: boolean) {
    const state = { unread };
    const failed = (error: unknown) => {
      state.unread = true;
      return memoryUnread(error);
    };
    const decide = (allowed: boolean, revision: string | undefined) =>
      allowed && !state.unread
        ? { allowed: true }
        : {
            allowed: false,
            contextRestart: `memory-off:${state.unread ? `unread:${turnId}` : (revision ?? turnId)}`,
          };
    return (): ReturnType<NonNullable<RuntimeContext['admitMemory']>> =>
      new Promise((admit) => {
        let release!: () => void;
        const released = new Promise<void>((done) => (release = done));
        const hold = async (decision: ReturnType<typeof decide>, mutable: boolean) => {
          const held = mutable && decision.allowed;
          admit({ ...decision, held, release });
          if (held) await released;
        };
        (async () => {
          const holder = await memoryHolder(turnId).catch(failed);
          if (typeof holder === 'boolean') return hold(decide(holder, undefined), false);
          return sharedScope(
            holder,
            async () => {
              const current = await memoryDecision(holder).catch((error: unknown) => ({
                allowed: failed(error),
                primary: false,
                revision: undefined,
              }));
              return hold(decide(current.allowed, current.revision), !current.primary);
            },
            true,
          );
        })().catch((error: unknown) =>
          admit({ ...decide(failed(error), undefined), held: false, release }),
        );
      });
  }

  const apps = async () => (await readers.apps?.()) ?? [];
  const core = () => readers.coreSkills?.() ?? [];

  async function appRefusal(
    agent: Acting,
    action: string,
    args: Record<string, unknown>,
    say: (need: string) => string,
  ) {
    const known = await apps();
    const allowed = agent.scope.apps === 'all' ? [] : agent.scope.apps;
    if (readers.appOf) {
      const account = known.find((app) => app.connectionId === args.connectionId);
      if (args.connectionId !== undefined && typeof args.connectionId !== 'string')
        return say('an account that is not one of its apps');
      const owner = await readers
        .appOf(action, args.connectionId as string | undefined)
        .catch(() => undefined);
      if (owner === undefined)
        return say(
          account?.name ??
            (args.connectionId === undefined
              ? titled(action)
              : 'an account that is not one of its apps'),
        );
      return allowed.includes(owner)
        ? undefined
        : say(known.find((app) => app.slug === owner)?.name ?? titled(action));
    }
    const slug = [...new Set([...known.map((app) => app.slug), ...allowed])]
      .sort((left, right) => right.length - left.length)
      .find((candidate) => action.startsWith(`${candidate.toUpperCase()}_`));
    const name = known.find((app) => app.slug === slug)?.name ?? titled(action);
    if (slug === undefined || !allowed.includes(slug)) return say(name);
    if (args.connectionId === undefined) return undefined;
    const connection = known.find((app) => app.connectionId === args.connectionId);
    if (!connection) return say('an account that is not one of its apps');
    return connection.slug === slug ? undefined : say(connection.name);
  }

  async function refusal(
    agent: Acting,
    action: string,
    args: Record<string, unknown>,
    late = false,
  ): Promise<string | undefined> {
    const say = (need: string) =>
      late ? noLongerInScope(need, agent.name) : outOfScope(need, agent.name);
    if (agent.archived) return archivedRefusal(agent.name, bounded(action));
    const need = actionNeed(action, args);
    const placed =
      need && need !== 'unmapped' && 'group' in need ? groupRefusal(agent, need.group) : undefined;
    if (placed) return placed;
    if (need && need !== 'unmapped' && 'group' in need && primaryOnlyGroups.includes(need.group))
      return primaryOnly(need.group, agent.name, action);
    if (need === null || isAllScope(agent.scope)) return undefined;
    if (need === 'unmapped') {
      logFailure('crew_scope_unmapped_action', { code: bounded(action) });
      return say(unmappedNeed);
    }
    if ('mcp' in need) {
      if (listed(agent.scope.mcp, need.mcp)) return undefined;
      return say(
        (await apps()).find((app) => app.connectionId === need.mcp)?.name ?? 'this MCP server',
      );
    }
    if (!groupAllowed(agent.scope, need.group)) return say(groupNeed(need.group));
    if (agent.scope.apps === 'all') return undefined;
    if (need.search)
      return `SEARCH_TOOLS needs the connectionId of an account in ${agent.name}'s scope. Nothing was searched.`;
    if (need.app) return appRefusal(agent, action, args, say);
    if (need.connection !== undefined) {
      const app = (await apps()).find((entry) => entry.connectionId === need.connection);
      return listed(agent.scope.apps, app?.slug) ? undefined : say(app?.name ?? 'this connection');
    }
    return undefined;
  }

  async function admitted<T>(
    turnId: string,
    check: (agent: Acting) => Promise<string | undefined> | string | undefined,
    run: (agent: Acting | undefined) => Promise<T>,
  ): Promise<T> {
    const first = await acting(turnId);
    if (!first) return run(undefined);
    return sharedScope(first.id, async () => {
      const agent = await acting(turnId);
      const refused = agent && (await check(agent));
      if (refused) throw scopeRefusal(refused);
      return run(agent);
    });
  }

  const groupCheck = (group: ToolGroup, action: string) => (agent: Acting) =>
    agent.archived
      ? archivedRefusal(agent.name, action)
      : (groupRefusal(agent, group) ??
        (groupAllowed(agent.scope, group) ? undefined : outOfScope(groupNeed(group), agent.name)));

  function skillCheck(agent: Acting, name: string, guide = false) {
    if (listed(agent.scope.skills, name) || (guide && core().includes(name))) return undefined;
    return outOfScope(`the ${name} skill`, agent.name);
  }

  function manageCheck(agent: Acting, action: string, args: Record<string, unknown>) {
    if (action === scheduleObservationAction && agent.place === 'schedule')
      return agent.archived ? archivedRefusal(agent.name, action) : undefined;
    if (!agentActions.has(action)) {
      const group = primaryOnlyGroup(action);
      if (group)
        return `${group} are for the primary agent only in this version, so ${agent.name} cannot run ${action}. Nothing was run or changed.`;
      logFailure('crew_manage_refused', new Error(unknownActionError(agent.name)), {
        actionLength: action.length,
      });
      return unknownActionError(agent.name);
    }
    if (agent.archived) return archivedRefusal(agent.name, action);
    if (memoryActions.has(action)) return groupCheck('memory', action)(agent);
    const name = String(args.name ?? '');
    if (action === 'skill_overlays') return skillCheck(agent, name, true);
    if (action === 'skill_read' || action === 'skill_patch') return skillCheck(agent, name);
    if (action === 'skill_save')
      return (
        skillCheck(agent, name) ??
        (typeof args.overlayFor === 'string' ? skillCheck(agent, args.overlayFor) : undefined)
      );
    return undefined;
  }

  async function manage(
    turn: { turnId: string },
    action: string,
    args: Record<string, unknown> = {},
  ) {
    const agent = await acting(turn.turnId);
    const refused = agent && manageCheck(agent, action, args);
    if (refused) throw scopeRefusal(refused);
  }

  function wakeCheck(agent: Acting, kind: unknown, late = false) {
    if (agent.archived) return archivedRefusal(agent.name, 'a planned check');
    const group = wakeGroups.get(kind);
    if (!group)
      return isAllScope(agent.scope)
        ? undefined
        : outOfScope('a planned check of a kind that has no scope group yet', agent.name);
    if (groupAllowed(agent.scope, group)) return undefined;
    return late
      ? noLongerInScope(groupNeed(group), agent.name)
      : outOfScope(groupNeed(group), agent.name);
  }

  type Inventory = Array<{ slug: string; name: string; connectionId?: string }>;
  const inventory = (agent: Acting, known: Inventory) =>
    groupAllowed(agent.scope, 'apps')
      ? known.filter((app) => listed(agent.scope.apps, app.slug))
      : [];

  type Guarded = Pick<
    ThreadDependencies,
    | 'integration'
    | 'manage'
    | 'browserStep'
    | 'requestCredential'
    | 'requestPayment'
    | 'connections'
    | 'task'
    | 'replyFiles'
  >;

  function dispatchers<D extends Guarded>(dependencies: D): D {
    const { requestPayment, connections: manageApps, task: runTask } = dependencies;
    return {
      ...dependencies,
      integration: (turn, action, args, options) =>
        admitted(
          turn.turnId,
          (agent) => refusal(agent, action, args),
          (agent) =>
            agent && agent.scope.mcp !== 'all'
              ? mcpAllowance.run(
                  (connectionId) => !agent.archived && listed(agent.scope.mcp, connectionId),
                  () => dependencies.integration(turn, action, args, options),
                )
              : dependencies.integration(turn, action, args, options),
        ),
      manage: (turn, action, args, provenance) =>
        admitted(
          turn.turnId,
          (agent) => manageCheck(agent, action, args),
          () => dependencies.manage(turn, action, args, provenance),
        ),
      browserStep: (turn, request, signal, admit) =>
        admitted(turn.turnId, groupCheck('browser', 'a browser step'), () =>
          dependencies.browserStep(turn, request, signal, admit),
        ),
      requestCredential: (turn, input, admit) =>
        admitted(turn.turnId, groupCheck('sign_in', 'a sign-in'), () =>
          dependencies.requestCredential(turn, input, admit),
        ),
      ...(requestPayment && {
        requestPayment: (turn, input, show, admit) =>
          admitted(
            turn.turnId,
            (agent) =>
              agent.delegated && !agent.archived
                ? delegatedPaymentError(agent.name)
                : groupCheck('payments', 'a payment')(agent),
            () => requestPayment(turn, input, show, admit),
          ),
      }),
      ...(manageApps && {
        connections: async (action, service, turn, proposal, newAccount, query, connectionId) => {
          const parsed =
            action === 'propose'
              ? (structuredClone(proposal ?? {}) as { service?: unknown; connectionId?: unknown })
              : proposal;
          const forward = () =>
            manageApps(action, service, turn, parsed, newAccount, query, connectionId);
          if (!turn) return forward();
          return admitted(
            turn.turnId,
            async (agent) => {
              const refused = groupCheck('apps', `manage_apps ${action}`)(agent);
              if (
                refused ||
                agent.scope.apps === 'all' ||
                action === 'list' ||
                action === 'discover'
              )
                return refused;
              const target =
                action === 'propose'
                  ? typeof (parsed as { service?: unknown }).service === 'string'
                    ? (parsed as { service: string }).service.trim().toLowerCase()
                    : undefined
                  : service;
              if (action === 'propose' && service !== undefined && service !== target)
                return `The proposal names ${String(target)}, not ${service}. Nothing was proposed.`;
              if (!listed(agent.scope.apps, target))
                return outOfScope(
                  (await apps()).find((app) => app.slug === target)?.name ??
                    (target ? titled(target) : 'a new app'),
                  agent.name,
                );
              const account =
                action === 'propose'
                  ? (parsed as { connectionId?: unknown }).connectionId
                  : (connectionId as unknown);
              if (account === undefined) return undefined;
              const named =
                typeof account === 'string'
                  ? ((await readers.account?.(account)) ??
                    (await apps()).find((app) => app.connectionId === account))
                  : undefined;
              return named && named.slug === target
                ? undefined
                : outOfScope(named?.name ?? 'an account that is not one of its apps', agent.name);
            },
            async (agent) => {
              if (
                agent &&
                agent.scope.apps !== 'all' &&
                (action === 'list' || action === 'discover')
              ) {
                const allowed = inventory(agent, await apps());
                return action === 'list'
                  ? allowed
                  : { services: allowed, total: allowed.length, hasMore: false };
              }
              return forward();
            },
          );
        },
      }),
      replyFiles: async (turnId: string, client: Pick<PoolClient, 'query'>) => {
        const noted = await noteGate(turnId, client);
        if (noted) return noted;
        const agent = await acting(turnId, client);
        return agent && groupCheck('workspace', 'share_file')(agent);
      },
      ...(runTask && {
        task: async (turn, input, ...rest) => {
          const noted = await noteGate(turn.turnId);
          if (noted) throw scopeRefusal(noted);
          const placed = await acting(turn.turnId);
          const grouped = placed && groupRefusal(placed, 'task');
          if (grouped) throw scopeRefusal(grouped);
          const request = input as { wakeCheck?: { kind?: unknown } | null } | undefined;
          return request?.wakeCheck
            ? admitted(
                turn.turnId,
                (agent) => wakeCheck(agent, request.wakeCheck?.kind),
                () => runTask(turn, input, ...rest),
              )
            : runTask(turn, input, ...rest);
        },
      }),
    };
  }

  return {
    acting,
    manage,
    async integration(
      turn: { turnId: string },
      action: string,
      args: Record<string, unknown> = {},
    ) {
      const agent = await acting(turn.turnId);
      const refused = agent && (await refusal(agent, action, args));
      if (refused) throw scopeRefusal(refused);
    },
    trust<
      T extends {
        check(
          turn: { turnId: string },
          action: string,
          args: Record<string, unknown>,
          ...rest: never[]
        ): Promise<{ confirm: boolean }>;
      },
    >(trust: T): T {
      const check = (async (
        turn: { turnId: string },
        action: string,
        args: Record<string, unknown>,
        ...rest: never[]
      ) => {
        const agent = await acting(turn.turnId);
        const refused = agent && (await refusal(agent, action, args));
        if (refused) throw scopeRefusal(refused);
        const verdict = await trust.check(turn, action, args, ...rest);
        if (agent && verdict.confirm && approvalPlace(agent))
          throw scopeRefusal(approvalPlaceError(agent.name));
        return verdict;
      }) as T['check'];
      return { ...trust, check };
    },
    describe<P extends { turn: { turnId: string } }, R>(
      describe: (proposal: P, signal?: AbortSignal) => Promise<R>,
    ) {
      return async (proposal: P, signal?: AbortSignal) => {
        const agent = await acting(proposal.turn.turnId);
        if (agent && approvalPlace(agent)) throw scopeRefusal(approvalPlaceError(agent.name));
        return describe(proposal, signal);
      };
    },
    executor<C extends { turnId: string }, R>(
      execute: (action: string, args: Record<string, unknown>, context: C) => Promise<R>,
    ) {
      return async (action: string, args: Record<string, unknown>, context: C) => {
        let checking = true;
        try {
          return await admitted(
            context.turnId,
            (agent) => refusal(agent, action, args, true),
            () => {
              checking = false;
              return execute(action, args, context);
            },
          );
        } catch (error) {
          if (!checking || (error as { notRun?: boolean }).notRun) throw error;
          throw scopeRefusal(reason(error));
        }
      };
    },
    wakeCheck<C extends { kind: string }, R>(
      evaluate: (threadId: string, taskId: string, check: C) => Promise<R>,
    ) {
      return async (threadId: string, taskId: string, check: C) => {
        const first = await taskAgent(taskId);
        if (!first) return evaluate(threadId, taskId, check);
        return sharedScope(first.id, async () => {
          const agent = await taskAgent(taskId);
          const refused = agent && wakeCheck(agent, check.kind, true);
          if (refused) throw new Error(refused);
          return evaluate(threadId, taskId, check);
        });
      };
    },
    hold<T>(turnId: string, group: ToolGroup, action: string, run: () => Promise<T>) {
      return admitted(turnId, groupCheck(group, action), run);
    },
    mcpServers(load: (only?: (connectionId: string) => boolean) => Promise<ConnectedMcpServer[]>) {
      return async (turnId?: string) => {
        const agent = turnId ? await acting(turnId) : undefined;
        if (!agent) return load();
        if (agent.archived) return [];
        return load((connectionId) => listed(agent.scope.mcp, connectionId));
      };
    },
    async overlays<T extends { name: string }>(turn: { turnId: string }, items: T[] | undefined) {
      const agent = await acting(turn.turnId);
      if (!agent || !items) return items;
      const kept = items.filter((item) => listed(agent.scope.skills, item.name));
      return kept.length ? kept : undefined;
    },
    async brief<T>(context: Pick<RuntimeContext, 'admitMemory'>, prepare: () => Promise<T>) {
      const admission = await context.admitMemory?.();
      try {
        return !admission || admission.allowed ? await prepare() : undefined;
      } finally {
        admission?.release();
      }
    },
    async context(
      agent: RuntimeAgent | undefined,
      context: Pick<
        RuntimeContext,
        'turnId' | 'connectedApps' | 'mcpServers' | 'learnedSkills' | 'publish' | 'createAudio'
      > &
        Partial<Pick<RuntimeContext, 'reply'>>,
    ): Promise<Partial<RuntimeContext>> {
      const turnId = context.turnId;
      const memory: Partial<RuntimeContext> = {
        admitMemory: memoryGate(turnId, Boolean(agent?.unread)),
      };
      if (agent?.place === 'note') return { ...memory, ...noteContext(agent, context.reply) };
      if (!agent || agent.primary) return memory;
      const { scope } = agent;
      const { publish, createAudio } = context;
      const current = async () => {
        const now = await acting(turnId);
        return now ? { ...agent, ...now, primary: false } : agent;
      };
      return {
        ...memory,
        connectedApps: groupAllowed(scope, 'apps')
          ? context.connectedApps?.filter((app) => listed(scope.apps, app.slug))
          : [],
        mcpServers: context.mcpServers?.filter((server) => listed(scope.mcp, server.connectionId)),
        learnedSkills: context.learnedSkills?.filter((skill) => listed(scope.skills, skill.name)),
        currentAgent: current,
        withScope: <T>(name: string, params: unknown, run: () => Promise<T>) => {
          const check = (agent: Acting) => {
            const now = { ...agent, primary: false };
            const read = params as { action?: unknown; name?: unknown } | undefined;
            const skill =
              name === 'skills' && read?.action === 'read' ? String(read.name ?? '') : '';
            return (
              toolRefusal(now, name) ??
              (skill && !skill.startsWith('mcp__') && !skillAllowed(now, skill, core())
                ? outOfScope(`the ${skill} skill`, now.name)
                : undefined)
            );
          };
          if (heldTool(name)) return admitted(turnId, check, () => run());
          return admitted(turnId, check, async () => {
            const pending = run();
            await Promise.race([pending.catch(() => undefined), delay(startLease)]);
            return { pending };
          }).then((started) => started.pending);
        },
        publish: (path, name) =>
          admitted(turnId, groupCheck('workspace', 'share_file'), () => publish(path, name)),
        ...(createAudio && {
          createAudio: (text: string) =>
            admitted(turnId, groupCheck('workspace', 'create_audio'), () => createAudio(text)),
        }),
      };
    },
    dispatchers,
    workers<D extends Guarded, R>(start: (dependencies: D) => R) {
      return (dependencies: D) => start(dispatchers(dependencies));
    },
    async taskReply<T extends { id: string }>(
      client: PoolClient,
      threadId: string,
      conversationId: string,
      target: T | undefined,
    ) {
      if (!target) return undefined;
      const bound = (
        await client.query<{
          agent_id: string | null;
          conversation_id: string;
          origin_conversation_id: string | null;
        }>(
          'SELECT agent_id,conversation_id,origin_conversation_id FROM crew_turns WHERE owner_id=$1 AND turn_id=$2',
          [ownerId, target.id],
        )
      ).rows[0];
      const binding = bound && {
        conversationId: bound.conversation_id,
        originConversationId: bound.origin_conversation_id,
      };
      if (!visibleIn(conversationsOf(binding, threadId), conversationId)) return undefined;
      if (bound?.agent_id) await admitAgent(client, ownerId, { agentId: bound.agent_id }, false);
      return target;
    },
  };
}

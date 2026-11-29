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
  unmappedNeed,
  type CrewScope,
  type ToolGroup,
} from '../../shared/crew/scope.ts';
import { conversationsOf, visibleIn, type CrewPlace } from '../../shared/crew/visibility.ts';
import type { RuntimeContext } from '../../ports/agent.ts';
import type { RuntimeAgent } from '../../shared/crew/runtime.ts';
import type { ThreadDependencies } from '../thread.ts';
import { admitAgent } from './admission.ts';
import { unboundTurnError } from './bindings.ts';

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

export function primaryOnlyGroup(action: string) {
  return primaryOnlyActions.find(([matches]) => matches(action))?.[1];
}

export interface CrewGuardReaders {
  apps?(): Promise<Array<{ slug: string; name: string; connectionId?: string }>>;
}

interface Acting {
  name: string;
  scope: CrewScope;
  place: CrewPlace;
  archived: boolean;
}

type Need =
  null | 'unmapped' | { group: ToolGroup; app?: true; connection?: string } | { mcp: string };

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
  ['NOD_model_select', null],
  ['NOD_bug_report_send', null],
]);

export function actionNeed(action: string, args: Record<string, unknown>): Need {
  if (action.startsWith('COMPUTER_') || action.startsWith('LOCAL_FILES_'))
    return { group: 'computer' };
  if (action === 'CONNECTED_MCP_CALL') return { mcp: String(args.connectionId ?? '') };
  if (action === 'CONNECTED_HTTP' || action === 'CONNECTED_CLI')
    return { group: 'apps', connection: String(args.connectionId ?? '') };
  if (action === 'SEARCH_TOOLS')
    return typeof args.connectionId === 'string'
      ? { group: 'apps', connection: args.connectionId }
      : { group: 'apps' };
  if (action.startsWith('NOD_')) {
    if (action.startsWith('NOD_schedule_') || settingsActions.has(action))
      return { group: 'settings' };
    const group = nodActions.get(action);
    return group === undefined ? 'unmapped' : group && { group };
  }
  if (/^[A-Z][A-Z0-9_]*_[A-Z0-9_]+$/.test(action)) return { group: 'apps', app: true };
  return 'unmapped';
}

export const approvalPlaceError = (name: string) =>
  `This needs your approval: ask in ${name}'s own chat.`;

const notRun = (message: string) => Object.assign(new Error(message), { notRun: true });

const bounded = (value: string) => value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 64);

const titled = (action: string) => {
  const head = action.split('_')[0]!.toLowerCase();
  return head ? `${head.charAt(0).toUpperCase()}${head.slice(1)}` : 'this app';
};

export function createCrewGuard(pool: Pool, ownerId: string, readers: CrewGuardReaders = {}) {
  async function acting(turnId: string): Promise<Acting | undefined> {
    const row = (
      await pool.query<{
        bound: boolean;
        agent_id: string | null;
        place: CrewPlace | null;
        name: string | null;
        is_primary: boolean | null;
        scope: CrewScope | null;
        archived: boolean | null;
        activated: boolean;
      }>(
        `SELECT ct.turn_id IS NOT NULL AS bound,ct.agent_id,ct.place,ca.name,ca.is_primary,ca.scope,
           ca.archived_at IS NOT NULL AS archived,
           EXISTS (SELECT 1 FROM crew_activation WHERE owner_id=$1) AS activated
         FROM (SELECT 1) one
         LEFT JOIN crew_turns ct ON ct.owner_id=$1 AND ct.turn_id=$2
         LEFT JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id`,
        [ownerId, turnId],
      )
    ).rows[0]!;
    if (!row.bound && row.activated) throw new Error(unboundTurnError);
    if (!row.agent_id || row.is_primary) return undefined;
    return {
      name: row.name ?? 'This agent',
      scope: row.scope!,
      place: row.place ?? 'legacy',
      archived: Boolean(row.archived),
    };
  }

  async function taskAgent(taskId: string): Promise<Acting | undefined> {
    const row = (
      await pool.query<{
        name: string;
        is_primary: boolean;
        scope: CrewScope;
        place: CrewPlace;
        archived: boolean;
      }>(
        `SELECT ca.name,ca.is_primary,ca.scope,ct.place,ca.archived_at IS NOT NULL AS archived
         FROM tasks t
         JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
         JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id
         WHERE t.owner_id=$1 AND t.id=$2`,
        [ownerId, taskId],
      )
    ).rows[0];
    return row && !row.is_primary ? row : undefined;
  }

  async function appNamed(action: string, args: Record<string, unknown>, allowed: string[]) {
    const apps = (await readers.apps?.()) ?? [];
    const connection =
      typeof args.connectionId === 'string'
        ? apps.find((app) => app.connectionId === args.connectionId)
        : undefined;
    const slug = [...new Set([...apps.map((app) => app.slug), ...allowed])]
      .sort((left, right) => right.length - left.length)
      .find((candidate) => action.startsWith(`${candidate.toUpperCase()}_`));
    return {
      allowed:
        slug !== undefined && allowed.includes(slug) && (!connection || connection.slug === slug),
      name:
        (connection && connection.slug !== slug ? connection.name : undefined) ??
        apps.find((app) => app.slug === slug)?.name ??
        titled(action),
    };
  }

  async function connectionNamed(connectionId: string) {
    return (await readers.apps?.())?.find((app) => app.connectionId === connectionId);
  }

  async function refusal(
    agent: Acting,
    action: string,
    args: Record<string, unknown>,
    late = false,
  ): Promise<string | undefined> {
    const say = (need: string) =>
      late ? noLongerInScope(need, agent.name) : outOfScope(need, agent.name);
    if (agent.archived)
      return `${agent.name} is archived, so it cannot run ${bounded(action)}. Nothing was opened or sent.`;
    const need = actionNeed(action, args);
    if (need && need !== 'unmapped' && 'group' in need && primaryOnlyGroups.includes(need.group))
      return primaryOnly(need.group, agent.name, action);
    if (need === null || isAllScope(agent.scope)) return undefined;
    if (need === 'unmapped') {
      logFailure('crew_scope_unmapped_action', { code: bounded(action) });
      return say(unmappedNeed);
    }
    if ('mcp' in need) {
      if (listed(agent.scope.mcp, need.mcp)) return undefined;
      return say((await connectionNamed(need.mcp))?.name ?? 'this MCP server');
    }
    if (!groupAllowed(agent.scope, need.group)) return say(groupNeed(need.group));
    if (agent.scope.apps === 'all') return undefined;
    if (need.app) {
      const app = await appNamed(action, args, agent.scope.apps);
      return app.allowed ? undefined : say(app.name);
    }
    if (need.connection !== undefined) {
      const app = await connectionNamed(need.connection);
      return listed(agent.scope.apps, app?.slug) ? undefined : say(app?.name ?? 'this connection');
    }
    return undefined;
  }

  async function refuseAction(turn: { turnId: string }, action: string, args = {}) {
    const agent = await acting(turn.turnId);
    const refused = agent && (await refusal(agent, action, args));
    if (refused) throw notRun(refused);
    return agent;
  }

  async function refuseGroup(turn: { turnId: string }, group: ToolGroup, action: string) {
    const agent = await acting(turn.turnId);
    if (!agent) return;
    if (agent.archived)
      throw notRun(
        `${agent.name} is archived, so it cannot run ${action}. Nothing was opened or sent.`,
      );
    if (!groupAllowed(agent.scope, group)) throw notRun(outOfScope(groupNeed(group), agent.name));
  }

  const wakeGroup = (kind: string): ToolGroup => (kind === 'url_change' ? 'web' : 'workspace');

  async function manage(
    turn: { turnId: string },
    action: string,
    args: Record<string, unknown> = {},
  ) {
    const agent = await acting(turn.turnId);
    if (!agent) return;
    if (!agentActions.has(action)) {
      const group = primaryOnlyGroup(action);
      if (group)
        throw notRun(
          `${group} are for the primary agent only in this version, so ${agent.name} cannot run ${action}. Nothing was run or changed.`,
        );
      const error = notRun(unknownActionError(agent.name));
      logFailure('crew_manage_refused', error, { actionLength: action.length });
      throw error;
    }
    if (memoryActions.has(action)) return refuseGroup(turn, 'memory', action);
    if (action === 'skill_read' && !listed(agent.scope.skills, String(args.name ?? '')))
      throw notRun(outOfScope(`the ${String(args.name ?? '')} skill`, agent.name));
  }

  async function connections(
    turn: { turnId: string },
    action: 'list' | 'discover' | 'connect' | 'propose',
    service: string | undefined,
  ) {
    await refuseGroup(turn, 'apps', `manage_apps ${action}`);
    const agent = await acting(turn.turnId);
    if (!agent || action === 'list' || action === 'discover' || listed(agent.scope.apps, service))
      return;
    const named = service && (await readers.apps?.())?.find((app) => app.slug === service)?.name;
    throw notRun(outOfScope(named || (service ? titled(service) : 'a new app'), agent.name));
  }

  async function task(turn: { turnId: string }, input: unknown) {
    const request = input as { action?: unknown; wakeCheck?: { kind?: unknown } | null };
    if (request?.action !== 'update' || typeof request.wakeCheck?.kind !== 'string') return;
    await refuseGroup(turn, wakeGroup(request.wakeCheck.kind), `a ${request.wakeCheck.kind} check`);
  }

  type Guarded = Pick<
    ThreadDependencies,
    | 'integration'
    | 'manage'
    | 'browserStep'
    | 'requestCredential'
    | 'requestPayment'
    | 'connections'
    | 'task'
  >;

  function dispatchers<D extends Guarded>(dependencies: D): D {
    const { requestPayment, connections: manageApps, task: runTask } = dependencies;
    return {
      ...dependencies,
      integration: async (turn, action, args, options) => {
        await refuseAction(turn, action, args);
        return dependencies.integration(turn, action, args, options);
      },
      manage: async (turn, action, args, provenance) => {
        await manage(turn, action, args);
        return dependencies.manage(turn, action, args, provenance);
      },
      browserStep: async (turn, request, signal, admit) => {
        await refuseGroup(turn, 'browser', 'a browser step');
        return dependencies.browserStep(turn, request, signal, admit);
      },
      requestCredential: async (turn, input, admit) => {
        await refuseGroup(turn, 'sign_in', 'a sign-in');
        return dependencies.requestCredential(turn, input, admit);
      },
      ...(requestPayment && {
        requestPayment: async (turn, input, show, admit) => {
          await refuseGroup(turn, 'payments', 'a payment');
          return requestPayment(turn, input, show, admit);
        },
      }),
      ...(manageApps && {
        connections: async (action, service, turn, ...rest) => {
          if (turn) await connections(turn, action, service);
          return manageApps(action, service, turn, ...rest);
        },
      }),
      ...(runTask && {
        task: async (turn, input, ...rest) => {
          await task(turn, input);
          return runTask(turn, input, ...rest);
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
      await refuseAction(turn, action, args);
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
        const agent = await refuseAction(turn, action, args);
        const verdict = await trust.check(turn, action, args, ...rest);
        if (agent && verdict.confirm && (agent.archived || ['group', 'note'].includes(agent.place)))
          throw notRun(approvalPlaceError(agent.name));
        return verdict;
      }) as T['check'];
      return { ...trust, check };
    },
    describe<P extends { turn: { turnId: string } }, R>(
      describe: (proposal: P, signal?: AbortSignal) => Promise<R>,
    ) {
      return async (proposal: P, signal?: AbortSignal) => {
        const agent = await acting(proposal.turn.turnId);
        if (agent && (agent.archived || ['group', 'note'].includes(agent.place)))
          throw notRun(approvalPlaceError(agent.name));
        return describe(proposal, signal);
      };
    },
    executor<C extends { turnId: string }, R>(
      execute: (action: string, args: Record<string, unknown>, context: C) => Promise<R>,
    ) {
      return async (action: string, args: Record<string, unknown>, context: C) => {
        const refused = await acting(context.turnId).then(
          (agent) => agent && refusal(agent, action, args, true),
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        if (refused) throw notRun(refused);
        return execute(action, args, context);
      };
    },
    wakeCheck<C extends { kind: string }, R>(
      evaluate: (threadId: string, taskId: string, check: C) => Promise<R>,
    ) {
      return async (threadId: string, taskId: string, check: C) => {
        const agent = await taskAgent(taskId);
        const group = wakeGroup(check.kind);
        if (agent && (agent.archived || !groupAllowed(agent.scope, group)))
          throw new Error(noLongerInScope(groupNeed(group), agent.name));
        return evaluate(threadId, taskId, check);
      };
    },
    context(
      agent: RuntimeAgent | undefined,
      context: Pick<
        RuntimeContext,
        'turnId' | 'connectedApps' | 'mcpServers' | 'learnedSkills' | 'publish' | 'createAudio'
      >,
    ): Partial<RuntimeContext> {
      if (!agent || agent.primary) return {};
      const { scope } = agent;
      const turn = { turnId: context.turnId };
      const { publish, createAudio } = context;
      return {
        connectedApps: context.connectedApps?.filter((app) => listed(scope.apps, app.slug)),
        mcpServers: context.mcpServers?.filter((server) => listed(scope.mcp, server.connectionId)),
        learnedSkills: context.learnedSkills?.filter((skill) => listed(scope.skills, skill.name)),
        publish: async (path, name) => {
          await refuseGroup(turn, 'workspace', 'share_file');
          return publish(path, name);
        },
        ...(createAudio && {
          createAudio: async (text: string) => {
            await refuseGroup(turn, 'workspace', 'create_audio');
            return createAudio(text);
          },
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

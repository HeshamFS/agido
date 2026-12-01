import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { conversationsOf } from '../../shared/crew/visibility.ts';
import type { CrewScope } from '../../shared/crew/scope.ts';
import { logFailure } from '../failure-log.ts';
import { transaction } from '../transaction.ts';
import { groupAddressee } from '../../shared/crew/mentions.ts';
import {
  admitAgent,
  archivedError,
  archivedGroupError,
  crewFailure,
  missingAgentError,
  missingGroupError,
  uuidPattern,
} from './admission.ts';
import { boundToSql, visibleInSql, type TurnBinding } from './bindings.ts';

type Query = Pick<PoolClient, 'query'>;

export const replyTargetJoin = (conversation: string) =>
  `LEFT JOIN messages target ON target.id=m.reply_to_message_id AND target.owner_id=m.owner_id AND target.hidden_at IS NULL
     AND ${visibleInSql('target.owner_id', 'target.turn_id', 'target.thread_id', conversation)}`;

export const replyIdSql = (conversation: string) =>
  `CASE WHEN m.reply_to_message_id IS NULL OR EXISTS (SELECT 1 FROM messages reply_target
     WHERE reply_target.id=m.reply_to_message_id AND reply_target.owner_id=m.owner_id
       AND ${visibleInSql('reply_target.owner_id', 'reply_target.turn_id', 'reply_target.thread_id', conversation)})
   THEN m.reply_to_message_id END`;

export const primaryControlsError =
  "The primary agent's chat is the main chat: use its Stop and Restart.";

export interface CrewChat {
  conversationId: string;
  sessionId?: string;
  binding?: TurnBinding;
  agent?: { id: string; name: string };
  group?: { id: string; name: string };
}

export interface ChatTarget {
  agentId?: string;
  groupId?: string;
}

export const twoChatsError = 'Name an agent or a group, not both.';
export const groupCardError = 'This card belongs to no member of this group, so nothing was sent.';

async function resolveGroup(
  pool: Pool,
  ownerId: string,
  groupId: string,
  write: boolean,
): Promise<CrewChat> {
  if (!uuidPattern.test(groupId)) throw crewFailure(404, missingGroupError);
  const row = (
    await pool.query<{ id: string; name: string; session_id: string; archived: boolean }>(
      `SELECT id,name,session_id,archived_at IS NOT NULL AS archived FROM crew_groups
       WHERE owner_id=$1 AND id=$2`,
      [ownerId, groupId],
    )
  ).rows[0];
  if (!row) throw crewFailure(404, missingGroupError);
  if (write && row.archived) throw crewFailure(409, archivedGroupError(row.name));
  return {
    conversationId: row.session_id,
    sessionId: row.session_id,
    group: { id: row.id, name: row.name },
  };
}

async function groupMembers(client: Query, ownerId: string, sessionId: string) {
  const group = (
    await client.query<{ lead: string; members: string[] }>(
      `SELECT lead_agent_id AS lead,members::text[] AS members FROM crew_groups
       WHERE owner_id=$1 AND session_id=$2 AND archived_at IS NULL`,
      [ownerId, sessionId],
    )
  ).rows[0];
  if (!group)
    throw crewFailure(409, 'This group is archived or no longer exists, so nothing was sent.');
  const { rows } = await client.query<{ id: string; name: string }>(
    'SELECT id,name FROM crew_agents WHERE owner_id=$1 AND archived_at IS NULL ORDER BY id',
    [ownerId],
  );
  return { lead: group.lead, members: group.members, agents: rows };
}

export async function groupMessageBinding(
  client: Query,
  ownerId: string,
  sessionId: string,
  text: string,
  replyToMessageId: string | undefined,
): Promise<TurnBinding> {
  const { lead, members, agents } = await groupMembers(client, ownerId, sessionId);
  const replied = replyToMessageId
    ? (
        await client.query<{ agent_id: string | null }>(
          `SELECT ct.agent_id FROM messages m
           JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
           WHERE m.owner_id=$1 AND m.id=$2 AND ct.conversation_id=$3 AND ct.place='group'`,
          [ownerId, replyToMessageId, sessionId],
        )
      ).rows[0]?.agent_id
    : undefined;
  return {
    agentId: groupAddressee(text, agents, members, lead, replied),
    place: 'group',
    conversationId: sessionId,
  };
}

export async function groupCardBinding(
  client: Query,
  ownerId: string,
  sessionId: string,
  cardId: string,
): Promise<TurnBinding> {
  const agentId = (
    await client.query<{ agent_id: string | null }>(
      `SELECT ct.agent_id FROM card_interactions ci
       JOIN messages m ON m.id=ci.message_id AND m.owner_id=ci.owner_id
       JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
       WHERE ci.owner_id=$1 AND ci.id=$2 AND ct.conversation_id=$3 AND ct.place='group'`,
      [ownerId, cardId, sessionId],
    )
  ).rows[0]?.agent_id;
  if (!agentId) throw crewFailure(404, groupCardError);
  const binding: TurnBinding = { agentId, place: 'group', conversationId: sessionId };
  await admitAgent(client, ownerId, binding);
  return binding;
}

interface ChatRow {
  id: string;
  name: string;
  is_primary: boolean;
  scope: CrewScope;
  archived_at: Date | null;
  session_id: string | null;
}

const chatColumns = 'id,name,is_primary,scope,archived_at,session_id';

export async function ensureChatSession(client: Query, ownerId: string, agentId: string) {
  const row = (
    await client.query<ChatRow>(
      `SELECT ${chatColumns} FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE`,
      [ownerId, agentId],
    )
  ).rows[0];
  if (!row) throw crewFailure(404, missingAgentError);
  if (row.is_primary || row.session_id) return row;
  const session = randomUUID();
  await client.query(
    "INSERT INTO crew_sessions(session_id,owner_id,agent_id,kind) VALUES($1,$2,$3,'chat')",
    [session, ownerId, agentId],
  );
  await client.query(
    'UPDATE crew_agents SET session_id=$3,updated_at=now() WHERE owner_id=$1 AND id=$2',
    [ownerId, agentId, session],
  );
  return { ...row, session_id: session };
}

export async function resolveChat(
  pool: Pool,
  ownerId: string,
  threadId: string,
  target: ChatTarget,
  write = false,
): Promise<CrewChat> {
  const { agentId, groupId } = target;
  if (agentId !== undefined && groupId !== undefined) throw crewFailure(400, twoChatsError);
  if (groupId !== undefined) return resolveGroup(pool, ownerId, groupId, write);
  if (agentId === undefined) return { conversationId: threadId };
  if (!uuidPattern.test(agentId)) throw crewFailure(404, missingAgentError);
  let row = (
    await pool.query<ChatRow>(
      `SELECT ${chatColumns} FROM crew_agents WHERE owner_id=$1 AND id=$2`,
      [ownerId, agentId],
    )
  ).rows[0];
  if (!row) throw crewFailure(404, missingAgentError);
  if (row.is_primary) return { conversationId: threadId };
  if (write && row.archived_at) throw crewFailure(409, archivedError(row.name));
  if (!row.session_id)
    row = await transaction((client) => ensureChatSession(client, ownerId, agentId), pool);
  const session = row.session_id!;
  return {
    conversationId: session,
    sessionId: session,
    agent: { id: row.id, name: row.name },
    ...(write ? { binding: { agentId: row.id, place: 'chat', conversationId: session } } : {}),
  };
}

export async function cardInChat(client: Query, ownerId: string, chat: CrewChat, cardId: string) {
  if (chat.binding) await admitAgent(client, ownerId, chat.binding);
  return Boolean(
    (
      await client.query(
        `SELECT 1 FROM card_interactions ci JOIN messages m ON m.id=ci.message_id AND m.owner_id=ci.owner_id
         WHERE ci.owner_id=$1 AND ci.id=$2
           AND ${visibleInSql('m.owner_id', 'm.turn_id', 'm.thread_id', '$3::uuid')}`,
        [ownerId, cardId, chat.conversationId],
      )
    ).rowCount,
  );
}

export async function messageBoundToChat(
  client: Query,
  ownerId: string,
  chat: CrewChat,
  messageId: string,
) {
  if (chat.binding) await admitAgent(client, ownerId, chat.binding);
  return Boolean(
    (
      await client.query(
        `SELECT 1 FROM messages m WHERE m.owner_id=$1 AND m.id=$2
           AND ${boundToSql('m.owner_id', 'm.turn_id', 'm.thread_id', '$3::uuid')}`,
        [ownerId, messageId, chat.conversationId],
      )
    ).rowCount,
  );
}

export async function cardBoundToChat(
  client: Query,
  ownerId: string,
  chat: CrewChat,
  cardId: string,
) {
  const card = (
    await client.query<{ message_id: string }>(
      'SELECT message_id FROM card_interactions WHERE owner_id=$1 AND id=$2',
      [ownerId, cardId],
    )
  ).rows[0];
  return Boolean(card && (await messageBoundToChat(client, ownerId, chat, card.message_id)));
}

export async function dismissedTurns(
  client: Query,
  ownerId: string,
  chat: CrewChat,
  messageId: string,
) {
  if (!chat.group) return undefined;
  const { rows } = await client.query<{ id: string }>(
    `SELECT u.id FROM messages m
     JOIN crew_turns asking ON asking.owner_id=m.owner_id AND asking.turn_id=m.turn_id
       AND asking.place='group' AND asking.conversation_id=$3
     JOIN crew_turns ct ON ct.owner_id=asking.owner_id AND ct.place='group'
       AND ct.agent_id=asking.agent_id AND ct.conversation_id=$3
     JOIN turns u ON u.id=ct.turn_id AND u.owner_id=ct.owner_id
     WHERE m.owner_id=$1 AND m.id=$2 AND u.status IN ('queued','running','waiting')
     ORDER BY u.created_at,u.id`,
    [ownerId, messageId, chat.conversationId],
  );
  return rows.map((row) => row.id);
}

export function createConversationLookup(pool: Pool, ownerId: string) {
  const known = new Map<string, string[]>();
  async function conversations(turnIds: string[]) {
    const found = new Map<string, string[]>();
    const missing: string[] = [];
    for (const id of new Set(turnIds)) {
      const cached = known.get(id);
      if (cached) found.set(id, cached);
      else if (uuidPattern.test(id ?? '')) missing.push(id);
    }
    if (missing.length) {
      const { rows } = await pool.query<{
        id: string;
        thread_id: string;
        conversation_id: string | null;
        origin_conversation_id: string | null;
      }>(
        `SELECT u.id,u.thread_id,ct.conversation_id,ct.origin_conversation_id FROM turns u
         LEFT JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
         WHERE u.owner_id=$1 AND u.id=ANY($2::uuid[])`,
        [ownerId, missing],
      );
      if (known.size > 5000) known.clear();
      for (const row of rows) {
        const conversations = conversationsOf(
          row.conversation_id
            ? {
                conversationId: row.conversation_id,
                originConversationId: row.origin_conversation_id,
              }
            : null,
          row.thread_id,
        );
        known.set(row.id, conversations);
        found.set(row.id, conversations);
      }
    }
    return found;
  }
  const lookup = (turnIds: string[]) =>
    conversations(turnIds).catch((error: unknown) => {
      logFailure('crew_event_annotation', error);
      return new Map<string, string[]>();
    });
  async function activity<T extends { turnId: string }>(items: T[]) {
    const found = await lookup(items.map((item) => item.turnId));
    return items.map((item) => ({ ...item, conversations: found.get(item.turnId) ?? [] }));
  }
  return {
    activity,
    stream() {
      const signalled = new Set<string>();
      return {
        activity,
        async delta<T extends { turnId: string }>(event: T) {
          const found = (await lookup([event.turnId])).get(event.turnId);
          if (found) return { ...event, conversations: found };
          if (signalled.has(event.turnId)) return undefined;
          if (signalled.size > 1000) signalled.clear();
          signalled.add(event.turnId);
          return { type: 'refresh' };
        },
      };
    },
  };
}

export interface StopResult {
  ids: string[];
  browsers: string[];
}

export type CancelTurns = (turnIds: string[]) => Promise<string[]>;

export type AgentControls = ReturnType<typeof createAgentControls>;

export interface AgentControlDependencies {
  pool: Pool;
  ownerId: string;
  lockThread(client: PoolClient): Promise<{ id: string }>;
  cancellationTransaction<T>(action: (client: PoolClient) => Promise<T>, pool: Pool): Promise<T>;
  stopTask(client: PoolClient, id: string, threadId: string): Promise<StopResult>;
  cancelTurns(client: PoolClient, threadId: string, turnIds: string[]): Promise<StopResult>;
  afterStop(stopped: StopResult): Promise<void>;
}

export function createAgentControls(dependencies: AgentControlDependencies) {
  const { pool, ownerId } = dependencies;

  async function lockAgent(client: PoolClient, id: string) {
    if (!uuidPattern.test(id)) throw crewFailure(404, missingAgentError);
    const row = (
      await client.query<ChatRow>(
        `SELECT ${chatColumns} FROM crew_agents WHERE owner_id=$1 AND id=$2 FOR UPDATE`,
        [ownerId, id],
      )
    ).rows[0];
    if (!row) throw crewFailure(404, missingAgentError);
    return row;
  }

  async function stopWork(client: PoolClient, agentId: string, threadId: string) {
    const stopped: StopResult = { ids: [], browsers: [] };
    const merge = (result: StopResult) => {
      stopped.ids.push(...result.ids);
      stopped.browsers.push(...result.browsers);
    };
    const owned = await client.query<{ id: string }>(
      `SELECT t.id FROM tasks t
       JOIN turns u ON u.id=t.turn_id AND u.owner_id=t.owner_id AND u.thread_id=$3
       JOIN crew_turns ct ON ct.owner_id=t.owner_id AND ct.turn_id=t.turn_id
       WHERE t.owner_id=$1 AND ct.agent_id=$2 AND t.state='open'
       ORDER BY t.created_at,t.id`,
      [ownerId, agentId, threadId],
    );
    for (const task of owned.rows) merge(await dependencies.stopTask(client, task.id, threadId));
    const bound = await client.query<{ id: string }>(
      `SELECT u.id FROM turns u JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
       WHERE u.owner_id=$1 AND u.thread_id=$2 AND ct.agent_id=$3 AND u.status IN ('queued','running','waiting')`,
      [ownerId, threadId, agentId],
    );
    if (bound.rowCount)
      merge(
        await dependencies.cancelTurns(
          client,
          threadId,
          bound.rows.map((row) => row.id),
        ),
      );
    return { ids: [...new Set(stopped.ids)], browsers: [...new Set(stopped.browsers)] };
  }

  function canceller(client: PoolClient, threadId: string, stopped: StopResult): CancelTurns {
    return async (turnIds) => {
      if (!turnIds.length) return [];
      const result = await dependencies.cancelTurns(client, threadId, turnIds);
      stopped.ids.push(...result.ids);
      stopped.browsers.push(...result.browsers);
      return result.ids;
    };
  }

  async function cancelling<T>(
    action: (client: PoolClient, threadId: string, cancel: CancelTurns) => Promise<T>,
  ) {
    const stopped: StopResult = { ids: [], browsers: [] };
    const value = await dependencies.cancellationTransaction(async (client) => {
      const thread = await dependencies.lockThread(client);
      return action(client, thread.id, canceller(client, thread.id, stopped));
    }, pool);
    if (stopped.ids.length) await dependencies.afterStop(stopped);
    return value;
  }

  async function controlled<T>(
    id: string,
    action: (
      client: PoolClient,
      agent: ChatRow,
      threadId: string,
    ) => Promise<T & { stopped?: StopResult }>,
  ) {
    const result = await dependencies.cancellationTransaction(async (client) => {
      const thread = await dependencies.lockThread(client);
      const agent = await lockAgent(client, id);
      return action(client, agent, thread.id);
    }, pool);
    if (result.stopped) await dependencies.afterStop(result.stopped);
    return result;
  }

  async function stop(id: string) {
    const { stopped } = await controlled(id, async (client, agent, threadId) => {
      if (agent.is_primary) throw crewFailure(400, primaryControlsError);
      return { stopped: await stopWork(client, agent.id, threadId) };
    });
    return { ok: true as const, stopped: stopped?.ids.length ?? 0 };
  }

  async function reset(id: string) {
    const { stopped, conversationId } = await controlled(id, async (client, agent, threadId) => {
      if (agent.is_primary) throw crewFailure(400, primaryControlsError);
      if (agent.archived_at) throw crewFailure(409, archivedError(agent.name));
      const stopped = await stopWork(client, agent.id, threadId);
      await client.query(
        `UPDATE approvals a SET status='expired' FROM crew_turns ct
         WHERE ct.owner_id=a.owner_id AND ct.turn_id=a.turn_id AND a.owner_id=$1 AND ct.agent_id=$2 AND a.status='pending'`,
        [ownerId, agent.id],
      );
      const session = randomUUID();
      await client.query(
        "INSERT INTO crew_sessions(session_id,owner_id,agent_id,kind) VALUES($1,$2,$3,'chat')",
        [session, ownerId, agent.id],
      );
      await client.query(
        'UPDATE crew_agents SET session_id=$3,updated_at=now() WHERE owner_id=$1 AND id=$2',
        [ownerId, agent.id, session],
      );
      return { stopped, conversationId: session };
    });
    return { ok: true as const, stopped: stopped?.ids.length ?? 0, conversationId };
  }

  async function archive<T>(
    id: string,
    mark: (client: PoolClient, agent: ChatRow, cancel: CancelTurns) => Promise<T>,
    blocked?: (client: PoolClient, agent: ChatRow) => Promise<void>,
  ) {
    const { value } = await controlled(id, async (client, agent, threadId) => {
      const stopped: StopResult = { ids: [], browsers: [] };
      const cancel = canceller(client, threadId, stopped);
      if (agent.archived_at) return { value: await mark(client, agent, cancel), stopped };
      if (!agent.is_primary) {
        await blocked?.(client, agent);
        const own = await stopWork(client, agent.id, threadId);
        stopped.ids.push(...own.ids);
        stopped.browsers.push(...own.browsers);
      }
      return { value: await mark(client, agent, cancel), stopped };
    });
    return value;
  }

  return { stop, reset, archive, cancelling };
}

export async function agentNamedText(
  client: Query,
  ownerId: string,
  messageId: string,
  text: string,
) {
  if (!text.trim()) return text;
  const agent = (
    await client.query<{ name: string }>(
      `SELECT a.name FROM messages m
       JOIN crew_turns ct ON ct.owner_id=m.owner_id AND ct.turn_id=m.turn_id
       JOIN crew_agents a ON a.owner_id=ct.owner_id AND a.id=ct.agent_id
       WHERE m.owner_id=$1 AND m.id=$2 AND NOT a.is_primary`,
      [ownerId, messageId],
    )
  ).rows[0];
  return agent ? `${agent.name}: ${text}` : text;
}

export const chatReactionSql = (owner: string, conversation: string, agent: string) =>
  `CASE WHEN ${agent} IS NULL THEN ${visibleInSql('m.owner_id', 'm.turn_id', 'm.thread_id', conversation)}
   ELSE EXISTS (SELECT 1 FROM crew_sessions shown WHERE shown.owner_id=${owner} AND shown.agent_id=${agent}
     AND shown.kind='chat' AND ${visibleInSql('m.owner_id', 'm.turn_id', 'm.thread_id', 'shown.session_id')}) END`;

export async function reactionWakes(
  client: Query,
  ownerId: string,
  messageId: string,
  source: { conversationId?: string; agentId?: string },
) {
  if (!source.agentId && source.conversationId) {
    const group = (
      await client.query<{ name: string; archived: boolean }>(
        `SELECT name,archived_at IS NOT NULL AS archived FROM crew_groups
         WHERE owner_id=$1 AND session_id=$2 FOR SHARE`,
        [ownerId, source.conversationId],
      )
    ).rows[0];
    if (group?.archived) throw crewFailure(409, archivedGroupError(group.name));
  }
  if (!source.agentId)
    return Boolean(
      (
        await client.query(
          `SELECT 1 FROM messages m WHERE m.owner_id=$1 AND m.id=$2
             AND ${boundToSql('m.owner_id', 'm.turn_id', 'm.thread_id', 'm.thread_id')}`,
          [ownerId, messageId],
        )
      ).rowCount,
    );
  const agent = (
    await client.query<{
      name: string;
      session_id: string | null;
      archived: boolean;
      current: boolean;
    }>(
      `SELECT ca.name,ca.session_id,ca.archived_at IS NOT NULL AS archived,
         EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=ca.owner_id AND m.id=$3
           AND ${visibleInSql('m.owner_id', 'm.turn_id', 'm.thread_id', 'ca.session_id')}) AS current
       FROM crew_agents ca WHERE ca.owner_id=$1 AND ca.id=$2 FOR SHARE OF ca`,
      [ownerId, source.agentId, messageId],
    )
  ).rows[0];
  if (agent?.archived) throw crewFailure(409, archivedError(agent.name));
  if (!agent || !agent.current || agent.session_id !== source.conversationId) return false;
  await admitAgent(client, ownerId, {
    agentId: source.agentId,
    place: 'chat',
    conversationId: agent.session_id,
  });
  return true;
}

export const paymentChatError = (name: string | null) =>
  `This payment belongs to ${name ? `${name}'s chat` : 'another chat'}: open it there. Nothing was entered.`;

export async function paymentChatRefusal(
  client: Query,
  ownerId: string,
  turnId: string,
  agentId: string | undefined,
) {
  if (agentId !== undefined && !uuidPattern.test(agentId)) return paymentChatError(null);
  const row = (
    await client.query<{ shown: boolean; name: string | null }>(
      `SELECT (ct.turn_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM crew_activation ca2 WHERE ca2.owner_id=u.owner_id))
         AND COALESCE(ct.conversation_id,u.thread_id) IS NOT DISTINCT FROM
           CASE WHEN $3::uuid IS NULL THEN u.thread_id
             ELSE (SELECT CASE WHEN a.is_primary THEN u.thread_id ELSE a.session_id END FROM crew_agents a
               WHERE a.owner_id=u.owner_id AND a.id=$3::uuid AND a.archived_at IS NULL) END AS shown,
         ca.name
       FROM turns u
       LEFT JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
       LEFT JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id AND NOT ca.is_primary
       WHERE u.owner_id=$1 AND u.id=$2`,
      [ownerId, turnId, agentId ?? null],
    )
  ).rows[0];
  return row?.shown ? undefined : paymentChatError(row?.name ?? null);
}

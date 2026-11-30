import type { Pool, PoolClient } from 'pg';
import { conversationsOf, visibleIn, type CrewPlace } from '../../shared/crew/visibility.ts';
import {
  admitAgent,
  archivedError,
  archivedGroupError,
  crewFailure,
  groupMemberError,
  groupMemberRequiredError,
  missingAgentError,
  missingGroupError,
} from './admission.ts';
import { scheduleBinding } from './schedules.ts';

export interface TurnBinding {
  agentId: string | null;
  place: CrewPlace;
  conversationId: string;
  originConversationId?: string | null;
  chainId?: string | null;
  seq?: number | null;
  generation?: { assignment: string; revision: string };
}

export const foreignCardError =
  'This approval belongs to another chat, so this reply approved nothing. Answer it in that chat.';

export const unboundTurnError =
  'This work has no crew record, so it did not run. Nothing was sent or changed.';

export const groupBindingError =
  'The crew record could not be written: work in a group must name the member it is for.';

type Query = Pick<PoolClient, 'query'>;

interface BindingFacts {
  thread_id: string;
  session_id: string;
  source: string;
  source_id: string | null;
  parent_agent_id: string | null;
  parent_place: CrewPlace | null;
  parent_conversation_id: string | null;
  parent_origin_conversation_id: string | null;
  parent_chain_id: string | null;
  parent_seq: number | null;
  session_agent_id: string | null;
  session_kind: 'chat' | 'group' | 'task' | null;
  agent_chat_session_id: string | null;
}

function parentBinding(facts: BindingFacts): TurnBinding | undefined {
  if (facts.parent_place && facts.parent_conversation_id)
    return {
      agentId: facts.parent_agent_id,
      place: facts.parent_place,
      conversationId: facts.parent_conversation_id,
      originConversationId: facts.parent_origin_conversation_id,
      chainId: facts.parent_chain_id,
      seq: facts.parent_seq,
    };
}

function derivedBinding(facts: BindingFacts): TurnBinding {
  if (facts.session_kind)
    return {
      agentId: facts.session_agent_id,
      place: facts.session_kind,
      conversationId:
        facts.session_kind === 'task'
          ? (facts.agent_chat_session_id ?? facts.thread_id)
          : facts.session_id,
    };
  return {
    agentId: null,
    place:
      facts.source === 'task'
        ? 'task'
        : facts.source === 'user' && facts.session_id === facts.thread_id
          ? 'chat'
          : 'event',
    conversationId: facts.thread_id,
  };
}

export async function bindTurn(
  client: Query,
  ownerId: string,
  turnId: string,
  explicit?: TurnBinding,
) {
  let binding = explicit;
  if (!binding) {
    const facts = (
      await client.query<BindingFacts>(
        `SELECT u.thread_id,u.session_id,u.source,u.source_id,
           pb.agent_id AS parent_agent_id,pb.place AS parent_place,pb.conversation_id AS parent_conversation_id,
           pb.origin_conversation_id AS parent_origin_conversation_id,pb.chain_id AS parent_chain_id,pb.seq AS parent_seq,
           cs.agent_id AS session_agent_id,cs.kind AS session_kind,ca.session_id AS agent_chat_session_id
         FROM turns u
         LEFT JOIN turns p ON p.id=u.parent_turn_id AND p.owner_id=u.owner_id AND p.session_id=u.session_id
         LEFT JOIN crew_turns pb ON pb.owner_id=u.owner_id AND pb.turn_id=p.id
         LEFT JOIN crew_sessions cs ON cs.owner_id=u.owner_id AND cs.session_id=u.session_id
         LEFT JOIN crew_agents ca ON ca.owner_id=u.owner_id AND ca.id=cs.agent_id
         WHERE u.id=$1 AND u.owner_id=$2`,
        [turnId, ownerId],
      )
    ).rows[0];
    if (!facts) throw new Error('The crew record could not be written: the turn does not exist.');
    if (facts.session_kind === 'group') throw new Error(groupBindingError);
    binding =
      parentBinding(facts) ??
      (facts.source === 'schedule'
        ? await scheduleBinding(client, ownerId, facts.source_id, facts.thread_id)
        : derivedBinding(facts));
  }
  await admitAgent(client, ownerId, binding, Boolean(explicit));
  await client.query(
    `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id,origin_conversation_id,chain_id,seq)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      turnId,
      ownerId,
      binding.agentId,
      binding.place,
      binding.conversationId,
      binding.originConversationId ?? null,
      binding.chainId ?? null,
      binding.seq ?? null,
    ],
  );
  if (binding.place === 'schedule' && binding.generation)
    await client.query(
      `INSERT INTO crew_run_generations(turn_id,owner_id,agent_id,assignment_generation,agent_revision)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT (turn_id) DO NOTHING`,
      [
        turnId,
        ownerId,
        binding.agentId,
        binding.generation.assignment,
        binding.generation.revision,
      ],
    );
  return binding;
}

export async function refusedTurns(client: Query, ownerId: string, turnIds: string[]) {
  if (!turnIds.length) return new Map<string, string>();
  const { rows } = await client.query<{ id: string; unbound: boolean; archived: string | null }>(
    `SELECT queued.turn AS id,
       NOT EXISTS (SELECT 1 FROM crew_turns ct WHERE ct.owner_id=$1 AND ct.turn_id=queued.turn) AS unbound,
       (SELECT ca.name FROM crew_turns ct JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id
         WHERE ct.owner_id=$1 AND ct.turn_id=queued.turn AND ca.archived_at IS NOT NULL) AS archived
     FROM unnest($2::uuid[]) AS queued(turn)
     WHERE EXISTS (SELECT 1 FROM crew_activation WHERE owner_id=$1)`,
    [ownerId, turnIds],
  );
  const refused = new Map<string, string>();
  const stopped = (reason: string) =>
    `${reason} This work was stopped. Nothing was sent or changed.`;
  for (const row of rows)
    if (row.unbound) refused.set(row.id, unboundTurnError);
    else if (row.archived !== null) refused.set(row.id, stopped(archivedError(row.archived)));
  for (const [id, reason] of await groupRefusals(client, ownerId, turnIds))
    if (!refused.has(id)) refused.set(id, stopped(reason));
  return refused;
}

async function groupRefusals(client: Query, ownerId: string, turnIds: string[]) {
  const turns = (
    await client.query<{
      turn_id: string;
      agent_id: string | null;
      conversation_id: string;
      session_id: string | null;
    }>(
      `SELECT ct.turn_id,ct.agent_id,ct.conversation_id,u.session_id FROM crew_turns ct
       LEFT JOIN turns u ON u.owner_id=ct.owner_id AND u.id=ct.turn_id
       WHERE ct.owner_id=$1 AND ct.turn_id=ANY($2::uuid[]) AND ct.place='group'`,
      [ownerId, turnIds],
    )
  ).rows;
  const refusals = new Map<string, string>();
  if (!turns.length) return refusals;
  const agents = new Map(
    (
      await client.query<{ id: string; name: string; archived: boolean }>(
        `SELECT id,name,archived_at IS NOT NULL AS archived FROM crew_agents
         WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE`,
        [ownerId, turns.flatMap((turn) => (turn.agent_id ? [turn.agent_id] : []))],
      )
    ).rows.map((row) => [row.id, row]),
  );
  const groups = new Map(
    (
      await client.query<{
        session_id: string;
        name: string;
        members: string[];
        archived: boolean;
      }>(
        `SELECT session_id,name,members::text[] AS members,archived_at IS NOT NULL AS archived FROM crew_groups
         WHERE owner_id=$1 AND session_id=ANY($2::uuid[]) ORDER BY id FOR SHARE`,
        [ownerId, turns.map((turn) => turn.conversation_id)],
      )
    ).rows.map((row) => [row.session_id, row]),
  );
  for (const turn of turns) {
    const agent = turn.agent_id ? agents.get(turn.agent_id) : undefined;
    const group = groups.get(turn.conversation_id);
    const reason = !turn.agent_id
      ? groupMemberRequiredError
      : !agent
        ? missingAgentError
        : agent.archived
          ? archivedError(agent.name)
          : !group || turn.session_id !== turn.conversation_id
            ? missingGroupError
            : group.archived
              ? archivedGroupError(group.name)
              : !group.members.includes(agent.id)
                ? groupMemberError(agent.name, group.name)
                : undefined;
    if (reason) refusals.set(turn.turn_id, reason);
  }
  return refusals;
}
export function withMemberSupersession(sql: string, superseding: string) {
  if (!sql.includes(superseding) || !superseding.endsWith(')'))
    throw new Error(
      'The superseding-turn predicate changed, so the crew member rule cannot apply.',
    );
  return sql.replace(
    superseding,
    `${superseding.slice(0, -1)} AND NOT ${otherGroupMemberSql('u.owner_id', 'n.id', 'u.id')})`,
  );
}

export const memberScopeSql = (owner: string, turn: string, group: string, agent: string) =>
  `(NOT ${group}::boolean OR ${turnAgentSql(owner, turn)} IS NOT DISTINCT FROM ${agent}::uuid)`;
const bindingOf = (owner: string, turn: string) =>
  `FROM crew_turns ct WHERE ct.owner_id=${owner} AND ct.turn_id=${turn}`;

export const turnConversationSql = (owner: string, turn: string, thread: string) =>
  `COALESCE((SELECT ct.conversation_id ${bindingOf(owner, turn)}),${thread})`;

export const turnConversationsSql = (owner: string, turn: string, thread: string) =>
  `ARRAY[${turnConversationSql(owner, turn, thread)},(SELECT ct.origin_conversation_id ${bindingOf(owner, turn)})]`;

export const replyVisibleSql = (message: string, conversations: string) =>
  `EXISTS (SELECT 1 FROM unnest(${conversations}) AS reader(conversation)
    WHERE reader.conversation IS NOT NULL
      AND ${visibleInSql(`${message}.owner_id`, `${message}.turn_id`, `${message}.thread_id`, 'reader.conversation')})`;

export async function turnConversations(
  client: Query,
  ownerId: string,
  turnId: string,
  threadId: string,
) {
  const row = (
    await client.query<{ conversation_id: string; origin_conversation_id: string | null }>(
      'SELECT conversation_id,origin_conversation_id FROM crew_turns WHERE owner_id=$1 AND turn_id=$2',
      [ownerId, turnId],
    )
  ).rows[0];
  return conversationsOf(
    row
      ? { conversationId: row.conversation_id, originConversationId: row.origin_conversation_id }
      : null,
    threadId,
  );
}

export async function withoutForeignReply<
  T extends {
    replyToMessageId?: string;
    replyQuote?: string;
    approvalAnswer?: unknown;
    questionAnswer?: unknown;
    cardChoice?: boolean;
    conversationId?: string;
    binding?: TurnBinding;
    client?: unknown;
  },
>(client: Query, ownerId: string, options: T): Promise<T> {
  if (!options.replyToMessageId || options.approvalAnswer || options.questionAnswer !== undefined)
    return options;
  const conversation = options.binding?.conversationId ?? options.conversationId;
  const reader = conversation ? '$3::uuid' : 'm.thread_id';
  const target = (
    await client.query<{ visible: boolean; foreign_card: boolean }>(
      `SELECT ${visibleInSql('m.owner_id', 'm.turn_id', 'm.thread_id', reader)} AS visible,
         EXISTS (SELECT 1 FROM approvals a WHERE a.owner_id=m.owner_id AND a.confirmation_message_id=m.id
           AND NOT ${boundToSql('a.owner_id', 'a.turn_id', 'a.thread_id', reader)}) AS foreign_card
       FROM messages m WHERE m.owner_id=$1 AND m.id=$2`,
      conversation
        ? [ownerId, options.replyToMessageId, conversation]
        : [ownerId, options.replyToMessageId],
    )
  ).rows[0];
  if (target?.foreign_card && !options.client) throw crewFailure(409, foreignCardError);
  if (!target || (target.visible && !target.foreign_card)) return options;
  if (options.cardChoice && !target.foreign_card) return options;
  return { ...options, replyToMessageId: undefined, replyQuote: undefined };
}

export const turnAgentSql = (owner: string, turn: string) =>
  `(SELECT ct.agent_id ${bindingOf(owner, turn)})`;

export const visibleInSql = (owner: string, turn: string, thread: string, conversation: string) =>
  `COALESCE((SELECT ct.conversation_id=${conversation} OR ct.origin_conversation_id IS NOT DISTINCT FROM ${conversation} ${bindingOf(owner, turn)}),${thread}=${conversation})`;

export const turnAgentViewSql = (owner: string, turn: string) =>
  `(SELECT json_build_object('id',ca.id,'name',ca.name,'accent',ca.accent)
    FROM crew_turns ct JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id
    WHERE ct.owner_id=${owner} AND ct.turn_id=${turn} AND NOT ca.is_primary)`;

export const projectedSql = (owner: string, turn: string, conversation: string) =>
  `COALESCE((SELECT ct.conversation_id<>${conversation} ${bindingOf(owner, turn)}),false)`;

export const boundToSql = (owner: string, turn: string, thread: string, conversation: string) =>
  `${turnConversationSql(owner, turn, thread)}=${conversation}`;

const boundSql = (owner: string, turn: string) =>
  `(EXISTS (SELECT 1 FROM crew_turns ct WHERE ct.owner_id=${owner} AND ct.turn_id=${turn})
    OR NOT EXISTS (SELECT 1 FROM crew_activation ca WHERE ca.owner_id=${owner}))`;

export const sameBindingSql = (owner: string, turn: string, other: string, thread: string) =>
  `(${boundSql(owner, turn)} AND ${boundSql(owner, other)}
    AND ${turnAgentSql(owner, turn)} IS NOT DISTINCT FROM ${turnAgentSql(owner, other)}
    AND ${turnConversationSql(owner, turn, thread)}=${turnConversationSql(owner, other, thread)})`;

export async function continuesIn(
  client: Query,
  ownerId: string,
  turnId: string,
  threadId: string,
  conversationId: string,
  incoming?: TurnBinding,
) {
  if (incoming?.place === 'chat') await admitAgent(client, ownerId, incoming);
  const row = (
    await client.query<{
      agent_id: string | null;
      place: CrewPlace;
      conversation_id: string;
      origin_conversation_id: string | null;
    }>(
      'SELECT agent_id,place,conversation_id,origin_conversation_id FROM crew_turns WHERE owner_id=$1 AND turn_id=$2',
      [ownerId, turnId],
    )
  ).rows[0];
  if (row?.place === 'note') return false;
  const binding = row && {
    conversationId: row.conversation_id,
    originConversationId: row.origin_conversation_id,
  };
  if (!visibleIn(conversationsOf(binding, threadId), conversationId)) return false;
  return incoming?.place !== 'group' || (row?.agent_id ?? null) === incoming.agentId;
}

export const otherGroupMemberSql = (owner: string, turn: string, other: string) =>
  `EXISTS (SELECT 1 FROM crew_turns theirs JOIN crew_turns mine ON mine.owner_id=theirs.owner_id AND mine.turn_id=${other}
    WHERE theirs.owner_id=${owner} AND theirs.turn_id=${turn} AND theirs.place='group' AND theirs.agent_id IS DISTINCT FROM mine.agent_id)`;

export const chatSessionSql = (owner: string, session: string, thread: string) =>
  `(${session}=${thread} OR EXISTS (SELECT 1 FROM crew_sessions cs WHERE cs.owner_id=${owner} AND cs.session_id=${session} AND cs.kind='chat'))`;

export const actingSeesSql = (owner: string, turn: string, thread: string, acting: string) =>
  `CASE WHEN ${acting} IS NULL OR NOT EXISTS (SELECT 1 FROM crew_turns ab WHERE ab.owner_id=${owner} AND ab.turn_id=${acting})
     THEN NOT EXISTS (SELECT 1 FROM crew_activation av WHERE av.owner_id=${owner})
     ELSE EXISTS (SELECT 1 FROM crew_turns ab LEFT JOIN crew_agents aa ON aa.owner_id=ab.owner_id AND aa.id=ab.agent_id
       WHERE ab.owner_id=${owner} AND ab.turn_id=${acting} AND (
         ((ab.agent_id IS NULL OR aa.is_primary) AND ab.place IN ('chat','legacy') AND ab.conversation_id=${thread})
         OR ${visibleInSql(owner, turn, thread, 'ab.conversation_id')}
         OR (ab.origin_conversation_id IS NOT NULL AND ${visibleInSql(owner, turn, thread, 'ab.origin_conversation_id')})))
   END`;

export const sameGroupMemberSql = (owner: string, turn: string, acting: string) =>
  `NOT EXISTS (SELECT 1 FROM crew_turns actor WHERE actor.owner_id=${owner} AND actor.turn_id=${acting} AND actor.place='group'
    AND NOT EXISTS (SELECT 1 FROM crew_turns target WHERE target.owner_id=actor.owner_id AND target.turn_id=${turn}
      AND target.place='group' AND target.conversation_id=actor.conversation_id AND target.agent_id=actor.agent_id))`;

export const noteTurnSql = (owner: string, turn: string) =>
  `EXISTS (SELECT 1 FROM crew_turns nt WHERE nt.owner_id=${owner} AND nt.turn_id=${turn} AND nt.place='note')`;

export const noteShownSql = (owner: string, turn: string, acting: string) =>
  `NOT EXISTS (SELECT 1 FROM crew_turns nt WHERE nt.owner_id=${owner} AND nt.turn_id=${turn} AND nt.place='note'
    AND NOT EXISTS (SELECT 1 FROM crew_turns b WHERE b.owner_id=${owner} AND b.turn_id=${acting}
      AND b.conversation_id=nt.conversation_id))`;

export async function conversationNoteTurns(
  client: Query,
  ownerId: string,
  conversationId: string,
) {
  return (
    await client.query<{ id: string }>(
      `SELECT u.id FROM turns u JOIN crew_turns ct ON ct.owner_id=u.owner_id AND ct.turn_id=u.id
       WHERE u.owner_id=$1 AND ct.place='note' AND ct.conversation_id=$2 AND u.status IN ('queued','running','waiting')`,
      [ownerId, conversationId],
    )
  ).rows.map((row) => row.id);
}

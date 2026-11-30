import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  noteInputSchema,
  noteLimit,
  noteLimitError,
  primaryNoteSender,
  type NotePresentation,
} from '../../shared/crew/notes.ts';
import type { CrewPlace } from '../../shared/crew/visibility.ts';
import { untrustedBlock } from '../../shared/untrusted.ts';
import { refresh } from '../events.ts';
import { lockKey } from '../locks.ts';
import { afterCommit, transaction } from '../transaction.ts';
import { archivedError } from './admission.ts';
import { unboundTurnError, type TurnBinding } from './bindings.ts';
import { ensureChatSession } from './chats.ts';

export const unknownReceiverError = (name: string) =>
  `No active agent is called ${name}, so the note was not sent.`;
export const selfNoteError = 'A note to yourself was not sent: name another agent.';

export interface NoteDependencies {
  pool: Pool;
  ownerId: string;
  lockThread(client: PoolClient): Promise<{ id: string }>;
  withTurnLock<T>(
    turnId: string,
    operation: (client: PoolClient) => Promise<T>,
    database: PoolClient,
  ): Promise<T>;
  enqueueTurn(
    prompt: string,
    options: {
      source: 'note';
      background: true;
      channel: 'web';
      client: PoolClient;
      binding: TurnBinding;
    },
  ): Promise<string>;
}

export function notePrompt(from: string, text: string) {
  return untrustedBlock(`a note from ${from}, another agent of the owner`, text);
}

export function createCrewNotes(dependencies: NoteDependencies) {
  const { pool, ownerId } = dependencies;

  async function sender(client: PoolClient, turnId: string) {
    const row = (
      await client.query<{
        agent_id: string | null;
        place: CrewPlace;
        chain_id: string | null;
        seq: number | null;
        name: string | null;
        is_primary: boolean | null;
        archived: boolean | null;
      }>(
        `SELECT ct.agent_id,ct.place,ct.chain_id,ct.seq,
           CASE WHEN ct.agent_id IS NULL
             THEN (SELECT p.name FROM crew_agents p WHERE p.owner_id=ct.owner_id AND p.is_primary AND p.archived_at IS NULL)
             ELSE ca.name END AS name,
           COALESCE(ca.is_primary,ct.agent_id IS NULL) AS is_primary,
           ct.agent_id IS NOT NULL AND (ca.id IS NULL OR ca.archived_at IS NOT NULL) AS archived
         FROM crew_turns ct LEFT JOIN crew_agents ca ON ca.owner_id=ct.owner_id AND ca.id=ct.agent_id
         WHERE ct.owner_id=$1 AND ct.turn_id=$2`,
        [ownerId, turnId],
      )
    ).rows[0];
    if (!row) throw new Error(unboundTurnError);
    if (row.archived) throw new Error(archivedError(row.name ?? 'This agent'));
    return { ...row, name: row.name ?? primaryNoteSender, primary: Boolean(row.is_primary) };
  }

  async function receiver(client: PoolClient, name: string, threadId: string) {
    const row = (
      await client.query<{ id: string; name: string; is_primary: boolean }>(
        `SELECT id,name,is_primary FROM crew_agents
         WHERE owner_id=$1 AND archived_at IS NULL AND lower(name)=lower($2) FOR UPDATE`,
        [ownerId, name],
      )
    ).rows[0];
    if (!row) throw new Error(unknownReceiverError(name));
    if (row.is_primary) return { ...row, agentId: null, conversationId: threadId };
    const chat = await ensureChatSession(client, ownerId, row.id);
    if (chat.archived_at || !chat.session_id) throw new Error(unknownReceiverError(name));
    return { ...row, agentId: row.id, conversationId: chat.session_id };
  }

  async function chain(
    client: PoolClient,
    from: { place: CrewPlace; chain_id: string | null; seq: number | null },
  ) {
    if (from.place !== 'note') return { chainId: randomUUID(), seq: 1 };
    if (!from.chain_id || from.seq === null)
      throw new Error('This note has no exchange record, so the reply was not sent.');
    await lockKey(client, `crew-note-chain:${from.chain_id}`);
    const sent = (
      await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM crew_turns WHERE owner_id=$1 AND chain_id=$2 AND place='note'",
        [ownerId, from.chain_id],
      )
    ).rows[0]!.count;
    if (sent >= noteLimit) throw new Error(noteLimitError);
    return { chainId: from.chain_id, seq: from.seq + 1 };
  }

  async function message(turn: { threadId: string; turnId: string }, raw: unknown) {
    const input = noteInputSchema.safeParse(raw);
    if (!input.success)
      throw new Error(
        `The note was not sent: ${input.error.issues.map((issue) => `${issue.path.join('.') || 'input'} ${issue.message}`).join('; ')}`,
      );
    const { to, text } = input.data;
    const sent = await transaction(async (client) => {
      const thread = await dependencies.lockThread(client);
      return dependencies.withTurnLock(
        turn.turnId,
        async () => {
          const from = await sender(client, turn.turnId);
          const target = await receiver(client, to, thread.id);
          if (target.agentId === from.agent_id || (target.is_primary && from.primary))
            throw new Error(selfNoteError);
          const link = await chain(client, from);
          const binding: TurnBinding = {
            agentId: target.agentId,
            place: 'note',
            conversationId: target.conversationId,
            chainId: link.chainId,
            seq: link.seq,
          };
          const noteTurn = await dependencies.enqueueTurn(notePrompt(from.name, text), {
            source: 'note',
            background: true,
            channel: 'web',
            client,
            binding,
          });
          const presentation: NotePresentation = { kind: 'note', from: from.name };
          await client.query(
            `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,presentation)
             VALUES($1,$2,'assistant',$3,$4,$5,$6)`,
            [randomUUID(), ownerId, text, thread.id, noteTurn, JSON.stringify(presentation)],
          );
          afterCommit(client, refresh);
          return { to: target.name, seq: link.seq };
        },
        client,
      );
    }, pool);
    return {
      status: 'sent',
      to: sent.to,
      message: `The note reached ${sent.to}. Its answer, if any, arrives later as a note in this chat; do not wait for it.`,
    };
  }

  return { message };
}

import { z } from 'zod';
import { untrustedBlock } from '../untrusted.ts';
import { characterCount, nameLimit } from './contract.ts';

export const noteLimit = 4;
export const noteTextLimit = 4000;
export const noteLimitError = 'Note limit reached for this exchange.';
export const primaryNoteSender = 'Main chat';

export interface NotePresentation {
  kind: 'note';
  from: string;
  type?: undefined;
}

const within = (limit: number) => (value: string) => characterCount(value) <= limit;

export const notePresentationSchema = z.strictObject({
  kind: z.literal('note'),
  from: z.string().min(1).refine(within(nameLimit)),
});

export function noteOf(value: unknown): NotePresentation | undefined {
  const parsed = notePresentationSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function noteContent(from: string, text: string) {
  return untrustedBlock(`a note from ${from}, another agent of the owner`, text);
}

export const noteInputSchema = z.strictObject({
  action: z.literal('message'),
  to: z.string().trim().min(1).refine(within(nameLimit), `Use at most ${nameLimit} characters.`),
  text: z
    .string()
    .refine((value) => value.trim().length > 0, 'Write the note.')
    .refine(within(noteTextLimit), `Use at most ${noteTextLimit} characters.`),
});

export type NoteInput = z.infer<typeof noteInputSchema>;

export function noteInputError(raw: unknown) {
  const input = noteInputSchema.safeParse(raw);
  return input.success
    ? undefined
    : `The note was not sent: ${input.error.issues.map((issue) => `${issue.path.join('.') || 'input'} ${issue.message}`).join('; ')}`;
}

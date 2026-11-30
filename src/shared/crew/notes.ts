import { z } from 'zod';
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

export const notePresentationSchema = z.strictObject({
  kind: z.literal('note'),
  from: z.string().min(1).max(nameLimit),
});

export function noteOf(value: unknown): NotePresentation | undefined {
  const parsed = notePresentationSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export const noteInputSchema = z.strictObject({
  action: z.literal('message'),
  to: z
    .string()
    .trim()
    .min(1)
    .refine((value) => characterCount(value) <= nameLimit, `Use at most ${nameLimit} characters.`),
  text: z
    .string()
    .refine((value) => value.trim().length > 0, 'Write the note.')
    .refine(
      (value) => characterCount(value) <= noteTextLimit,
      `Use at most ${noteTextLimit} characters.`,
    ),
});

export type NoteInput = z.infer<typeof noteInputSchema>;

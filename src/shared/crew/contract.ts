import { z } from 'zod';
import { speechVoices } from '../speech.ts';
import type { ModelSelection } from '../models.ts';
import { toolGroupIds, type CrewScope } from './scope.ts';
import { templateIds, type TemplateId } from './templates.ts';

export const accents = [
  'rose',
  'amber',
  'lime',
  'teal',
  'sky',
  'indigo',
  'violet',
  'slate',
] as const;
export type Accent = (typeof accents)[number];

export const nameLimit = 40;
export const roleLimit = 120;
export const personaLimit = 4000;
export const listLimit = 100;

const identifier = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const identifiers = z
  .array(identifier)
  .max(listLimit)
  .transform((values) => [...new Set(values)]);
const groups = z
  .array(z.enum(toolGroupIds))
  .max(toolGroupIds.length)
  .transform((values) => [...new Set(values)]);
const all = z.literal('all');

const scopeShape = {
  apps: z.union([all, identifiers]),
  tools: z.union([all, groups]),
  skills: z.union([all, identifiers]),
  mcp: z.union([all, identifiers]),
};

export const scopeSchema = z.strictObject(scopeShape);
export const partialScopeSchema = z.strictObject(scopeShape).partial();

export function characterCount(value: string) {
  return Array.from(value).length;
}

const within = (limit: number) => (value: string) => characterCount(value) <= limit;

export const modelSchema = z.strictObject({
  connectionId: z.uuid(),
  modelId: z.string().min(1).max(200),
  effort: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
});

const fields = {
  name: z.string().trim().min(1).refine(within(nameLimit), `Use at most ${nameLimit} characters.`),
  role: z.string().trim().refine(within(roleLimit), `Use at most ${roleLimit} characters.`),
  persona: z.string().refine(within(personaLimit), `Use at most ${personaLimit} characters.`),
  accent: z.enum(accents),
  voice: z
    .string()
    .refine(
      (value) => speechVoices.some((voice) => voice.id === value),
      'Choose one of the listed voices.',
    )
    .nullable(),
  model: modelSchema.nullable(),
  scope: scopeSchema,
};

export const createAgentSchema = z.strictObject({
  template: z.enum(templateIds).optional(),
  primary: z.boolean().optional(),
  name: fields.name.optional(),
  role: fields.role.optional(),
  persona: fields.persona.optional(),
  accent: fields.accent.optional(),
  voice: fields.voice.optional(),
  model: fields.model.optional(),
  scope: partialScopeSchema.optional(),
});

export const updateAgentSchema = z.strictObject({
  name: fields.name.optional(),
  role: fields.role.optional(),
  persona: fields.persona.optional(),
  accent: fields.accent.optional(),
  voice: fields.voice.optional(),
  model: fields.model.optional(),
  scope: fields.scope.optional(),
});

export type CreateAgentInput = z.infer<typeof createAgentSchema>;
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;

export interface CrewAgent {
  id: string;
  name: string;
  role: string;
  persona: string;
  accent: Accent;
  voice: string | null;
  model: ModelSelection | null;
  isPrimary: boolean;
  scope: CrewScope;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export const attentionStates = ['needs_you', 'working', 'unread', 'idle'] as const;
export type AttentionState = (typeof attentionStates)[number];

export interface CrewStatus {
  attention: AttentionState;
  unread: number;
  spentUsd: number;
  planUsd: number;
}

export interface CrewScheduleItem {
  id: string;
  title: string;
  enabled: boolean;
  blocked?: 'archived' | 'missing' | 'lookup_failed' | 'watch_out_of_scope';
}

export interface CrewScheduleChoice {
  id: string;
  title: string;
  enabled: boolean;
  agentId: string | null;
}

export interface CrewQuiescedSchedule {
  id: string;
  title: string;
  at: string;
}

export interface CrewArchiveBlocker {
  kind: 'schedule' | 'group';
  id: string;
  title: string;
  fix: string;
  href: string;
}

export interface CrewArchiveRefusal {
  error: string;
  blockers: CrewArchiveBlocker[];
}

export const groupMemberLimits = { min: 2, max: 6 } as const;

const groupMembers = z
  .array(z.uuid())
  .min(
    groupMemberLimits.min,
    `A group has ${groupMemberLimits.min} to ${groupMemberLimits.max} members.`,
  )
  .max(
    groupMemberLimits.max,
    `A group has ${groupMemberLimits.min} to ${groupMemberLimits.max} members.`,
  )
  .refine((members) => new Set(members.map((id) => id.toLowerCase())).size === members.length, {
    message: 'Name each member once.',
  })
  .transform((members) => members.map((id) => id.toLowerCase()));

export const groupLeadError = 'The lead must be one of the members.';

export const createGroupSchema = z
  .strictObject({
    name: fields.name,
    members: groupMembers,
    lead: z
      .uuid()
      .transform((id) => id.toLowerCase())
      .optional(),
  })
  .refine((group) => group.lead === undefined || group.members.includes(group.lead), {
    message: groupLeadError,
    path: ['lead'],
  });

export const updateGroupSchema = z
  .strictObject({
    name: fields.name.optional(),
    members: groupMembers.optional(),
    lead: z
      .uuid()
      .transform((id) => id.toLowerCase())
      .optional(),
    revision: z.number().int().nonnegative(),
  })
  .refine(
    (group) => group.name !== undefined || group.members !== undefined || group.lead !== undefined,
    { message: 'Send a name, members or a lead.' },
  )
  .refine(
    (group) =>
      group.lead === undefined || group.members === undefined || group.members.includes(group.lead),
    { message: groupLeadError, path: ['lead'] },
  );

export const archiveGroupSchema = z.strictObject({});

export interface CrewGroup {
  id: string;
  name: string;
  members: string[];
  leadAgentId: string;
  sessionId: string;
  revision: number;
  createdAt: string;
}

export interface CrewResponse {
  primary: CrewAgent | null;
  agents: CrewAgent[];
  archived: CrewAgent[];
  groups: CrewGroup[];
  groupStatus: Record<string, { unread: number }>;
  primaryStatus: CrewStatus;
  status: Record<string, CrewStatus>;
  untied: { spentUsd: number; planUsd: number };
  schedules: Record<string, { assigned: CrewScheduleItem[]; available: CrewScheduleChoice[] }>;
  orphanedSchedules: CrewScheduleItem[];
  quiesced: CrewQuiescedSchedule[];
}

export const assignScheduleSchema = z.strictObject({ agentId: z.uuid().nullable() });

export const seenSchema = z.strictObject({
  targetId: z.string().min(1).max(80),
  conversationId: z.string().min(1).max(80),
  messageId: z.string().min(1).max(80),
});
export const primarySeenError =
  "The primary agent's unread messages are the main chat's: open the main chat.";

export interface CrewTemplatesResponse {
  templates: Array<{
    id: TemplateId;
    name: string;
    role: string;
    persona: string;
    accent: Accent;
    scope: CrewScope;
  }>;
}

export interface CrewOptionsResponse {
  apps: Array<{ slug: string; name: string }>;
  mcp: Array<{ connectionId: string; name: string }>;
  skills: Array<{ name: string; description: string }>;
}

export const primaryScopeError = 'The primary agent keeps every capability in M1.';
export const primaryArchiveError = 'The primary agent cannot be archived.';

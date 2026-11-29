import { z } from 'zod';
import { isSpeechVoiceId } from '../speech.ts';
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

export const scopeSchema = z.strictObject({
  apps: z.union([all, identifiers]).default('all'),
  tools: z.union([all, groups]).default('all'),
  skills: z.union([all, identifiers]).default('all'),
  mcp: z.union([all, identifiers]).default('all'),
});

export const modelSchema = z.strictObject({
  connectionId: z.uuid(),
  modelId: z.string().min(1).max(200),
  effort: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
});

const fields = {
  name: z.string().trim().min(1).max(nameLimit),
  role: z.string().trim().max(roleLimit),
  persona: z.string().max(personaLimit),
  accent: z.enum(accents),
  voice: z.string().refine(isSpeechVoiceId, 'Choose one of the listed voices.').nullable(),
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
  scope: fields.scope.optional(),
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

export interface CrewResponse {
  primary: CrewAgent | null;
  agents: CrewAgent[];
  archived: CrewAgent[];
}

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

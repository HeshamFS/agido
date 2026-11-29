import type { Accent } from './contract.ts';
import type { CrewScope, ToolGroup } from './scope.ts';

export const templateIds = [
  'orchestrator',
  'inbox',
  'job_hunter',
  'funding_scout',
  'researcher',
  'writer',
] as const;
export type TemplateId = (typeof templateIds)[number];

export interface CrewTemplate {
  id: TemplateId;
  name: string;
  role: string;
  persona: string;
  accent: Accent;
  scope: CrewScope;
}

const narrow = (tools: ToolGroup[], apps: string[] = []): CrewScope => ({
  apps,
  tools,
  skills: 'all',
  mcp: [],
});

export const templates: CrewTemplate[] = [
  {
    id: 'orchestrator',
    name: 'Orchestrator',
    role: 'Plans work and hands it to the crew',
    persona: 'Calm and brief; says who is doing what',
    accent: 'slate',
    scope: { apps: 'all', tools: 'all', skills: 'all', mcp: 'all' },
  },
  {
    id: 'inbox',
    name: 'Inbox',
    role: 'Sorts mail and drafts replies',
    persona: 'Short, polite, never sends without your words',
    accent: 'sky',
    scope: narrow(['apps', 'memory']),
  },
  {
    id: 'job_hunter',
    name: 'Job Hunter',
    role: 'Finds and screens job posts',
    persona: 'Thorough; lists sources and deadlines',
    accent: 'amber',
    scope: narrow(['web', 'browser', 'workspace', 'memory']),
  },
  {
    id: 'funding_scout',
    name: 'Funding Scout',
    role: 'Finds grants and calls, checks eligibility and deadlines',
    persona: 'Careful about eligibility; marks unknowns',
    accent: 'lime',
    scope: narrow(['web', 'browser', 'workspace', 'memory']),
  },
  {
    id: 'researcher',
    name: 'Researcher',
    role: 'Reads sources and writes cited summaries',
    persona: 'Precise; every claim has a source',
    accent: 'indigo',
    scope: narrow(['web', 'workspace', 'memory', 'helpers']),
  },
  {
    id: 'writer',
    name: 'Writer',
    role: 'Drafts and edits letters and documents',
    persona: 'Clear and plain; asks for missing facts',
    accent: 'rose',
    scope: narrow(['workspace', 'memory']),
  },
];

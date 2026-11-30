export const toolGroups = [
  {
    id: 'web',
    label: 'Web',
    explanation: 'Search the web and read public pages',
    primaryOnly: false,
  },
  { id: 'browser', label: 'Browser', explanation: 'Use its own browser tab', primaryOnly: false },
  {
    id: 'sign_in',
    label: 'Sign-in',
    explanation: 'Sign in to sites with saved logins',
    primaryOnly: false,
  },
  {
    id: 'payments',
    label: 'Payments',
    explanation: 'Pay with a saved card (always asks)',
    primaryOnly: false,
  },
  {
    id: 'apps',
    label: 'Apps',
    explanation: 'Use the connected apps in its scope',
    primaryOnly: false,
  },
  {
    id: 'workspace',
    label: 'Workspace',
    explanation: 'Run code and make files in the shared workspace',
    primaryOnly: false,
  },
  {
    id: 'memory',
    label: 'Memory',
    explanation: 'Read memory and past messages, save what you say',
    primaryOnly: false,
  },
  {
    id: 'settings',
    label: 'Schedules and settings',
    explanation:
      'Make and change schedules, limits, models, settings, notification preferences and memory controls',
    primaryOnly: true,
  },
  {
    id: 'helpers',
    label: 'Helpers',
    explanation: 'Start short helpers for parallel research',
    primaryOnly: false,
  },
  {
    id: 'computer',
    label: 'Computer and local files',
    explanation: 'Use your own computer and files (desktop app only)',
    primaryOnly: true,
  },
] as const;

export type ToolGroup = (typeof toolGroups)[number]['id'];

export const toolGroupIds = toolGroups.map((group) => group.id) as [ToolGroup, ...ToolGroup[]];
export const primaryOnlyGroups: readonly ToolGroup[] = toolGroups
  .filter((group) => group.primaryOnly)
  .map((group) => group.id);

export interface CrewScope {
  apps: 'all' | string[];
  tools: 'all' | ToolGroup[];
  skills: 'all' | string[];
  mcp: 'all' | string[];
}

export const allScope: CrewScope = { apps: 'all', tools: 'all', skills: 'all', mcp: 'all' };

export function isAllScope(scope: CrewScope) {
  return (
    scope.apps === 'all' && scope.tools === 'all' && scope.skills === 'all' && scope.mcp === 'all'
  );
}

export function summarizeScope(scope: CrewScope, appNames = new Map<string, string>()) {
  if (isAllScope(scope)) return 'all';
  const parts = [
    scope.apps === 'all'
      ? 'all apps'
      : scope.apps.map((slug) => appNames.get(slug) ?? slug).join(', '),
    scope.tools === 'all'
      ? 'all tools'
      : scope.tools
          .map((id) => toolGroups.find((group) => group.id === id)?.label.toLowerCase() ?? id)
          .join(', '),
    scope.skills === 'all'
      ? 'all skills'
      : scope.skills.length
        ? `${scope.skills.length} ${scope.skills.length === 1 ? 'skill' : 'skills'}`
        : '',
    scope.mcp === 'all'
      ? 'all MCP servers'
      : scope.mcp.length
        ? `${scope.mcp.length} MCP ${scope.mcp.length === 1 ? 'server' : 'servers'}`
        : '',
  ].filter(Boolean);
  return parts.length ? parts.join('; ') : 'nothing';
}

export function groupNeed(group: ToolGroup) {
  if (group === 'browser') return 'the browser';
  return `the ${toolGroups.find((entry) => entry.id === group)!.label} group`;
}

export function listed(choice: unknown, id: string | undefined) {
  return choice === 'all' || (Array.isArray(choice) && id !== undefined && choice.includes(id));
}

export function groupAllowed(scope: CrewScope, group: ToolGroup) {
  return !primaryOnlyGroups.includes(group) && listed(scope.tools, group);
}

function dimension<T extends string>(value: unknown, valid: (item: string) => item is T) {
  if (value === 'all') return 'all' as const;
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && valid(item))
    ? [...value]
    : [];
}

const anyText = (item: string): item is string => item.length > 0;
const knownGroup = (item: string): item is ToolGroup => toolGroupIds.includes(item as ToolGroup);

export function readScope(value: unknown): CrewScope {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    apps: dimension(raw.apps, anyText),
    tools: dimension(raw.tools, knownGroup),
    skills: dimension(raw.skills, anyText),
    mcp: dimension(raw.mcp, anyText),
  };
}

export const unmappedNeed = 'a tool or action that has no scope group yet';

export function outOfScope(need: string, agent: string) {
  return `This needs ${need}, which is outside ${agent}'s scope. Nothing was opened or sent.`;
}

export function noLongerInScope(need: string, agent: string) {
  return `${need.charAt(0).toUpperCase()}${need.slice(1)} is no longer in ${agent}'s scope. Nothing was sent.`;
}

export function primaryOnly(group: ToolGroup, agent: string, action: string) {
  const label = group === 'computer' ? 'The computer and local files' : 'Schedules and settings';
  return `${label} are for the primary agent only in this version, so ${agent} cannot run ${action}. Nothing was run or changed.`;
}

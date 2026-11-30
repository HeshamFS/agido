import {
  groupAllowed,
  groupNeed,
  isAllScope,
  listed,
  outOfScope,
  primaryOnly,
  primaryOnlyGroups,
  unmappedNeed,
  type CrewScope,
  type ToolGroup,
} from './scope.ts';
import type { CrewPlace } from './visibility.ts';

export interface ScopedAgent {
  name: string;
  primary: boolean;
  place: CrewPlace;
  scope: CrewScope;
  archived?: boolean;
}

export const toolGroupOf = new Map<string, ToolGroup | null>([
  ...['web_search', 'fetch_content', 'get_search_content', 'source_check', 'flights'].map(
    (name) => [name, 'web'] as const,
  ),
  ['browser', 'browser'],
  ['browser_run', 'browser'],
  ['sign_in', 'sign_in'],
  ['pay', 'payments'],
  ['apps', 'apps'],
  ['manage_apps', 'apps'],
  ...['codemode', 'share_file', 'create_audio', 'bash', 'read', 'write', 'edit'].map(
    (name) => [name, 'workspace'] as const,
  ),
  ['memory', 'memory'],
  ['nod', 'settings'],
  ['delegate', 'helpers'],
  ['computer', 'computer'],
  ['files', 'computer'],
  ...['send_message', 'ask_user', 'react_to_message', 'task', 'crew', 'skills', 'tool_search'].map(
    (name) => [name, null] as const,
  ),
]);

const placeTools: Partial<Record<CrewPlace, (name: string) => boolean>> = {
  note: (name) => name === 'crew' || name === 'send_message',
  group: (name) => !['sign_in', 'pay', 'computer', 'files', 'task'].includes(name),
};

export const archivedRefusal = (name: string, action: string) =>
  `${name} is archived, so it cannot run ${action}. Nothing was opened or sent.`;

export const toolName = (name: string) => (name === 'nod_tool_search' ? 'tool_search' : name);

export function toolRefusal(agent: ScopedAgent | undefined, raw: string) {
  const name = toolName(raw);
  const placeRefusal = () =>
    `${name} is not available in this kind of turn, so ${agent!.name} cannot use it. Nothing was opened or sent.`;
  if (agent?.place === 'note' && !placeTools.note!(name)) return placeRefusal();
  if (!agent || agent.primary) return undefined;
  if (agent.archived) return archivedRefusal(agent.name, name);
  if (placeTools[agent.place]?.(name) === false) return placeRefusal();
  if (name === 'nod' && agent.place === 'schedule') return undefined;
  const group = toolGroupOf.get(name);
  if (group === null || name.startsWith('mcp__')) return undefined;
  if (group === undefined)
    return isAllScope(agent.scope) ? undefined : outOfScope(unmappedNeed, agent.name);
  if (primaryOnlyGroups.includes(group)) return primaryOnly(group, agent.name, name);
  return groupAllowed(agent.scope, group) ? undefined : outOfScope(groupNeed(group), agent.name);
}

export function skillAllowed(
  agent: ScopedAgent | undefined,
  name: string,
  core: readonly string[] = [],
) {
  return !agent || agent.primary || core.includes(name) || listed(agent.scope.skills, name);
}

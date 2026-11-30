export interface MentionAgent {
  id: string;
  name: string;
}

const wordCharacter = /[\p{L}\p{N}\p{M}_]/u;

const fold = (value: string) => value.normalize('NFC').toLowerCase().replaceAll('ς', 'σ');

export function mentionedMember<T extends MentionAgent>(
  text: string,
  agents: readonly T[],
  members: ReadonlySet<string>,
): T | undefined {
  const folded = fold(text);
  const names = agents
    .map((agent) => ({ agent, name: fold(agent.name.trim()) }))
    .filter((entry) => entry.name.length > 0)
    .sort((left, right) => right.name.length - left.name.length);
  for (let at = folded.indexOf('@'); at >= 0; at = folded.indexOf('@', at + 1)) {
    const before = folded.slice(0, at).match(/.$/su)?.[0];
    if (before !== undefined && wordCharacter.test(before)) continue;
    const found = names.find(({ name }) => {
      if (!folded.startsWith(name, at + 1)) return false;
      const next = folded.slice(at + 1 + name.length).match(/^./su)?.[0];
      return next === undefined || !wordCharacter.test(next);
    });
    if (found && members.has(found.agent.id)) return found.agent;
  }
  return undefined;
}

export function groupAddressee<T extends MentionAgent>(
  text: string,
  agents: readonly T[],
  members: readonly string[],
  lead: string,
  replied?: string | null,
) {
  const memberSet = new Set(members);
  const mentioned = mentionedMember(text, agents, memberSet);
  if (mentioned) return mentioned.id;
  if (replied && memberSet.has(replied)) return replied;
  return lead;
}

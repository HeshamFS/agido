export interface MentionAgent {
  id: string;
  name: string;
}

const wordCharacter = /[\p{L}\p{N}\p{M}_]/u;

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const canonical = (value: string) => value.toLocaleLowerCase();

export function mentionedMember<T extends MentionAgent>(
  text: string,
  agents: readonly T[],
  members: ReadonlySet<string>,
): T | undefined {
  const normalized = text.normalize('NFC');
  const names = agents
    .map((agent) => ({ agent, name: agent.name.normalize('NFC').trim() }))
    .filter((entry) => entry.name.length > 0)
    .map((entry) => ({ ...entry, pattern: new RegExp(escaped(entry.name), 'iuy') }));
  for (let at = normalized.indexOf('@'); at >= 0; at = normalized.indexOf('@', at + 1)) {
    const before = normalized.slice(0, at).match(/.$/su)?.[0];
    if (before !== undefined && wordCharacter.test(before)) continue;
    const matched = names.flatMap((entry) => {
      entry.pattern.lastIndex = at + 1;
      const found = entry.pattern.exec(normalized);
      if (!found) return [];
      const next = normalized.slice(at + 1 + found[0].length).match(/^./su)?.[0];
      return next === undefined || !wordCharacter.test(next)
        ? [{ ...entry, length: found[0].length }]
        : [];
    });
    if (!matched.length) continue;
    const longest = Math.max(...matched.map((entry) => entry.length));
    const best = matched.filter((entry) => entry.length === longest);
    if (best.length !== 1) continue;
    const chosen = best[0]!;
    const colliding = names.some(
      (entry) =>
        entry.agent.id !== chosen.agent.id && canonical(entry.name) === canonical(chosen.name),
    );
    if (!colliding && members.has(chosen.agent.id)) return chosen.agent;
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

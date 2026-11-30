export interface MentionMember {
  id: string;
  name: string;
}

const wordCharacter = /[\p{L}\p{N}_]/u;

export function mentionedMember<T extends MentionMember>(
  text: string,
  members: readonly T[],
): T | undefined {
  const lower = text.toLowerCase();
  const names = members
    .map((member) => ({ member, name: member.name.trim().toLowerCase() }))
    .filter((entry) => entry.name.length > 0)
    .sort((left, right) => right.name.length - left.name.length);
  for (let at = lower.indexOf('@'); at >= 0; at = lower.indexOf('@', at + 1)) {
    if (at > 0 && wordCharacter.test(lower[at - 1]!)) continue;
    const found = names.find(({ name }) => {
      if (!lower.startsWith(name, at + 1)) return false;
      const next = lower.slice(at + 1 + name.length).match(/^./su)?.[0];
      return next === undefined || !wordCharacter.test(next);
    });
    if (found) return found.member;
  }
  return undefined;
}

export function groupAddressee<T extends MentionMember>(
  text: string,
  members: readonly T[],
  lead: string,
  replied?: string | null,
) {
  const mentioned = mentionedMember(text, members);
  if (mentioned) return mentioned.id;
  if (replied && members.some((member) => member.id === replied)) return replied;
  return lead;
}

export const crewPlaces = ['chat', 'task', 'schedule', 'group', 'note', 'event', 'legacy'] as const;
export type CrewPlace = (typeof crewPlaces)[number];

export interface ConversationBinding {
  conversationId: string;
  originConversationId?: string | null;
}

export function conversationsOf(binding: ConversationBinding | null | undefined, threadId: string) {
  const own = binding?.conversationId ?? threadId;
  const origin = binding?.originConversationId;
  return origin && origin !== own ? [own, origin] : [own];
}

export function visibleIn(
  conversations: readonly string[] | null | undefined,
  conversationId: string | null | undefined,
) {
  return Boolean(conversationId && conversations?.includes(conversationId));
}

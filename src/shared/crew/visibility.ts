export const crewPlaces = ['chat', 'task', 'schedule', 'group', 'note', 'event', 'legacy'] as const;
export type CrewPlace = (typeof crewPlaces)[number];

export interface ConversationBinding {
  conversationId: string;
  originConversationId?: string | null;
}

export function conversationOf(binding: ConversationBinding | null | undefined, threadId: string) {
  return binding?.conversationId ?? threadId;
}

export function visibleIn(
  binding: ConversationBinding | null | undefined,
  threadId: string,
  conversationId: string,
) {
  return (
    conversationOf(binding, threadId) === conversationId ||
    (binding?.originConversationId ?? null) === conversationId
  );
}

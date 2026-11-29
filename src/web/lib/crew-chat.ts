import type { Activity } from '../../shared/contracts';
import { visibleIn } from '../../shared/crew/visibility';

export interface ChatAgent {
  id: string;
  name: string;
}

export function agentPath(path: string, agentId?: string) {
  if (!agentId) return path;
  return `${path}${path.includes('?') ? '&' : '?'}agentId=${encodeURIComponent(agentId)}`;
}

export function eventConversations(conversations: unknown, threadId: string) {
  return Array.isArray(conversations) ? (conversations as string[]) : [threadId];
}

export function activityIn(
  items: Activity[] | undefined,
  conversationId: string,
  threadId: string,
) {
  return (items ?? []).filter((item) =>
    visibleIn(
      eventConversations((item as Activity & { conversations?: unknown }).conversations, threadId),
      conversationId,
    ),
  );
}

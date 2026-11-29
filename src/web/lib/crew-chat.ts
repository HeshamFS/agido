import { createContext, useContext } from 'react';
import type { Activity } from '../../shared/contracts';
import { visibleIn } from '../../shared/crew/visibility';

export interface ChatAgent {
  id: string;
  name: string;
}

export const ChatAgentContext = createContext<ChatAgent | undefined>(undefined);

export function useChatAgentSource() {
  const agent = useContext(ChatAgentContext);
  return agent ? { agentId: agent.id } : {};
}

export function agentPath(path: string, agentId?: string) {
  if (!agentId) return path;
  return `${path}${path.includes('?') ? '&' : '?'}agentId=${encodeURIComponent(agentId)}`;
}

export function eventConversations(conversations: unknown) {
  return Array.isArray(conversations) ? (conversations as string[]) : [];
}

export function conversationStream(threadId: string, agentId?: string, conversationId?: string) {
  return agentId && conversationId ? `${threadId}:${conversationId}` : threadId;
}

export function activityIn(items: Activity[] | undefined, conversationId: string) {
  return (items ?? []).filter((item) =>
    visibleIn(
      eventConversations((item as Activity & { conversations?: unknown }).conversations),
      conversationId,
    ),
  );
}

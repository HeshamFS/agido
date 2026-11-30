import { createContext, useContext } from 'react';
import type { Accent } from '../../shared/crew/contract';
import type { Activity } from '../../shared/contracts';
import { visibleIn } from '../../shared/crew/visibility';

export interface ChatAgent {
  id: string;
  name: string;
  group?: true;
  members?: Record<string, { id: string; name: string; accent: Accent }>;
}

export const ChatAgentContext = createContext<ChatAgent | undefined>(undefined);

export function chatSource(agent?: ChatAgent) {
  if (!agent) return {};
  return agent.group ? { groupId: agent.id } : { agentId: agent.id };
}

export function chatKey(agent?: ChatAgent) {
  if (!agent) return 'main';
  return `${agent.group ? 'group' : 'agent'}:${agent.id}`;
}

export function useChatKey() {
  return chatKey(useContext(ChatAgentContext));
}

export function useChatAgentSource() {
  return chatSource(useContext(ChatAgentContext));
}

export function useInGroup() {
  return Boolean(useContext(ChatAgentContext)?.group);
}

export function agentPath(path: string, agentId?: string, groupId?: string) {
  const [key, id] = groupId ? ['groupId', groupId] : ['agentId', agentId];
  if (!id) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(id)}`;
}

export function chatPath(path: string, agent?: ChatAgent) {
  return agent?.group ? agentPath(path, undefined, agent.id) : agentPath(path, agent?.id);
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

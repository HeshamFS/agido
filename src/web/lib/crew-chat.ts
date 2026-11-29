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

export function activityIn(items: Activity[] | undefined, conversationId: string) {
  return (items ?? []).filter((item) =>
    visibleIn((item as Activity & { conversations?: string[] }).conversations, conversationId),
  );
}

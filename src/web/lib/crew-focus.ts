import { api } from './api';
import { navigate } from './navigation';

export const focusParameter = 'message';

export async function focusMessageInItsChat(messageId: string) {
  const chat = await api<{ agentId: string | null }>(
    `/api/crew/messages/${encodeURIComponent(messageId)}/chat`,
  ).catch(() => ({ agentId: null }));
  if (chat.agentId)
    navigate(`/crew/${chat.agentId}?${focusParameter}=${encodeURIComponent(messageId)}`);
  else window.dispatchEvent(new CustomEvent('nod:focus-message', { detail: { messageId } }));
}

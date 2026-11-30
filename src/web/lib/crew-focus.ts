import { api, ApiError } from './api';
import { navigate } from './navigation';

export const focusParameter = 'message';

export async function focusMessageInItsChat(messageId: string): Promise<string | undefined> {
  let chat: { agentId: string | null };
  try {
    chat = await api<{ agentId: string | null }>(
      `/api/crew/messages/${encodeURIComponent(messageId)}/chat`,
    );
  } catch (caught) {
    if (caught instanceof ApiError && caught.status === 409) return caught.message;
    chat = { agentId: null };
  }
  if (chat.agentId)
    navigate(`/crew/${chat.agentId}?${focusParameter}=${encodeURIComponent(messageId)}`);
  else window.dispatchEvent(new CustomEvent('nod:focus-message', { detail: { messageId } }));
  return undefined;
}

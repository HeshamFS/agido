import { useEffect, useMemo, useRef, useState } from 'react';
import type { CrewAgent, CrewOptionsResponse, CrewResponse } from '../../../shared/crew/contract';
import { CrewAvatar } from '../../components/crew/crew-card';
import { CrewEditor } from '../../components/crew/crew-editor';
import { StatusBadge } from '../../components/crew/crew-status';
import { ChatSkeleton } from '../../components/startup';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
} from '../../components/ui';
import { useAppState } from '../../hooks/use-app-state';
import { usePageData } from '../../hooks/use-page-data';
import { errorMessage, post } from '../../lib/api';
import { navigate } from '../../lib/navigation';
import { ChatAgentContext } from '../../lib/crew-chat';
import { Chat } from '../chat';

export function AgentChat({ id, ownerId }: { id: string; ownerId: string }) {
  const crew = usePageData<CrewResponse>('/api/crew');
  const options = usePageData<CrewOptionsResponse>('/api/crew/options');
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'stop' | 'reset' | null>(null);
  const [failure, setFailure] = useState('');
  const [refreshChat, setRefreshChat] = useState<(() => Promise<void>) | null>(null);
  const data = crew.data;
  const agent = data
    ? ([data.primary, ...data.agents, ...data.archived].find((item) => item?.id === id) ?? null)
    : undefined;
  useEffect(() => {
    if (agent?.isPrimary) navigate('/');
  }, [agent?.isPrimary]);

  async function control(action: 'stop' | 'reset') {
    setBusy(action);
    setFailure('');
    try {
      await post(`/api/crew/agents/${id}/${action}`, {});
      setConfirming(false);
      await refreshChat?.();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  if (agent === undefined)
    return (
      <div className="content-page secondary-page">
        {crew.error ? <Notice>{crew.error}</Notice> : <Loading />}
      </div>
    );
  if (agent === null || agent.isPrimary)
    return (
      <div className="empty-state">
        <h1>This agent isn’t here.</h1>
        <Button variant="outline" onClick={() => navigate('/crew')}>
          Back to Crew
        </Button>
      </div>
    );
  const archived = Boolean(agent.archivedAt);
  return (
    <div className="agent-chat" data-accent={agent.accent}>
      <header className="agent-chat-header">
        <CrewAvatar agent={agent} />
        <div className="agent-chat-title">
          <h1>{agent.name}</h1>
          {agent.role && <p>{agent.role}</p>}
        </div>
        {!archived && <StatusBadge status={data?.status[agent.id]} />}
        <div className="agent-chat-actions">
          {!archived && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => void control('stop')}
              >
                {busy === 'stop' ? 'Stopping…' : 'Stop'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => setConfirming(true)}
              >
                Start fresh
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            Edit
          </Button>
        </div>
      </header>
      {failure && <Notice>{failure}</Notice>}
      {archived && (
        <Notice kind="info">
          {agent.name} is archived, so its chat is read-only. Restore it on the Crew page to chat
          again.
        </Notice>
      )}
      <AgentConversation
        ownerId={ownerId}
        agent={agent}
        readOnly={archived}
        onRefresh={(refresh) => setRefreshChat(() => refresh)}
        onSeen={() => crew.refresh()}
      />
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogTitle>Start fresh with {agent.name}?</DialogTitle>
          <DialogDescription>
            This stops {agent.name}’s work, closes its open tasks and expires its waiting approvals,
            then opens a new, empty chat. Its old messages stay readable.
          </DialogDescription>
          <div className="agent-chat-dialog-actions">
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={busy !== null} onClick={() => void control('reset')}>
              {busy === 'reset' ? 'Starting fresh…' : 'Start fresh'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {editing && (
        <CrewEditor
          target={{ kind: 'edit', agent }}
          options={options.data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void crew.refresh();
          }}
        />
      )}
    </div>
  );
}

function AgentConversation({
  ownerId,
  agent,
  readOnly,
  onRefresh,
  onSeen,
}: {
  ownerId: string;
  agent: CrewAgent;
  readOnly: boolean;
  onRefresh(refresh: () => Promise<void>): void;
  onSeen(): void;
}) {
  const { state, streams, error, connected, refresh, conversationId } = useAppState(
    ownerId,
    agent.id,
  );
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const chatAgent = useMemo(() => ({ id: agent.id, name: agent.name }), [agent.id, agent.name]);
  useEffect(() => onRefresh(refresh), [refresh]);
  const latest = state?.messages.findLast((message) => message.role === 'assistant')?.id;
  const acknowledged = useRef(new Map<string, string>());
  const sending = useRef(false);
  const [acknowledgments, setAcknowledgments] = useState(0);
  useEffect(() => {
    if (readOnly || !state || !conversationId || !latest) return;
    const mark = () => {
      if (document.visibilityState !== 'visible') return;
      if (sending.current || acknowledged.current.get(conversationId) === latest) return;
      sending.current = true;
      void post('/api/crew/seen', { targetId: agent.id, conversationId, messageId: latest })
        .then(() => {
          acknowledged.current.set(conversationId, latest);
          onSeen();
          setAcknowledgments((count) => count + 1);
        })
        .catch(() => {})
        .finally(() => {
          sending.current = false;
        });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [agent.id, conversationId, latest, readOnly, state, acknowledgments]);
  return (
    <div className="chat-route agent-chat-route">
      <div className="agent-chat-tools" ref={setActions} />
      {state ? (
        <ChatAgentContext.Provider value={chatAgent}>
          <Chat
            key={conversationId}
            ownerId={ownerId}
            agent={chatAgent}
            conversationId={conversationId || undefined}
            state={state}
            streams={streams}
            connected={connected}
            refresh={refresh}
            toolbarActions={actions}
            readOnly={readOnly}
          />
        </ChatAgentContext.Provider>
      ) : error ? (
        <div className="initial-loading">
          <Notice>{error}</Notice>
          <Button variant="outline" onClick={() => void refresh()}>
            Try again
          </Button>
        </div>
      ) : (
        <ChatSkeleton />
      )}
    </div>
  );
}

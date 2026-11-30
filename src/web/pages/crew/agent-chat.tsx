import { useEffect, useMemo, useRef, useState } from 'react';
import type { CrewOptionsResponse, CrewResponse } from '../../../shared/crew/contract';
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
import { ChatAgentContext, type ChatAgent } from '../../lib/crew-chat';
import { focusParameter } from '../../lib/crew-focus';
import { Chat } from '../chat';

const groupPrefix = 'groups/';

export function AgentChat({ id, ownerId }: { id: string; ownerId: string }) {
  return id.startsWith(groupPrefix) ? (
    <GroupChat id={id.slice(groupPrefix.length)} ownerId={ownerId} />
  ) : (
    <SingleAgentChat id={id} ownerId={ownerId} />
  );
}

function GroupChat({ id, ownerId }: { id: string; ownerId: string }) {
  const crew = usePageData<CrewResponse>('/api/crew');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [refreshChat, setRefreshChat] = useState<(() => Promise<void>) | null>(null);
  const data = crew.data;
  const agents = useMemo(() => (data ? [...data.agents, ...data.archived] : []), [data]);
  const group = data ? (data.groups.find((item) => item.id === id) ?? null) : undefined;
  const memberMap = useMemo(
    () =>
      Object.fromEntries(
        agents
          .filter((agent) => group?.members.includes(agent.id))
          .map((agent) => [agent.id, { id: agent.id, name: agent.name, accent: agent.accent }]),
      ),
    [agents, group],
  );

  async function stop() {
    setBusy(true);
    setFailure('');
    try {
      await post(`/api/crew/groups/${id}/stop`, {});
      await refreshChat?.();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (group === undefined)
    return (
      <div className="content-page secondary-page">
        {crew.error ? <Notice>{crew.error}</Notice> : <Loading />}
      </div>
    );
  if (group === null)
    return (
      <div className="empty-state">
        <h1>This group isn’t here.</h1>
        <Button variant="outline" onClick={() => navigate('/crew')}>
          Back to Crew
        </Button>
      </div>
    );
  const members = group.members.flatMap(
    (member) => agents.find((agent) => agent.id === member) ?? [],
  );
  const lead = members.find((member) => member.id === group.leadAgentId);
  return (
    <div className="agent-chat group-chat" data-accent="slate">
      <header className="agent-chat-header">
        <span className="crew-avatar crew-group-mark" aria-hidden="true">
          #
        </span>
        <div className="agent-chat-title">
          <h1>{group.name}</h1>
          {lead && <p>Lead: {lead.name}. Mention an agent with @Name to ask it.</p>}
        </div>
        <div className="agent-chat-actions">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void stop()}>
            {busy ? 'Stopping…' : 'Stop'}
          </Button>
        </div>
        <ul className="group-members" aria-label="Members">
          {members.map((member) => (
            <li key={member.id} className="group-member" data-accent={member.accent}>
              <CrewAvatar agent={member} />
              <span>{member.name}</span>
            </li>
          ))}
        </ul>
      </header>
      {failure && <Notice>{failure}</Notice>}
      <AgentConversation
        ownerId={ownerId}
        agent={{ id: group.id, name: group.name, group: true, members: memberMap }}
        readOnly={false}
        onRefresh={(refresh) => setRefreshChat(() => refresh)}
        onSeen={() => crew.refresh()}
      />
    </div>
  );
}

function SingleAgentChat({ id, ownerId }: { id: string; ownerId: string }) {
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
          schedules={data?.schedules[agent.id]}
          names={
            new Map(
              [...(data?.agents ?? []), ...(data?.archived ?? [])].map((item) => [
                item.id,
                item.name,
              ]),
            )
          }
          onSchedulesChanged={() => crew.refresh()}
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
  agent: ChatAgent;
  readOnly: boolean;
  onRefresh(refresh: () => Promise<void>): void;
  onSeen(): void;
}) {
  const { state, streams, streamTurns, error, connected, refresh, conversationId } = useAppState(
    ownerId,
    agent.group ? undefined : agent.id,
    agent.group ? agent.id : undefined,
  );
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [focusMessageId] = useState(
    () => new URLSearchParams(window.location.search).get(focusParameter) ?? undefined,
  );
  const chatAgent = useMemo(
    () => ({
      id: agent.id,
      name: agent.name,
      ...(agent.group ? { group: true as const, members: agent.members } : {}),
    }),
    [agent.id, agent.name, agent.group, agent.members],
  );
  useEffect(() => onRefresh(refresh), [refresh]);
  const latest = (state as { readAnchorId?: string } | null)?.readAnchorId;
  const acknowledged = useRef(new Map<string, string>());
  const flight = useRef({ sending: false, queued: false, failures: 0, mounted: true });
  const current = useRef({ agentId: agent.id, conversationId, latest, readOnly, ready: false });
  current.current = { agentId: agent.id, conversationId, latest, readOnly, ready: Boolean(state) };
  const seen = useRef(onSeen);
  seen.current = onSeen;
  const acknowledge = useRef(() => {});
  acknowledge.current = () => {
    const f = flight.current;
    const now = current.current;
    if (now.readOnly || !now.ready || !now.conversationId || !now.latest) return;
    if (document.visibilityState !== 'visible') return;
    if (acknowledged.current.get(now.conversationId) === now.latest) return;
    if (f.sending) {
      f.queued = true;
      return;
    }
    f.sending = true;
    const { agentId, conversationId: chat, latest: messageId } = now;
    post('/api/crew/seen', { targetId: agentId, conversationId: chat, messageId })
      .then(() => {
        acknowledged.current.set(chat, messageId);
        f.failures = 0;
        seen.current();
        f.queued = true;
      })
      .catch(() => {
        f.failures++;
      })
      .finally(() => {
        f.sending = false;
        const again = f.queued && f.failures < 3 && f.mounted;
        f.queued = false;
        if (again) acknowledge.current();
      });
  };
  useEffect(() => {
    flight.current.mounted = true;
    return () => {
      flight.current.mounted = false;
    };
  }, []);
  useEffect(() => {
    flight.current.failures = 0;
    acknowledge.current();
    const visible = () => acknowledge.current();
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [agent.id, conversationId, latest, readOnly, state]);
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
            streamTurns={streamTurns}
            connected={connected}
            refresh={refresh}
            toolbarActions={actions}
            readOnly={readOnly}
            initialFocusMessageId={focusMessageId}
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

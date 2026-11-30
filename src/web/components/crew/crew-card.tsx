import type { CrewAgent, CrewScheduleItem, CrewStatus } from '../../../shared/crew/contract';
import { summarizeScope } from '../../../shared/crew/scope';
import type { ModelsResponse } from '../../../shared/models';
import type { ReactNode } from 'react';
import { navigate } from '../../lib/navigation';
import { Button } from '../ui';
import { CostLine, StatusBadge } from './crew-status';

export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1
      ? words[0][0] + words[1][0]
      : Array.from(words[0] ?? '?')
          .slice(0, 2)
          .join('');
  return letters.toUpperCase();
}

export function CrewAvatar({ agent }: { agent: Pick<CrewAgent, 'name' | 'accent'> }) {
  return (
    <span className="crew-avatar" data-accent={agent.accent} aria-hidden="true">
      {initials(agent.name)}
    </span>
  );
}

export function AgentChatLink({
  agentId,
  className,
  children,
}: {
  agentId: string;
  className?: string;
  children: ReactNode;
}) {
  const href = `/crew/${agentId}`;
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
          return;
        event.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}

export function modelLabel(agent: CrewAgent, models: ModelsResponse | null | undefined) {
  if (!agent.model) return 'default';
  return (
    models?.connections
      .find((connection) => connection.id === agent.model!.connectionId)
      ?.models.find((model) => model.id === agent.model!.modelId)?.name ?? agent.model.modelId
  );
}

export function CrewCard({
  agent,
  models,
  appNames,
  onEdit,
  onRestore,
  busy,
  status,
  unread,
  schedules = [],
}: {
  agent: CrewAgent;
  status?: CrewStatus;
  schedules?: CrewScheduleItem[];
  unread?: number;
  models: ModelsResponse | null | undefined;
  appNames: Map<string, string>;
  onEdit(): void;
  onRestore?(): void;
  busy?: boolean;
}) {
  return (
    <article
      className="crew-card"
      data-accent={agent.accent}
      data-archived={agent.archivedAt ? 'true' : 'false'}
      aria-label={agent.name}
    >
      <div className="crew-card-head">
        <CrewAvatar agent={agent} />
        <div className="crew-card-title">
          <h2>{agent.name}</h2>
          {agent.role && <p>{agent.role}</p>}
          {agent.isPrimary && <span className="crew-tag">Main chat</span>}
          {agent.archivedAt && <span className="crew-tag">Archived</span>}
        </div>
        {!agent.archivedAt && <StatusBadge status={status} unread={unread} />}
      </div>
      <dl className="crew-facts">
        <dt>Model</dt>
        <dd>{modelLabel(agent, models)}</dd>
        <dt>Scope</dt>
        <dd>
          {agent.isPrimary
            ? 'All, fixed for the primary agent'
            : summarizeScope(agent.scope, appNames)}
        </dd>
        {status && (
          <>
            <dt>Cost</dt>
            <dd className="crew-cost">
              <CostLine prefix="This month" cost={status} />
            </dd>
          </>
        )}
        {schedules.length > 0 && (
          <>
            <dt>Schedules</dt>
            <dd>{schedules.map((schedule) => schedule.title).join(', ')}</dd>
          </>
        )}
      </dl>
      {schedules
        .filter((schedule) => schedule.blocked)
        .map((schedule) => (
          <p key={schedule.id} className="crew-blocked" role="status">
            {schedule.blocked === 'lookup_failed'
              ? `Blocked run: '${schedule.title}' was skipped because ${agent.name} could not be checked. It tries again at its next time.`
              : schedule.blocked === 'watch_out_of_scope'
                ? `Blocked run: '${schedule.title}' watches an app outside ${agent.name}'s scope. Add the app to its scope or move the schedule.`
                : `Blocked run: '${schedule.title}' cannot run while ${agent.name} is archived. Move it to another agent.`}
          </p>
        ))}
      <div className="crew-card-actions">
        {agent.archivedAt ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={onRestore}>
            Restore
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={onEdit}>
          Edit
        </Button>
      </div>
    </article>
  );
}

export function PrimaryPlaceholder({
  onName,
  disabled,
  status,
  unread,
}: {
  onName(): void;
  disabled?: boolean;
  status?: CrewStatus;
  unread?: number;
}) {
  return (
    <article className="crew-card" data-accent="slate" aria-label="Main chat">
      <div className="crew-card-head">
        <span className="crew-avatar" data-accent="slate" aria-hidden="true">
          MC
        </span>
        <div className="crew-card-title">
          <h2>Main chat</h2>
          <p>Your primary agent</p>
        </div>
        <StatusBadge status={status} unread={unread} />
      </div>
      <dl className="crew-facts">
        <dt>Model</dt>
        <dd>default</dd>
        <dt>Scope</dt>
        <dd>All, fixed for the primary agent</dd>
        {status && (
          <>
            <dt>Cost</dt>
            <dd className="crew-cost">
              <CostLine prefix="This month" cost={status} />
            </dd>
          </>
        )}
      </dl>
      <div className="crew-card-actions">
        <Button variant="outline" size="sm" disabled={disabled} onClick={onName}>
          Name your primary agent
        </Button>
      </div>
    </article>
  );
}

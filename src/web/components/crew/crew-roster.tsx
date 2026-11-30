import type { CrewResponse } from '../../../shared/crew/contract';
import { usePageData } from '../../hooks/use-page-data';
import { CrewAvatar } from './crew-card';
import { StatusBadge } from './crew-status';

export function CrewRoster({
  path,
  onNavigate,
  primaryUnread = 0,
}: {
  path: string;
  onNavigate(path: string): void;
  primaryUnread?: number;
}) {
  const { data } = usePageData<CrewResponse>('/api/crew');
  if (!data?.agents.length) return null;
  const entries = [
    ...(data.primary ? [{ agent: data.primary, href: '/' }] : []),
    ...data.agents.map((agent) => ({ agent, href: `/crew/${agent.id}` })),
  ];
  const groups = data.groups;
  return (
    <>
      <div className="crew-roster" role="group" aria-label="Agents">
        <span className="crew-roster-heading" aria-hidden="true">
          Agents
        </span>
        <ul>
          {entries.map(({ agent, href }) => (
            <li key={agent.id}>
              <a
                href={href}
                className={`crew-roster-link${path === href && href !== '/' ? ' is-active' : ''}`}
                data-accent={agent.accent}
                aria-label={agent.isPrimary ? `${agent.name}, main chat` : agent.name}
                aria-current={path === href && href !== '/' ? 'page' : undefined}
                title={agent.role ? `${agent.name}: ${agent.role}` : agent.name}
                onClick={(event) => {
                  if (
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.button !== 0
                  )
                    return;
                  event.preventDefault();
                  onNavigate(href);
                }}
              >
                <CrewAvatar agent={agent} />
                <span className="crew-roster-name">{agent.name}</span>
                <StatusBadge
                  compact
                  status={agent.isPrimary ? data.primaryStatus : data.status[agent.id]}
                  unread={agent.isPrimary ? primaryUnread : undefined}
                />
              </a>
            </li>
          ))}
        </ul>
      </div>
      {groups.length > 0 && (
        <div className="crew-roster" role="group" aria-label="Groups">
          <span className="crew-roster-heading" aria-hidden="true">
            Groups
          </span>
          <ul>
            {groups.map((group) => {
              const href = `/crew/groups/${group.id}`;
              const unread = data.groupStatus?.[group.id]?.unread ?? 0;
              return (
                <li key={group.id}>
                  <a
                    href={href}
                    className={`crew-roster-link${path === href ? ' is-active' : ''}`}
                    data-accent="slate"
                    aria-label={group.name}
                    aria-current={path === href ? 'page' : undefined}
                    title={group.name}
                    onClick={(event) => {
                      if (
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey ||
                        event.button !== 0
                      )
                        return;
                      event.preventDefault();
                      onNavigate(href);
                    }}
                  >
                    <span className="crew-avatar crew-group-mark" aria-hidden="true">
                      #
                    </span>
                    <span className="crew-roster-name">{group.name}</span>
                    <StatusBadge
                      compact
                      status={{ attention: 'idle', unread, spentUsd: 0, planUsd: 0 }}
                    />
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

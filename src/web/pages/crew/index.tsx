import { useEffect, useMemo, useState } from 'react';
import type {
  CrewOptionsResponse,
  CrewResponse,
  CrewTemplatesResponse,
} from '../../../shared/crew/contract';
import type { CrewTemplate } from '../../../shared/crew/templates';
import { CrewAvatar, CrewCard, PrimaryPlaceholder } from '../../components/crew/crew-card';
import { CostLine } from '../../components/crew/crew-status';
import { CrewEditor, type EditorTarget } from '../../components/crew/crew-editor';
import { GroupEditor, GroupsLine, type GroupTarget } from '../../components/crew/crew-groups';
import { PageTitle } from '../../components/page-title';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
} from '../../components/ui';
import { useModels } from '../../hooks/use-models';
import { usePageData } from '../../hooks/use-page-data';
import { api, errorMessage } from '../../lib/api';
import '../../components/crew/crew.css';

export function Crew({ primaryUnread = 0 }: { primaryUnread?: number }) {
  const crew = usePageData<CrewResponse>('/api/crew');
  const templates = usePageData<CrewTemplatesResponse>('/api/crew/templates');
  const options = usePageData<CrewOptionsResponse>('/api/crew/options');
  const models = useModels();
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [groupEditor, setGroupEditor] = useState<GroupTarget | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const appNames = useMemo(
    () => new Map((options.data?.apps ?? []).map((app) => [app.slug, app.name])),
    [options.data],
  );
  const data = crew.data;
  const names = useMemo(
    () =>
      new Map(
        [...(data?.agents ?? []), ...(data?.archived ?? [])].map((agent) => [agent.id, agent.name]),
      ),
    [data],
  );
  useEffect(() => {
    if (!data || editor || groupEditor) return;
    const schedulesOf = /^#schedules-(.+)$/.exec(window.location.hash)?.[1];
    const groupId = /^#group-(.+)$/.exec(window.location.hash)?.[1];
    const agent = [...data.agents, ...data.archived].find((item) => item.id === schedulesOf);
    if (!agent && !groupId) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (agent) setEditor({ kind: 'edit', agent });
    else if (groupId) void openGroup(groupId);
  }, [data]);

  async function openGroup(groupId: string) {
    setFailure('');
    let group = data?.groups.find((item) => item.id === groupId);
    if (!group) {
      try {
        const fresh = await api<CrewResponse>('/api/crew');
        crew.update(() => fresh);
        group = fresh.groups.find((item) => item.id === groupId);
      } catch (cause) {
        setFailure(`The group could not be loaded: ${errorMessage(cause)}`);
        return;
      }
    }
    setEditor(null);
    if (!group) {
      setFailure('This group is no longer available: it was archived or removed.');
      return;
    }
    setGroupEditor({ kind: 'edit', group });
  }
  const orchestrator = templates.data?.templates.find((item) => item.id === 'orchestrator') ?? null;
  const starters = (templates.data?.templates ?? []).filter((item) => item.id !== 'orchestrator');

  function saved() {
    setEditor(null);
    void crew.refresh();
    void options.refresh();
  }

  function choose(template: CrewTemplate | null) {
    setChoosing(false);
    setEditor({ kind: 'create', template, primary: false });
  }

  async function restore(id: string) {
    setBusy(true);
    setFailure('');
    try {
      await api(`/api/crew/agents/${id}/restore`, { method: 'POST' });
      await crew.refresh();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="content-page secondary-page crew-page">
      <header className="page-heading secondary-heading">
        <PageTitle path="/crew" />
        <div className="secondary-heading-actions">
          <Button onClick={() => setChoosing(true)}>New agent</Button>
        </div>
      </header>
      {(crew.error || failure) && <Notice>{failure || crew.error}</Notice>}
      {templates.error && !templates.data && (
        <Notice>The templates could not be loaded: {templates.error}</Notice>
      )}
      {!data && !crew.error && <Loading />}
      {data && (
        <>
          {!data.primary && !data.agents.length && !data.archived.length && (
            <p className="crew-intro">
              Your crew is empty. Your main chat is your primary agent: name it, or create a new
              agent.
            </p>
          )}
          <div className="crew-grid">
            {data.primary ? (
              <CrewCard
                agent={data.primary}
                status={data.primaryStatus}
                unread={primaryUnread}
                models={models.data}
                appNames={appNames}
                onEdit={() => setEditor({ kind: 'edit', agent: data.primary! })}
              />
            ) : (
              <PrimaryPlaceholder
                disabled={!orchestrator}
                status={data.primaryStatus}
                unread={primaryUnread}
                onName={() => setEditor({ kind: 'create', template: orchestrator, primary: true })}
              />
            )}
            {data.agents.map((agent) => (
              <CrewCard
                key={agent.id}
                agent={agent}
                status={data.status[agent.id]}
                models={models.data}
                appNames={appNames}
                schedules={data.schedules[agent.id]?.assigned}
                onEdit={() => setEditor({ kind: 'edit', agent })}
              />
            ))}
          </div>
          <GroupsLine
            groups={data.groups}
            names={names}
            canCreate={data.agents.length >= 2}
            onNew={() => setGroupEditor({ kind: 'create' })}
            onEdit={(group) => setGroupEditor({ kind: 'edit', group })}
          />
          {data.quiesced.length > 0 && (
            <section className="crew-notes" aria-label="Paused by a rollback">
              <h2 className="crew-section-title">Paused by a rollback</h2>
              <p className="crew-fixed">
                These schedules were turned off when Agido was rolled back. Turn each one on again
                on the Schedule page, or move it to another agent.
              </p>
              <ul>
                {data.quiesced.map((schedule) => (
                  <li key={schedule.id}>{schedule.title}</li>
                ))}
              </ul>
            </section>
          )}
          {data.orphanedSchedules.length > 0 && (
            <section className="crew-notes" aria-label="Blocked runs">
              <h2 className="crew-section-title">Blocked runs</h2>
              <p className="crew-fixed">
                These schedules belong to an agent that no longer exists, so they do not run. Add
                each one to an agent in that agent's editor.
              </p>
              <ul>
                {data.orphanedSchedules.map((schedule) => (
                  <li key={schedule.id}>{schedule.title}</li>
                ))}
              </ul>
            </section>
          )}
          <p className="crew-untied">
            <CostLine prefix="Not tied to an agent this month" cost={data.untied} />
          </p>
          {data.archived.length > 0 && (
            <>
              <h2 className="crew-section-title">Archived</h2>
              <div className="crew-grid">
                {data.archived.map((agent) => (
                  <CrewCard
                    key={agent.id}
                    agent={agent}
                    status={data.status[agent.id]}
                    models={models.data}
                    appNames={appNames}
                    busy={busy}
                    schedules={data.schedules[agent.id]?.assigned}
                    onEdit={() => setEditor({ kind: 'edit', agent })}
                    onRestore={() => void restore(agent.id)}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>Start blank or from a template.</DialogDescription>
          <div className="crew-choices">
            <button type="button" className="crew-choice" onClick={() => choose(null)}>
              <CrewAvatar agent={{ name: '+', accent: 'teal' }} />
              <span>
                Blank
                <small>Start from an empty form</small>
              </span>
            </button>
            {!templates.data && !templates.error && <Loading />}
            {starters.map((item) => (
              <button
                key={item.id}
                type="button"
                className="crew-choice"
                onClick={() => choose(item)}
              >
                <CrewAvatar agent={item} />
                <span>
                  {item.name}
                  <small>{item.role}</small>
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      {editor && (
        <CrewEditor
          key={editor.kind === 'edit' ? editor.agent.id : (editor.template?.id ?? 'blank')}
          target={editor}
          options={options.data}
          schedules={editor.kind === 'edit' ? data?.schedules[editor.agent.id] : undefined}
          names={names}
          onClose={() => setEditor(null)}
          onSaved={saved}
          onSchedulesChanged={() => crew.refresh()}
          onOpenGroup={(groupId) => void openGroup(groupId)}
        />
      )}
      {groupEditor && (
        <GroupEditor
          key={groupEditor.kind === 'edit' ? groupEditor.group.id : 'new'}
          target={groupEditor}
          agents={data?.agents ?? []}
          onClose={() => setGroupEditor(null)}
          onSaved={() => {
            setGroupEditor(null);
            void crew.refresh();
          }}
        />
      )}
    </div>
  );
}

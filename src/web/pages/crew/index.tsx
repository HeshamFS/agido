import { useMemo, useState } from 'react';
import type {
  CrewOptionsResponse,
  CrewResponse,
  CrewTemplatesResponse,
} from '../../../shared/crew/contract';
import type { CrewTemplate } from '../../../shared/crew/templates';
import { CrewAvatar, CrewCard, PrimaryPlaceholder } from '../../components/crew/crew-card';
import { CostLine } from '../../components/crew/crew-status';
import { CrewEditor, type EditorTarget } from '../../components/crew/crew-editor';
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
  const [choosing, setChoosing] = useState(false);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const appNames = useMemo(
    () => new Map((options.data?.apps ?? []).map((app) => [app.slug, app.name])),
    [options.data],
  );
  const data = crew.data;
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
                onEdit={() => setEditor({ kind: 'edit', agent })}
              />
            ))}
          </div>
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
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      )}
    </div>
  );
}

import { useState } from 'react';
import {
  accents,
  characterCount,
  nameLimit,
  personaLimit,
  roleLimit,
  type Accent,
  type CrewAgent,
  type CrewArchiveBlocker,
  type CrewArchiveRefusal,
  type CrewOptionsResponse,
  type CrewResponse,
} from '../../../shared/crew/contract';
import { allScope, toolGroups, type CrewScope, type ToolGroup } from '../../../shared/crew/scope';
import type { CrewTemplate } from '../../../shared/crew/templates';
import type { ModelRoute, ModelSelection } from '../../../shared/models';
import { speechVoices } from '../../../shared/speech';
import { useModels } from '../../hooks/use-models';
import { api, apiResponse, errorMessage, responseError } from '../../lib/api';
import { ModelPicker } from '../models';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Notice,
} from '../ui';

export type EditorTarget =
  | { kind: 'create'; template: CrewTemplate | null; primary: boolean }
  | { kind: 'edit'; agent: CrewAgent };

interface ListChoice {
  id: string;
  label: string;
  note?: string;
  disabled?: boolean;
}

function ScopeList({
  title,
  all,
  selected,
  choices,
  stored,
  empty,
  onChange,
}: {
  title: string;
  all: boolean;
  selected: string[];
  choices: ListChoice[];
  stored: string[];
  empty: string;
  onChange(value: 'all' | string[]): void;
}) {
  const known = new Set(choices.map((choice) => choice.id));
  const missing = stored.filter((id) => !known.has(id));
  const rows: ListChoice[] = [
    ...choices,
    ...missing.map((id): ListChoice => ({ id, label: id, note: 'not connected' })),
  ];
  const chosen = new Set(selected);
  return (
    <fieldset>
      <legend>{title}</legend>
      <label>
        <input type="radio" name={`${title}-mode`} checked={all} onChange={() => onChange('all')} />
        <span>All</span>
      </label>
      <label>
        <input
          type="radio"
          name={`${title}-mode`}
          checked={!all}
          onChange={() => onChange([...chosen])}
        />
        <span>Only these</span>
      </label>
      {!all && !rows.length && <p className="crew-fixed">{empty}</p>}
      {rows.map((row) => (
        <label key={row.id} data-disabled={row.disabled ? 'true' : 'false'}>
          <Checkbox
            disabled={all || row.disabled}
            checked={row.disabled ? false : all || chosen.has(row.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...chosen, row.id]
                  : [...chosen].filter((id) => id !== row.id),
              )
            }
          />
          <span>
            {row.label}
            {row.note && <small>{row.note}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function ScopeEditor({
  scope,
  options,
  template,
  onChange,
}: {
  scope: CrewScope;
  options: CrewOptionsResponse | null;
  template: CrewTemplate | null;
  onChange(scope: CrewScope): void;
}) {
  const groups = scope.tools === 'all' ? [] : scope.tools;
  return (
    <div className="crew-scope">
      <ScopeList
        title="Apps"
        all={scope.apps === 'all'}
        selected={scope.apps === 'all' ? [] : scope.apps}
        stored={scope.apps === 'all' ? [] : scope.apps}
        choices={(options?.apps ?? []).map((app) => ({ id: app.slug, label: app.name }))}
        empty={
          template?.id === 'inbox' ? 'No mail app is connected yet.' : 'No apps are connected yet.'
        }
        onChange={(apps) => onChange({ ...scope, apps })}
      />
      <ScopeList
        title="Tools"
        all={scope.tools === 'all'}
        selected={groups}
        stored={[]}
        choices={toolGroups.map((group) => ({
          id: group.id,
          label: group.label,
          note: group.primaryOnly ? 'primary agent only in M1' : group.explanation,
          disabled: group.primaryOnly,
        }))}
        empty=""
        onChange={(tools) =>
          onChange({
            ...scope,
            tools:
              tools === 'all' ? 'all' : (tools.filter((id) => !isPrimaryOnly(id)) as ToolGroup[]),
          })
        }
      />
      <ScopeList
        title="Skills"
        all={scope.skills === 'all'}
        selected={scope.skills === 'all' ? [] : scope.skills}
        stored={scope.skills === 'all' ? [] : scope.skills}
        choices={(options?.skills ?? []).map((skill) => ({
          id: skill.name,
          label: skill.name,
          note: skill.description,
        }))}
        empty="No optional skills are available."
        onChange={(skills) => onChange({ ...scope, skills })}
      />
      <ScopeList
        title="MCP servers"
        all={scope.mcp === 'all'}
        selected={scope.mcp === 'all' ? [] : scope.mcp}
        stored={scope.mcp === 'all' ? [] : scope.mcp}
        choices={(options?.mcp ?? []).map((server) => ({
          id: server.connectionId,
          label: server.name,
        }))}
        empty="No MCP servers are connected."
        onChange={(mcp) => onChange({ ...scope, mcp })}
      />
    </div>
  );
}

type AgentSchedules = CrewResponse['schedules'][string];

function ScheduleSection({
  agentId,
  schedules,
  names,
  archived,
  onChanged,
}: {
  agentId: string;
  archived: boolean;
  schedules: AgentSchedules;
  names: Map<string, string>;
  onChanged(): Promise<unknown>;
}) {
  const [adding, setAdding] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function assign(scheduleId: string, target: string | null) {
    setBusy(true);
    setError('');
    try {
      await api(`/api/crew/schedules/${scheduleId}/agent`, {
        method: 'PUT',
        body: JSON.stringify({ agentId: target }),
      });
      setAdding('');
      await onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id={`schedules-${agentId}`} className="field crew-schedules">
      <span className="field-label">Schedules</span>
      {error && <Notice>{error}</Notice>}
      {schedules.assigned.length ? (
        <ul className="crew-schedule-list">
          {schedules.assigned.map((schedule) => (
            <li key={schedule.id}>
              <span>
                {schedule.title}
                <small>
                  {schedule.blocked === 'lookup_failed'
                    ? 'Its last run was skipped: this agent could not be checked'
                    : schedule.blocked === 'watch_out_of_scope'
                      ? 'Its last run was skipped: it watches an app outside this agent’s scope'
                      : schedule.blocked
                        ? 'Its next run is blocked: this agent is archived'
                        : schedule.enabled
                          ? 'On'
                          : 'Paused'}
                </small>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void assign(schedule.id, null)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="crew-fixed">
          No schedule runs as this agent. Unassigned schedules run in the main chat.
        </p>
      )}
      {!archived && schedules.available.length > 0 && (
        <div className="crew-schedule-add">
          <select
            className="input"
            aria-label="Schedule to add"
            value={adding}
            onChange={(event) => setAdding(event.target.value)}
          >
            <option value="">Choose a schedule</option>
            {schedules.available.map((schedule) => (
              <option key={schedule.id} value={schedule.id}>
                {schedule.title} (
                {schedule.agentId
                  ? `moves from ${names.get(schedule.agentId) ?? 'another agent'}`
                  : 'main chat'}
                )
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            disabled={busy || !adding}
            onClick={() => void assign(adding, agentId)}
          >
            Add
          </Button>
        </div>
      )}
    </section>
  );
}

function isPrimaryOnly(id: string) {
  return toolGroups.some((group) => group.id === id && group.primaryOnly);
}

export function CrewEditor({
  target,
  options,
  schedules,
  names,
  onClose,
  onSaved,
  onSchedulesChanged,
  onOpenGroup,
}: {
  target: EditorTarget;
  options: CrewOptionsResponse | null;
  schedules?: AgentSchedules;
  names: Map<string, string>;
  onClose(): void;
  onSaved(): void;
  onSchedulesChanged(): Promise<unknown>;
  onOpenGroup?(groupId: string): void;
}) {
  const [refusal, setRefusal] = useState<CrewArchiveRefusal | null>(null);
  const editing = target.kind === 'edit' ? target.agent : null;
  const template = target.kind === 'create' ? target.template : null;
  const primary = editing ? editing.isPrimary : target.kind === 'create' && target.primary;
  const [name, setName] = useState(editing?.name ?? template?.name ?? '');
  const [role, setRole] = useState(editing?.role ?? template?.role ?? '');
  const [persona, setPersona] = useState(editing?.persona ?? template?.persona ?? '');
  const [accent, setAccent] = useState<Accent>(editing?.accent ?? template?.accent ?? 'teal');
  const [voice, setVoice] = useState(editing?.voice ?? '');
  const [model, setModel] = useState<ModelSelection | null>(editing?.model ?? null);
  const [scope, setScope] = useState<CrewScope>(
    editing?.scope ?? (primary ? allScope : (template?.scope ?? allScope)),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const models = useModels();
  const modelName = model
    ? (models.data?.connections
        .find((connection) => connection.id === model.connectionId)
        ?.models.find((item) => item.id === model.modelId)?.name ?? model.modelId)
    : 'the default model';

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const current = { name, role, persona, accent, voice: voice || null, model };
    const original = {
      name: editing?.name ?? template?.name ?? '',
      role: editing?.role ?? template?.role ?? '',
      persona: editing?.persona ?? template?.persona ?? '',
      accent: editing?.accent ?? template?.accent ?? 'teal',
      voice: editing?.voice ?? null,
      model: editing?.model ?? null,
    };
    const fields: Record<string, unknown> = {};
    for (const key of Object.keys(current) as Array<keyof typeof current>)
      if (JSON.stringify(current[key]) !== JSON.stringify(original[key]))
        fields[key] = current[key];
    if (!primary) {
      const base = editing?.scope ?? template?.scope ?? allScope;
      const changedKeys = (Object.keys(scope) as Array<keyof CrewScope>).filter(
        (key) => JSON.stringify(scope[key]) !== JSON.stringify(base[key]),
      );
      if (changedKeys.length)
        fields.scope =
          template && !editing
            ? Object.fromEntries(changedKeys.map((key) => [key, scope[key]]))
            : scope;
    }
    return run(() =>
      editing
        ? api(`/api/crew/agents/${editing.id}`, { method: 'PATCH', body: JSON.stringify(fields) })
        : api('/api/crew/agents', {
            method: 'POST',
            body: JSON.stringify({
              ...(template ? { template: template.id } : { name }),
              ...(primary ? { primary: true } : {}),
              ...fields,
            }),
          }),
    );
  }

  async function archive(id: string) {
    setBusy(true);
    setError('');
    setRefusal(null);
    try {
      const response = await apiResponse(`/api/crew/agents/${id}/archive`, { method: 'POST' });
      if (response.status === 409) {
        const body = (await response
          .clone()
          .json()
          .catch(() => null)) as Partial<CrewArchiveRefusal> | null;
        if (Array.isArray(body?.blockers) && body.blockers.length) {
          setRefusal({
            error: body.error ?? '',
            blockers: body.blockers as CrewArchiveBlocker[],
          });
          return;
        }
      }
      if (!response.ok) throw await responseError(response);
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const over =
    characterCount(name) > nameLimit ||
    characterCount(role) > roleLimit ||
    characterCount(persona) > personaLimit;

  const title = editing
    ? `Edit ${editing.name}`
    : primary
      ? 'Name your primary agent'
      : template
        ? `New ${template.name}`
        : 'New agent';

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="crew-panel" data-accent={accent} aria-describedby={undefined}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="crew-fixed">
          {primary
            ? 'The primary agent is your main chat. It keeps every capability.'
            : 'An agent is a named profile with its own persona and scope.'}
        </DialogDescription>
        {error && <Notice>{error}</Notice>}
        <form
          className="crew-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field label="Name">
            <Input value={name} required onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Role">
            <Input value={role} onChange={(event) => setRole(event.target.value)} />
          </Field>
          <Field label="Persona">
            <textarea
              className="input"
              value={persona}
              onChange={(event) => setPersona(event.target.value)}
            />
            <span className="crew-count">
              {characterCount(persona)} / {personaLimit}
            </span>
          </Field>
          <Field label="Colour">
            <div className="crew-swatches" role="radiogroup" aria-label="Colour">
              {accents.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={accent === value}
                  aria-label={value}
                  className="crew-swatch"
                  data-accent={value}
                  onClick={() => setAccent(value)}
                />
              ))}
            </div>
          </Field>
          <Field label="Voice" hint="Used from M6.">
            <select
              className="input"
              value={voice}
              onChange={(event) => setVoice(event.target.value)}
            >
              <option value="">Default</option>
              {voice && !speechVoices.some((item) => item.id === voice) && (
                <option value={voice}>{voice}</option>
              )}
              {speechVoices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.engine}, {item.description})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Model" hint={primary ? 'Default: your main model in Settings' : undefined}>
            <ModelPicker
              manageConnections={false}
              label={modelName}
              target={{
                title: 'Model for this agent',
                value: model,
                defaults: [
                  {
                    value: null,
                    label: 'The default model',
                    model: models.data?.selection ?? null,
                  },
                ],
                save: async (value: ModelRoute | null) => {
                  setModel(value === 'light' ? null : value);
                  return true as const;
                },
              }}
            />
          </Field>
          <div className="field">
            <span className="field-label">Scope</span>
            {primary ? (
              <p className="crew-fixed">All, fixed for the primary agent</p>
            ) : (
              <ScopeEditor
                scope={scope}
                options={options}
                template={template}
                onChange={setScope}
              />
            )}
          </div>
          {editing && !primary && schedules && (
            <ScheduleSection
              agentId={editing.id}
              schedules={schedules}
              names={names}
              archived={Boolean(editing.archivedAt)}
              onChanged={async () => {
                setRefusal(null);
                setError('');
                await onSchedulesChanged();
              }}
            />
          )}
          {refusal && (
            <div className="crew-refusal" role="alert">
              <p>{refusal.error}</p>
              <ul className="crew-blockers" aria-label="Before archiving">
                {refusal.blockers.map((blocker) => (
                  <li key={`${blocker.kind}:${blocker.id}`}>
                    <span>{blocker.fix}</span>
                    <a
                      href={blocker.href}
                      onClick={(event) => {
                        if (blocker.kind === 'group') {
                          if (!onOpenGroup) return;
                          event.preventDefault();
                          onOpenGroup(blocker.id);
                          return;
                        }
                        const section = document.getElementById(blocker.href.split('#')[1] ?? '');
                        if (!section) return;
                        event.preventDefault();
                        section.scrollIntoView({ block: 'start' });
                      }}
                    >
                      {blocker.kind === 'schedule' ? 'Go to Schedules' : 'Open group settings'}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="crew-panel-actions">
            <Button type="submit" disabled={busy || over || !name.trim()}>
              {editing ? 'Save' : 'Create agent'}
            </Button>
            {editing && !primary && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  editing.archivedAt
                    ? run(() => api(`/api/crew/agents/${editing.id}/restore`, { method: 'POST' }))
                    : archive(editing.id)
                }
              >
                {editing.archivedAt ? 'Restore' : 'Archive'}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

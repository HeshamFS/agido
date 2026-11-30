import { useState } from 'react';
import {
  characterCount,
  groupMemberLimits,
  nameLimit,
  type CrewAgent,
  type CrewGroup,
} from '../../../shared/crew/contract';
import { api, errorMessage } from '../../lib/api';
import { draftLead, groupChanges } from '../../lib/crew-groups';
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
import { CrewAvatar } from './crew-card';

export type GroupTarget = { kind: 'create' } | { kind: 'edit'; group: CrewGroup };

export function GroupsLine({
  groups,
  names,
  canCreate,
  onNew,
  onEdit,
}: {
  groups: CrewGroup[];
  names: Map<string, string>;
  canCreate: boolean;
  onNew(): void;
  onEdit(group: CrewGroup): void;
}) {
  return (
    <section className="crew-groups" aria-label="Groups">
      <span className="crew-groups-label">Groups:</span>
      {groups.length ? (
        <ul>
          {groups.map((group) => (
            <li key={group.id}>
              <button type="button" className="crew-group-link" onClick={() => onEdit(group)}>
                <span aria-hidden="true">#</span> {group.name}{' '}
                <small>
                  ({group.members.map((member) => names.get(member) ?? 'unknown agent').join(', ')})
                </small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <span className="crew-fixed">
          {canCreate ? 'none yet' : 'make two agents to start a group'}
        </span>
      )}
      <Button variant="outline" size="sm" disabled={!canCreate} onClick={onNew}>
        New
      </Button>
    </section>
  );
}

export function GroupEditor({
  target,
  agents,
  onClose,
  onSaved,
}: {
  target: GroupTarget;
  agents: CrewAgent[];
  onClose(): void;
  onSaved(): void;
}) {
  const editing = target.kind === 'edit' ? target.group : null;
  const [name, setName] = useState(editing?.name ?? '');
  const [members, setMembers] = useState<string[]>(editing?.members ?? []);
  const [lead, setLead] = useState(editing?.leadAgentId ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const known = new Map(agents.map((agent) => [agent.id, agent]));
  const chosenLead = draftLead(members, lead, editing ?? undefined);
  const sized = members.length >= groupMemberLimits.min && members.length <= groupMemberLimits.max;

  function toggle(id: string, checked: boolean) {
    setMembers((current) =>
      checked
        ? [...current.filter((member) => member !== id), id]
        : current.filter((member) => member !== id),
    );
  }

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
    if (!editing)
      return run(() =>
        api('/api/crew/groups', {
          method: 'POST',
          body: JSON.stringify({ name, members, lead: chosenLead }),
        }),
      );
    const changes = groupChanges(editing, { name, members, lead: chosenLead });
    if (!Object.keys(changes).length) return onClose();
    return run(() =>
      api(`/api/crew/groups/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...changes, revision: editing.revision }),
      }),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="crew-panel" aria-describedby={undefined}>
        <DialogTitle>{editing ? `Group settings: ${editing.name}` : 'New group'}</DialogTitle>
        <DialogDescription className="crew-fixed">
          A group is a chat with you and {groupMemberLimits.min} to {groupMemberLimits.max} of your
          agents. When you mention no one, the lead answers.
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
          <fieldset className="crew-group-members">
            <legend className="field-label">
              Members ({members.length} of {groupMemberLimits.min} to {groupMemberLimits.max})
            </legend>
            {agents.map((agent) => (
              <label key={agent.id}>
                <Checkbox
                  checked={members.includes(agent.id)}
                  disabled={!members.includes(agent.id) && members.length >= groupMemberLimits.max}
                  onChange={(event) => toggle(agent.id, event.target.checked)}
                />
                <CrewAvatar agent={agent} />
                <span>
                  {agent.name}
                  {agent.role && <small>{agent.role}</small>}
                </span>
              </label>
            ))}
          </fieldset>
          <Field
            label="Lead"
            hint={
              members.length && !chosenLead
                ? 'The lead left the group: choose a new lead.'
                : 'Answers when a message mentions no one.'
            }
          >
            <select
              className="input"
              value={chosenLead}
              disabled={!members.length}
              onChange={(event) => setLead(event.target.value)}
            >
              {!members.length && <option value="">Pick members first</option>}
              {members.length > 0 && !chosenLead && <option value="">Choose a new lead</option>}
              {members.map((member) => (
                <option key={member} value={member}>
                  {known.get(member)?.name ?? 'unknown agent'}
                </option>
              ))}
            </select>
          </Field>
          <div className="crew-panel-actions">
            <Button
              type="submit"
              disabled={
                busy || !sized || !chosenLead || !name.trim() || characterCount(name) > nameLimit
              }
            >
              {editing ? 'Save' : 'Create group'}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run(() => api(`/api/crew/groups/${editing.id}/archive`, { method: 'POST' }))
                }
              >
                Archive group
              </Button>
            )}
          </div>
          {editing && (
            <p className="crew-fixed">
              Archive stops the group's work and keeps its chat readable but closed.
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

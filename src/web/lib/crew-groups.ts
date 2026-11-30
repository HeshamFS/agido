import type { CrewGroup } from '../../shared/crew/contract';

export interface GroupDraft {
  name: string;
  members: string[];
  lead: string;
}

export function draftLead(members: string[], lead: string, saved?: CrewGroup) {
  if (members.includes(lead)) return lead;
  return saved ? '' : (members[0] ?? '');
}

export function groupChanges(saved: CrewGroup, draft: GroupDraft) {
  const changes: Partial<GroupDraft> = {};
  if (draft.name !== saved.name) changes.name = draft.name;
  if (JSON.stringify(draft.members) !== JSON.stringify(saved.members))
    changes.members = draft.members;
  if (draft.lead && draft.lead !== saved.leadAgentId) changes.lead = draft.lead;
  return changes;
}

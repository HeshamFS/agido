export interface ChangelogEntry {
  date: string;
  changes: string[];
}

export const changelog: ChangelogEntry[] = [
  {
    date: '2026-12-01',
    changes: [
      'Updated to Nod 0.10.4: fewer unexplained chat failures, checkout amounts rechecked before a card is used, and Dismiss on a question or card that stops only that chat’s work. Toggles, checkboxes and selects in the browser still go through the approval check.',
    ],
  },
  {
    date: '2026-11-30',
    changes: [
      'A task an agent starts while doing work handed to it from the main chat counts as handed-over work too, so it cannot ask for a payment either; ask the agent in its own chat.',
      'Open a group from the sidebar: its members show as chips, each answer appears under its agent’s name and avatar, and Stop stops only that group’s work. Opening a group clears its unread count.',
      'Ask the primary agent in the main chat to hand work to an agent by name: the task runs as that agent with its persona, scope and model, its approvals are answered only in that agent’s chat, and a payment it needs is done in that agent’s own chat.',
      'Delegated work shows in the main chat: a card says who it was handed to and its state with Open chat, the agent’s messages appear under its name and avatar, and an approval it needs says which agent is asking and links to that agent’s chat instead of showing buttons.',
      'Schedules can run as an agent: add a schedule in the agent’s editor and each run uses that agent’s persona, scope and model, with its report and approval cards in the agent’s chat. An agent with a schedule cannot be archived until the schedule is moved.',
      'The Crew page makes groups of 2 to 6 agents with a lead, renames them, changes their members or lead and archives them. An agent that leads a group cannot be archived until you pick a new lead, and archiving any other member takes it out of its groups.',
      'Agents can pass notes to each other: a note shows as “From Writer” in the receiving agent’s chat, carries no permission, can only be answered with a note or a message to you, and an exchange stops after 4 notes.',
      'Groups answer by mention: the first member you mention with @Name answers, otherwise the lead, one message at a time in the order you wrote. Nothing in a group asks for approval, signs in or pays: such work is refused with a pointer to the agent’s own chat, and words to one member never let another act. The group chat page comes next.',
      'An agent without the Memory group no longer gets your saved notes, memory picked for the request or related past messages automatically, in any of its chats, tasks, schedules, notes or groups, and after Memory is removed its next reply starts a fresh session from the chat’s saved messages.',
    ],
  },
  {
    date: '2026-11-29',
    changes: [
      'Scopes are enforced: an agent is offered only the apps, tool groups, skills and MCP servers in its scope, anything outside it is refused before it runs, and an approval or planned check that runs later is checked again against the agent’s current scope.',
      'Agents with full scope have their own chats: open one from the sidebar, talk to it in its persona and model, let it start its own tasks, and stop it or start it fresh without touching your other chats.',
      'Once you create an agent, every piece of work belongs to one agent and conversation: a yes or an approval in one chat approves only that chat’s cards, and words said in another chat can only limit an action.',
      'A new Crew page creates and manages agents from a blank form or a starter template, names your primary agent, and archives and restores agents.',
      'Backup has its own place at the end of Settings, and About opens from the Settings sidebar with the version, licence links and every change.',
      'Settings shows the running version, the licence and these recent changes.',
      'The app, the agent and its built-in docs use the name Agido.',
      'The docs have an Agido section: what Agido adds, and what leaves your install.',
      'The sidebar, the Crew cards and an agent’s chat show which agent needs you, which is working and how many messages you have not read, and each card shows what the agent cost this month.',
    ],
  },
  {
    date: '2026-11-28',
    changes: [
      'Settings shows when the last backup ran and whether its copies succeeded.',
      'NOTICE, CREDITS and MODIFICATIONS list what this fork changes.',
    ],
  },
];

export interface ChangelogEntry {
  date: string;
  changes: string[];
}

export const changelog: ChangelogEntry[] = [
  {
    date: '2026-11-30',
    changes: [
      'Schedules can run as an agent: add a schedule in the agent’s editor and each run uses that agent’s persona, scope and model, with its report and approval cards in the agent’s chat. An agent with a schedule cannot be archived until the schedule is moved.',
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

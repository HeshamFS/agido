export interface ChangelogEntry {
  date: string;
  changes: string[];
}

export const changelog: ChangelogEntry[] = [
  {
    date: '2026-11-29',
    changes: [
      'Settings → General shows the running version, the licence and these recent changes.',
      'The app, the agent and its built-in docs use the name Agido.',
      'The docs have an Agido section: what Agido adds, and what leaves your install.',
    ],
  },
  {
    date: '2026-11-28',
    changes: [
      'Settings → General shows when the last backup ran and whether its copies succeeded.',
      'NOTICE, CREDITS and MODIFICATIONS list what this fork changes.',
    ],
  },
];

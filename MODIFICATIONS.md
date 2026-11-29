# Modifications

This repository is a modified version of [Nod](https://github.com/n8n-io/nod) by n8n GmbH, licensed under the Apache License 2.0. This file is a summary of the upstream files that Hesham Salama changed or removed; each changed file also says so itself. Files that exist only in this fork are not listed.

## Changed

- `NOTICE`: added the modifications section.
- `README.md`: added a note that this repository is an independent fork and that the README was changed.
- `scripts/test-integration.mjs`: on Windows, start the build through `cmd.exe` so the runner works with a pnpm shim (upstream issue n8n-io/nod#1647, PR n8n-io/nod#1648).
- `docs/src/content/docs/deploy/server-operations.md`: documented how a backup script reports its result to Settings.
- `docs/astro.config.mjs`: added the Agido section to the docs sidebar.
- `src/server/composition.ts`: registered the last-backup record and its owner-only routes, the About route and the crew routes (`registerCrew`).
- `src/web/components/account-settings.tsx`: added a Backup section at the end of Settings with the last-backup card, and an About item in the Settings sidebar that opens a dialog.
- `src/web/components/account-menu.tsx`: added the Backup settings tab.
- `src/web/main.tsx`: loads the stylesheets of the About, Backup and Crew components with the other global styles.
- `tests/browser.test.ts`: the Settings analytics case expects the Backup section and the About entry.
- `src/shared/app-pages.json`: registered the Settings > Backup page and the Crew page.
- `src/web/lib/analytics-privacy.ts`: the Backup settings page reports as Settings in analytics, and `/crew` and `/crew/<id>` report as the Crew page.
- `src/server/db.ts`: one call at the end of `initializeDatabase()` creates the crew table.
- `src/web/app.tsx`: one route renders the Crew page.
- `src/web/lib/navigation.ts`: added the Crew entry to the sidebar.
- `src/shared/app-links.ts`: accepted `/crew/<id>` as an app page path.
- `tests/thread.test.ts`: added an owner-isolation case for the last-backup record.

## Removed

- `.github/workflows/`: all GitHub Actions workflows. This fork runs no CI.

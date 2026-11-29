---
title: About Agido
description: What Agido is, how it relates to Nod by n8n, what it adds and where its licences are.
sidebar:
  order: 1
---

Agido is a personal agent you use through one chat. It is an independent fork of [Nod](https://github.com/n8n-io/nod), the open source agent by n8n, used under the Apache License 2.0. Agido is not affiliated with or endorsed by n8n.

## How Agido relates to its upstream

- **Same core.** Agido takes each upstream release of Nod by n8n and adds its own features on top, in separate modules. The other sections of these docs come from upstream and describe what Agido shares with Nod by n8n.
- **Its own name.** The source keeps upstream's text. When Agido is built, the product name in the app, the agent's instructions and these docs is changed to Agido. Text about n8n's team, n8n's services or sharing with n8n keeps its original wording, because it means n8n.
- **Fixes go upstream.** When Agido finds a bug in the shared core, the fix is offered to the upstream project and carried in Agido until upstream releases it.

## What Agido adds

- **Backup status in Settings.** Settings → General shows when the last backup ran, whether the local and off-site copies succeeded, and its size. Your backup script reports each run to the server. See [Back up](/deploy/server-operations/#back-up).
- **A list of what leaves your install.** [What leaves your install](/agido/data-flows/) lists each outside service an install can talk to and where you switch it off.

## Licences and credits

- `LICENSE`: the Apache License 2.0, unchanged from upstream.
- `NOTICE`: upstream's notices, plus a section that names Agido's changes.
- `MODIFICATIONS.md`: every upstream file Agido changed.
- `CREDITS.md`: code and text Agido takes from other projects, with their licences.
- The speech component keeps its own GPL-3.0-or-later terms in `desktop/licenses/speech.md`.

## Related resources

- [Privacy and data](/trust/privacy/)
- [What leaves your install](/agido/data-flows/)

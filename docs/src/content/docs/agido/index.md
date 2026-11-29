---
title: About Agido
description: What Agido is, how it relates to Nod by n8n, what it adds and where its licences are.
editUrl: false
sidebar:
  order: 1
---

Agido is a personal agent you use through one chat. It is an independent fork of [Nod](https://github.com/n8n-io/nod), the open source agent by n8n, used under the Apache License 2.0. Agido is not affiliated with or endorsed by n8n.

## How Agido relates to its upstream

- **Same core.** Agido takes each upstream release of Nod by n8n and adds its own features on top, in separate modules. The other sections of these docs come from upstream and describe what Agido shares with Nod by n8n.
- **Its own name.** The source keeps upstream's text. When Agido is built, the product name in the app, the agent's instructions and the docs it searches is changed to Agido. The name stays Nod in "Nod team" and where it sits next to n8n's name, such as n8n's Nod Traces service, because there it means n8n's project. A few other sentences about n8n's own builds can still read Agido.
- **A server install.** Agido is released as a server bundle. It has no desktop app of its own.
- **Fixes go upstream.** When Agido finds a bug in the shared core, the fix is offered to the upstream project and carried in Agido until upstream releases it.

## What Agido adds

- **Backup status in Settings.** Your backup script reports each run to the server, and **Settings → Backup** shows the last result it reported: when the run finished and whether the local and off-site copies succeeded. See [Back up](/deploy/server-operations/#back-up).
- **About in Settings.** **About** in the Settings sidebar opens a dialog with the running version, links to the licence, notices and credits, and every change.
- **A crew of agents.** The Crew page creates and manages named agents with their own persona and scope. See [Crew](/agido/crew/).
- **A list of what leaves your install.** [What leaves your install](/agido/data-flows/) shows where you control the main outside services and what goes to n8n. [Privacy and data](/trust/privacy/) has more detail.

## Licences and credits

- `LICENSE`: the Apache License 2.0, unchanged from upstream.
- `NOTICE`: upstream's notices, plus a section that names Agido's changes.
- `MODIFICATIONS.md`: every upstream file Agido changed.
- `CREDITS.md`: code and text Agido takes from other projects, with their licences.
- `desktop/licenses/speech.md`: the licences of the local speech parts. The standalone phoneme processor is under GPL-3.0-or-later; the inference runtimes, models and voices keep their own terms, listed in that file.

## Related resources

- [Privacy and data](/trust/privacy/)
- [What leaves your install](/agido/data-flows/)

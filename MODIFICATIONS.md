# Modifications

This repository is a modified version of [Nod](https://github.com/n8n-io/nod) by n8n GmbH, licensed under the Apache License 2.0. This file is a summary of the upstream files that Hesham Salama changed or removed; each changed file also says so itself. Files that exist only in this fork are not listed.

## Changed

- `NOTICE`: added the modifications section.
- `README.md`: added a note that this repository is an independent fork and that the README was changed.
- `scripts/test-integration.mjs`: on Windows, start the build through `cmd.exe` so the runner works with a pnpm shim (upstream issue n8n-io/nod#1647, PR n8n-io/nod#1648).
- `docs/src/content/docs/deploy/server-operations.md`: documented how a backup script reports its result to Settings, and that the crew upgrade is the one documented rollback exception for installations that use the bundled PostgreSQL service, and that an external database rolls back through its own restore procedure.
- `deployment/self-host/bundle.mjs`: every bundle also carries `crew-quiesce.sql`.
- `docs/astro.config.mjs`: added the Agido section to the docs sidebar.
- `src/server/composition.ts`: registered the last-backup record and its owner-only routes, the About route and the crew routes (`registerCrew`); starts the crew record after the database (`initializeCrew`) and tells the trust check which turn is acting (`actingTrust`); builds each turn's agent profile and its tasks for the runtime, uses the agent's model when the task or schedule has none, wraps task-reply routing with the conversation and archived-agent checks, wires agent Stop, Start fresh and Archive, and puts the crew scope guard around the trust check, the turn's tool dispatchers (other agents run only the `manage` actions ordinary chat needs and none of the primary-only `integration` actions), the confirmed-action executor, the confirmation formatter and the wake-check evaluator, and around each turn's app, MCP server and learned-skill lists, its file and audio callbacks, its MCP catalog loading, its skill overlays and payment code entry.
- `src/web/components/account-settings.tsx`: added a Backup section at the end of Settings with the last-backup card, and an About item in the Settings sidebar that opens a dialog.
- `src/web/components/account-menu.tsx`: added the Backup settings tab.
- `src/web/components/message.tsx`: a reaction names the agent chat it was sent from.
- `src/web/main.tsx`: loads the stylesheets of the About, Backup and Crew components with the other global styles.
- `tests/browser.test.ts`: the Settings analytics case expects the Backup section and the About entry; the chat activity fixture names its conversation.
- `tests/channel-delivery.test.ts`, `tests/channels.test.ts`: the hand-made test databases also create the crew tables, which turn claims and pending answer choices read.
- `src/shared/app-pages.json`: registered the Settings > Backup page and the Crew page.
- `src/web/lib/analytics-privacy.ts`: the Backup settings page reports as Settings in analytics, and `/crew` and `/crew/<id>` report as the Crew page.
- `src/server/db.ts`: one call at the end of `initializeDatabase()` creates the crew tables.
- `src/server/thread.ts`: each new turn gets its crew record in the transaction that queues it, and once crew is active a queued turn without one, or bound to an archived agent, is failed inside the claim transaction, so no observer, model or service ever sees it; a message whose conversation and crew record disagree is refused; a message can name its chat, crew record and conversation, and continues a waiting question, question choice or task only of that conversation and, in a group, of the addressed member, whose question another member's newer turn does not close; a turn's history and recent approvals are read from its own conversation, with the restart boundary applied to agent chats too; a running turn takes in only queued messages of its own conversation that have a crew record; `cancelTurns` can stop listed turns only; task-reply routing receives the sender's conversation; the MCP server list is read for the turn that will use it; a reply links workspace files only when the crew check allows the acting agent to share files, and otherwise says why; a plain message whose reply target is outside its conversation is sent without the reply and its quote, while approval answers and choices aimed outside it are refused, and a turn reads only reply targets visible in its conversation; a reaction counts only from the chat it was sent from, on a message that chat shows, and wakes the agent only in its current chat while it is active, checked in the reaction's transaction; on an earlier conversation's message it is saved and wakes nothing, and in an archived agent's chat it is refused.
- `src/server/owner-instructions.ts`: `recentOwnerWords` chooses the owner's words by conversation: words from other conversations can limit an action but never permit it, and get their own small window.
- `src/server/answer-choices.ts`: in a group, another member's newer turn does not close a waiting answer choice.
- `src/server/approvals.ts`: a chat answer or a card click approves only an approval of its own conversation; background approval cards are shared only within one agent and conversation; a new group message leaves other members' open questions open.
- `src/web/app.tsx`: one route renders the Crew page and one the agent chat; the main chat's working dot counts only main-chat activity; the Crew page gets the main chat's unread count.
- `src/web/lib/navigation.ts`: added the Crew entry to the sidebar.
- `src/shared/app-links.ts`: accepted `/crew/<id>` as an app page path.
- `tests/thread.test.ts`: added an owner-isolation case for the last-backup record.
- `tests/schedules.test.ts`: the schedule dispatch suite may run for 180 seconds instead of 30, since its subtests together take about 30 seconds on an idle machine and more under parallel load.
- `src/server/app.ts`: chat reads, the state read and card selections take an optional agent and read only that agent's conversation; the state names its conversation and, in an agent chat, its newest assistant reply; live deltas and activity items name their conversations, and an event whose conversation cannot be read is shown in no chat; payment code requests, an agent chat's task list and card selections are limited to the chat's conversation; reply previews show only targets in the requested conversation; the reaction route takes the chat it was sent from; an agent chat refuses `/clear`.
- `src/server/tasks.ts`: an agent chat counts as a chat; task operations are checked by the acting agent and place; a task an agent starts or receives an update for is bound to that agent; `stop` is returned for the crew controls; the task list can be limited to one conversation; a task start can name an agent, which the crew rules accept only from the primary agent in the main chat and which then runs the task.
- `src/ports/agent.ts`: `RuntimeContext.agent` carries the acting agent's profile, with callbacks that re-read its current scope; a session can be told which provider tools it may register.
- `src/providers/pi/index.ts`: registers only the sandbox, web and codemode tools the session allows.
- `src/server/integrations.ts`: tells the crew guard which app an action belongs to, by the same rule that runs it.
- `src/server/payments.ts`: a payment code is entered only after the crew check of the requesting turn's current scope; a refused request expires without reading the card, and the refusal names the reason; the payment form opens and takes a code only from the chat the requesting work belongs to.
- `src/server/discovered-connections.ts`: the MCP server list and an app tool search can be limited to some connections before their MCP tool catalogs load.
- `src/runtime/prompt.ts`: the agent's profile follows the fixed rules as untrusted data, and the owner context lists the crew.
- `src/runtime/index.ts`: the agent goes into the system prompt; an agent other than the primary is offered, in its own tool list and its helpers', only the tools of its scope and place, never the computer, local files, the `nod` tool or the settings actions of `memory`; the skill guides it sees are its scope's; and a sandbox or web tool outside its scope is refused before it runs.
- `src/runtime/tools.ts`: the skills tool reads a learned skill only when it is in the agent's scope; `task start` takes the name of the agent that should do the work.
- `src/web/pages/chat.tsx`: takes an agent: its reads, sends, card choices and Stop use that agent's chat, and it shows only that conversation's activity, without search, voice notes, restart or the first-run welcome; an archived agent's chat is read-only; its payment forms open with that agent's chat, and a typed security code names its payment request only when it replies to it.
- `src/web/components/composer.tsx`: voice notes can be switched off and the stop button renamed.
- `src/server/agent-reactions.ts`: an agent reacts only to owner messages of its own conversation.
- `src/server/chat-verification.ts`: a security code and the pending payment list are limited to requests whose work belongs to the conversation the code was typed in, so a delegated task's code is used only in its agent's chat, while a reply to its request in the main chat is told to answer there; a code without a reply goes to the one request that chat shows, and is refused when that request belongs to another chat or more than one could be meant; whether a code-like message may stay ordinary is decided under the thread lock by the same rule that refuses it, and a voice note refuses a code when a payment request appeared while it was recorded.
- `src/server/audio-messages.ts`: a voice note is bound to the payment requests its own chat had when it arrived and leaves the choice of request to the chat-code check, so a payment waiting in another chat neither blocks dictation nor lets a spoken code reach the chat, and a code that could mean two payments completes neither; it also hands verification the requests that were open when it arrived.
- `src/web/pages/payment.tsx`: the payment form sends the chat it was opened from when it reads and submits a request.
- `src/web/components/private-entry.tsx`: passes the chat's agent to the payment form.
- `src/web/components/sidebar.tsx`: lists the crew's agents under Chat and hands the main chat's unread count to that list.
- `src/web/hooks/use-app-state.ts`: reads one agent's chat state and drops live text from other conversations.

## Removed

- `.github/workflows/`: all GitHub Actions workflows. This fork runs no CI.

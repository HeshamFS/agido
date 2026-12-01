---
title: Crew
description: What an agent is in Agido, the starter templates, the primary agent, scopes, agent chats, delegation, notes between agents, Stop and Start fresh, schedules that run as an agent, groups, and how to archive and restore agents.
editUrl: false
sidebar:
  order: 3
---

The Crew page lists your agents. An agent is a named profile inside your one Agido install: a name, a role, a persona, a colour, a voice, a model and a scope. Agents are stored on your own server like the rest of your data.

You can create and manage agents, limit each one to what it needs, and chat with every active agent.

## Open the Crew page

Choose **Crew** in the sidebar, or press the shortcut shown next to it. With no agents, the page says your crew is empty and shows the main chat card.

## Create an agent

Choose **New agent**, then **Blank** or one of the starter templates. The editor opens with the template's values, which you can change before you save.

| Template      | Role                                                     | Scope it starts with                                                            |
| ------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Inbox         | Sorts mail and drafts replies                            | The mail apps connected when you create it, and the apps and memory tool groups |
| Job Hunter    | Finds and screens job posts                              | Web, browser, workspace and memory                                              |
| Funding Scout | Finds grants and calls, checks eligibility and deadlines | Web, browser, workspace and memory                                              |
| Researcher    | Reads sources and writes cited summaries                 | Web, workspace, memory and helpers                                              |
| Writer        | Drafts and edits letters and documents                   | Workspace and memory                                                            |

A blank agent starts with every capability except the two that only the primary agent has.

Each agent has these settings:

- **Name**: 1 to 40 characters. Two active agents cannot share a name, ignoring capital letters.
- **Role**: one line, up to 120 characters.
- **Persona**: how the agent talks, up to 4000 characters. A persona is only a style note. It never changes what the agent is allowed to do or when it must ask you.
- **Colour**: one of eight, used for the avatar and the card.
- **Voice**: stored now and used once agent voices arrive.
- **Model**: the default model, or one you choose for this agent.
- **Scope**: the apps, tool groups, skills and MCP servers the agent may use. See [Scopes](#scopes).

## Scopes

A scope can only remove options. It never lets an agent skip an approval: everything an agent does inside its scope still needs your words, a rule, a schedule instruction or your yes, as in the main chat. Each of the four parts is either **All** or a list you tick:

- **Apps**: the connected accounts the agent may use, such as Gmail but not Outlook. Apps share one apps tool, and each action is checked by the app and account it belongs to. When the agent lists or searches apps it sees only the apps in its scope, and a tool search must name one of its accounts.
- **Tool groups**: what kind of work the agent may do (below).
- **Skills**: the built-in guides and the procedures learned from your tasks that the agent may read and update. An agent with skills **All** can add its own notes to the core guides; an agent with a skill list can add notes only to guides on that list. The few core guides every agent needs are always available.
- **MCP servers**: the connected MCP servers whose tools the agent may call. Agido does not even load the tool lists of the other servers for its turns.

| Tool group               | Lets the agent                                                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                      | Search the web and read public pages, and watch a public page for changes                                                                                                     |
| Browser                  | Use its own browser tab                                                                                                                                                       |
| Sign-in                  | Sign in to sites with your saved logins                                                                                                                                       |
| Payments                 | Pay with a saved card, which always asks you first                                                                                                                            |
| Apps                     | Use the connected apps in its scope and connect the apps in its scope                                                                                                         |
| Workspace                | Run code, make files and audio in the shared workspace, share files with you (also as links in a reply), and watch a workspace file                                           |
| Memory                   | Read memory and past messages, and save what you tell it. Without it, the agent neither reads memory with the tool nor gets it automatically                                  |
| Helpers                  | Start short helpers for research in parallel; a helper has its agent's scope                                                                                                  |
| Schedules and settings   | Make and change schedules, limits, models, settings, notification preferences and memory controls; primary only. Any agent can still choose a model for a new task of its own |
| Computer and local files | Use your own computer and files in the desktop app; primary only                                                                                                              |

Every agent can always message you, ask you a question, react to a message, work with its own tasks and send notes to other agents (see [Notes between agents](#notes-between-agents)).

An agent without **Memory** gets nothing from your memory automatically either: its chats, tasks, schedule runs, notes and group turns carry no saved notes, no memory picked for the request and no related past messages. When Agido cannot read which agent a turn belongs to, or that agent no longer exists, the turn gets no memory; when it cannot read the agent's profile, the turn also runs without apps, MCP servers, skills or tool groups. Your primary agent, and agents whose scope has **Memory**, get memory as before. Removing **Memory** applies from the agent's next request to its model, also for a reply or helper that was already about to start, and the agent's next reply continues in a fresh session built from the chat's saved messages, so nothing it read from memory earlier is carried over. In a group, a member without **Memory** likewise starts a fresh session whenever a member with **Memory** has replied there since. Saving a scope waits until a request that was already allowed to use memory has gone out, or until that reply is stopped. A Memory change that lands while a request is already being prepared applies from the next request. If Agido fails to read the agent's scope once during a reply, that reply gets no memory at all, and once memory has gone into an agent's session, also through one of its helpers, nothing from that session, its replies or their helpers is saved as a file in the shared workspace: content too large for the context, app results and error messages included, is shortened instead.

An agent is not offered anything outside its scope, so it usually tells you it cannot do something and suggests an agent that can. If it tries anyway, the action is refused before anything runs, with a message such as "This needs the browser, which is outside Inbox's scope. Nothing was opened or sent." The same happens for an app ("This needs Outlook, ...") or a skill. **Schedules and settings** and **Computer and local files** belong to the primary agent only, and no other agent is offered or allowed them. Schedules and settings also covers memory controls, notification preferences and prepared proactive work. Other agents can use only the Nod actions they need to chat: finding, reading and learning memory, searching history, skills, checking channels and usage, and bug reports; any other Nod action is refused.

Work that runs later is checked again against the agent's scope at that moment. If you remove Gmail from Inbox while a Gmail send waits for your approval, approving it later sends nothing, and the card shows "Gmail is no longer in Inbox's scope. Nothing was sent." A task cannot set a web-page check without **Web** or a workspace-file check without **Workspace**, and a check set earlier stops running once its group leaves the scope. A change to a scope also applies to the agent's next reply, to work that was already waiting in its queue, and to the next step of a reply that is running, including its helpers and a payment code you type later. Saving a narrower scope waits until the agent's actions already under way have finished, and holds back its new ones meanwhile, so no action starts under the old scope after you save. If an action is still running after 15 seconds, the scope is not changed and you see "This agent is in the middle of an action, so its scope was not changed. Try again in a moment." A scope that cannot be read is treated as allowing nothing.

An archived agent's work, and work in places that cannot show an approval card, never creates one: it is refused with "This needs your approval: ask in Writer's own chat."

## The primary agent

Your main chat is the primary agent. Until you name it, the Crew page shows a **Main chat** card with a **Name your primary agent** button. Naming it saves a primary agent that you can rename, redescribe and recolour. It always keeps every capability, so its scope cannot be changed, and it cannot be archived. There is only one primary agent.

The primary agent's name, role and persona shape every main-chat reply, and the model you choose for it is used for main-chat work. With no model chosen it uses your main model from Settings.

## Chat with an agent

Once you have an agent besides the primary, the sidebar lists **Agents** under Chat: the primary first, which opens the main chat, then each active agent. Choose one to open its chat at its own address.

- The agent answers in its persona, with the model you chose for it, and sees only its own chat. Two agent chats can work at the same time, and their replies never stream into another chat.
- The agent can start its own tasks. A task it starts runs as that agent and shows in its chat. In its chat it can list, update, stop and send updates only to its own tasks; it cannot stop all work.
- A reply to a message in this chat reaches only this chat's work. Replying here to another agent's message is an ordinary message to this agent, sent without the reply or its quote, and a chat never shows a reply preview from another chat.
- A reaction counts only in the chat it was sent from, on a message that chat shows. Reacting there wakes only that chat's agent. A reaction on a message from before Start fresh is saved and wakes nothing. An archived agent's chat is read-only, so a reaction there is refused.
- Voice notes stay in the main chat, so an agent chat has no record button.
- Approvals for an agent's actions appear in its chat and are answered there.

The header shows the agent's avatar, name and role, with **Stop**, **Start fresh** and **Edit**:

- **Stop** ends all of this agent's work: its chat reply, every open task, including one that is waiting for a planned check later, and any other turn it has queued. Other agents keep working. The stop button in the message box does the same in an agent chat.
- **Start fresh** does everything Stop does, also expires the agent's waiting approval cards, then opens a new, empty chat. The old messages stay with the agent, but its chat shows only the new conversation.

In the main chat, Stop still stops everything, for every agent. **Restart** and `/clear` are only in the main chat: they act on the whole conversation history, so they also clear what every agent chat remembers.

## Delegation

In the main chat, ask the primary agent to hand work to an agent by name, for example "Ask Job Hunter to find postdoc openings posted this week." The primary agent starts a task for that agent. The task runs as that agent, with its persona, scope and model (a model you chose for the task itself comes first), and your message goes with it as the words that let it act. Its messages show in the agent's chat and also in the main chat. The agent's badge and month cost include the task wherever it runs.

- Only the primary agent can hand work over, and only from the main chat, also when you write to it on WhatsApp or Telegram. A task, a schedule run or another agent's chat cannot hand work to an agent.
- The name must be an active agent's, ignoring capital letters. An unknown or archived name, or the primary agent's own name, starts nothing.
- You can reply in the main chat to the task's messages and answer its questions there, and the primary agent can send the task your updates. Either way the work still runs as that agent, inside its scope.
- An approval card the task needs is answered only in the agent's own chat. A "yes", a card click or a voice note in the main chat, and a "yes" on WhatsApp or Telegram, do not approve it, and a reply to the task's card in the main chat is refused. Open the agent's chat and answer there.
- A task you hand over cannot pay. When it reaches a checkout it stops with "This needs a payment. Ask Job Hunter in its own chat to do it there." Ask the agent in its own chat; payments there work as for any agent with **Payments** in its scope. A security code typed or spoken in a chat, and the payment form, reach only a payment of that chat: a code typed in the main chat while an agent's payment waits is not used, and Agido answers "A payment in another chat is waiting for its security code. Nod did not use this code: answer it in that chat."
- In the main chat, the primary agent's message that handed the work over carries a line such as "Delegated to Job Hunter: postdoc search, running" with **Open chat**, which opens the agent's chat. The agent's messages and result show in the main chat under the agent's name and avatar, as they arrive and after a reload, and are the same messages as in the agent's chat. Another agent's chat shows none of them.
- An approval card the task needs shows in the main chat without buttons, with "Job Hunter needs your approval" and a link to the agent's chat, where the card has its buttons.
- Stop, Start fresh and Archive on the agent close its delegated tasks too. After Start fresh, the next task you hand over shows in the new chat.

## Notes between agents

An agent can send another agent a note, for example Writer asking Job Hunter "Which three posts did you pick?". Every agent can send notes, the primary agent included, and any active agent can receive them. A note to the primary agent shows in the main chat. A note names its receiver by name, ignoring capital letters, holds 1 to 4000 characters, and cannot go to the agent that sends it or to an archived or unknown name.

The note shows in the receiving agent's chat as a card, "From Writer", and the receiving agent answers it in its own short piece of work:

- A note is information, never your words. It cannot approve anything, never counts as something you asked for, and is never saved as the instruction of a schedule.
- While it answers a note, an agent can only send a note back or post a message to you in its chat. It cannot search, open, run, send, submit, sign in, pay, change a setting or start a task, and it never shows you an approval card because of a note. Every other action is refused with "This turn answers a note from another agent, so it can only send a note or a message to the owner. Nothing was run or changed." This holds for the primary agent too: answering a note is limited by what a note may do, not by the agent's scope.
- Its message to you is plain text: no card, file, choice or question, so nothing in its answer waits for your reply.
- A note never counts as what you approve: a "yes" right after a note, or a reply to the note card, is not read as agreeing to anything the note proposed.
- A note and its answer stay in the receiving agent's chat. Other chats' memory recall and history search never find them, and in the receiving chat the agent sees the note marked as coming from its sender.
- So when a note needs real work, the agent tells you instead of acting. Ask it in its own chat, where your words count as usual.
- One exchange holds at most 4 notes. A note sent from a chat, a task or a schedule run starts an exchange, and every note sent while answering a note continues it. The fifth note is refused with "Note limit reached for this exchange." and nothing is sent.
- A note answer runs apart from the agent's chat: a message you send to that agent meanwhile is answered by its usual chat reply, with its usual tools, and a "yes" or a reply to the note card is an ordinary message to that agent: it never reaches the note's answer or approves anything for it.
- While an agent answers a note it shows **Working**, and its answer counts as unread in its chat.
- Stop, Start fresh and Archive on an agent end the notes it is answering or has waiting. `/clear` in the main chat ends the notes waiting for the primary agent. Once an agent is stopped, a reply it was writing sends no further note, and a reply that failed after sending a note is never retried, so the note is never sent twice.

## Which words count

From the moment you create your first agent, every piece of work records which agent, place and conversation it belongs to, and that record never changes. Work that has no record does not run: it stops with "This work has no crew record, so it did not run. Nothing was sent or changed." Work from before your first agent belongs to the main chat.

Each chat is its own conversation. What you write in one conversation lets only that conversation's work act:

- A "yes", a reply to an approval card or a click on its buttons approves only a card from the chat you are in. A "yes" typed in another chat is an ordinary message there. WhatsApp and Telegram answers count as the main chat.
- When an agent checks whether you asked for an action, it reads its own conversation's recent messages. Your recent messages from other chats are shown to it too, but only as limits: "never email my landlord" said in the main chat still stops every agent, while "send it" said in another chat never lets this agent act.
- Lasting limits belong in your rules, which every agent always reads. Only your latest few messages from other chats are shown.

For example, Inbox is preparing a reply in its own chat, and you write in the main chat "Inbox can send the landlord reply now." When Inbox sends, it asks you again in Inbox's chat, because that go-ahead was said elsewhere. To avoid the repeated ask, say it in that agent's own chat.

## Attention and cost

The sidebar, the Crew cards and an agent's chat header show one badge per agent, in this order of importance:

- **Needs you**: the agent has an approval card waiting for your yes, or a question waiting for your answer.
- **Working**: the agent has work running or queued.
- **A number**: the count of the agent's replies you have not read yet. Opening the agent's chat clears the replies you have loaded, and it stays clear while the chat is open. A reply that arrives after you left, or in a chat you started fresh, stays unread. An archived agent's chat is read-only and never changes the count.
- No badge: nothing is happening.

A badge looks at the agent's current chat and at its own tasks, wherever they run. After **Start fresh**, the old chat no longer counts, so a question left there does not keep the agent on **Needs you**. The primary agent shows the same badges for the main chat and its own work, and its unread count is the main chat's, cleared by opening the main chat.

Each card shows **This month** with what the agent's work cost since the start of the month in your time zone, and, when part of its work ran on your ChatGPT plan, "plus about" that amount covered by the plan. Cost stays with the agent that did the work, also after Start fresh. Under the grid, **Not tied to an agent this month** shows the cost of work that no agent owns, such as memory learning. The cards and this line add up to the month total on the Usage page.

## Schedules

A schedule can run as one of your agents. Open the agent's editor and use **Schedules**: **Add** puts any schedule on this agent, including one that runs as another agent, which moves it here; **Remove** sends it back to the main chat. A schedule runs as one agent at a time, and schedules you have not put on an agent run in the main chat as before. You still create, change, pause and delete schedules on the Schedule page.

When a schedule fires, the run belongs to its agent at that moment:

- It uses the agent's persona and scope. Its model is the schedule's own model when it has one, then the agent's, then your default model.
- Its report, its questions and any approval card appear in the agent's chat, and the agent shows **Needs you** while a card or a question waits. Its cost counts for the agent.
- Its actions are checked as in any scheduled work: an action the schedule's instruction covers runs; one the check finds not covered becomes an approval card in the agent's chat; when the check cannot decide, the action is refused and nothing is sent. An action outside the agent's scope is refused before the check, and you are not asked.
- When two agents' runs ask for the same action, each gets its own card in its own chat, and approving one runs only that agent's action.
- Answer a run's card or question in the agent's chat in the web app. A "yes" in another chat, on WhatsApp or on Telegram does not approve it. **Needs your input** on the Schedule page opens the chat of the agent whose run asked, also after the schedule has moved.
- A paused model is checked the same way: a run is skipped as paused only when the model it would use (the schedule's, then the agent's, then the default) is paused. For a schedule on no agent, the agent's model is your primary agent's. A watched schedule checks your accounts for changes only when its agent can take the run and every watched app is in the agent's scope, and the scope is checked again just before the run starts; otherwise the run is skipped and the card shows a **Blocked run** line until a later run passes the check. A fire that is skipped for any reason never replaces an earlier run that is still waiting for you.
- A watched schedule's run records what it saw, and compares it only with what earlier runs recorded while the schedule had the same assignment and the agent the same settings. After you move the schedule, even away and back, or edit the agent, the next run starts a fresh comparison.
- On WhatsApp a question from an agent's run starts with the agent's name, but your answer there lands in the main chat as an ordinary message and does not reach the run. Channel answers to an agent's run come with a later version (M7.02).

Moving a schedule changes only later runs. A run that is under way, and every past run, keep their agent, messages and cost. **Start fresh** keeps the agent's schedules, and their next runs show in the new chat. **Stop** ends a schedule run that is under way and the tasks it started, and the schedule stays on for its next time.

An agent with any schedule cannot be archived, whether the schedule is on, paused or a finished one-time schedule. Archive then shows "Move 'Monday job search' to another agent first." for each schedule, with a link to the agent's **Schedules**. Move or remove them, then archive.

If a run cannot start as its agent, for example because the agent was archived by an older version of Agido, the run is skipped: nothing runs and nothing falls back to the main chat, the schedule stays on for its next time, and the agent's card shows a **Blocked run** line until you move the schedule. If Agido could not check the agent when the run was due, the run is skipped the same way and the card says so until a later run starts or you move the schedule; a later fire that is skipped for another reason, such as a paused model, keeps the notice. A schedule whose agent no longer exists is listed under **Blocked runs** on the Crew page.

If you roll Agido back to a version without the crew, the rollback script turns off every schedule that is on and runs as an agent other than the primary. When you are back on this version, the Crew page lists them under **Paused by a rollback**. A schedule leaves the list for good when you move it, turn it on again on the Schedule page, or delete it.

## Groups

A group is a chat with you and 2 to 6 of your agents, such as "Applications" with Job Hunter and Writer. Groups are listed under the agent cards on the Crew page, for example **Groups: # Applications (Job Hunter, Writer)**. Open a group from **Groups** under the agents in the sidebar; how a group chat answers is described in [Group chat](#group-chat).

- **Make a group**: choose **New** on the groups line, give the group a name, tick its members and pick its lead. A name has 1 to 40 characters, and two active groups cannot share a name, ignoring capital letters. Members are your active agents other than the primary agent, each once.
- **The lead** answers a group message that mentions no one. It is the first member you tick unless you pick another, and it is always a member.
- **Change a group**: choose the group on the groups line to rename it, change its members or pick a new lead. To take the lead out of the group, pick a new lead from the remaining members in the same change. A member you take out stops its work in that group at once; its own chat is not touched. If the group was changed somewhere else since you opened its settings, for example in another tab, nothing is saved and you are asked to reload it first.
- **Archive a group**: **Archive group** in the group's settings stops every reply of the group that is queued, running or waiting, expires its waiting approvals and removes the group from the Crew page. Its chat stays readable but takes no new messages. An archived group cannot be changed or restored.

## Group chat

Open a group from **Groups** in the sidebar, which shows its unread count. The group's header lists its members as chips, and each answer shows under its agent's name and avatar. Type `@` and a name by hand; there is no name picker. **Search chat** searches only this group, and a result opens inside it. The chat has no voice notes, no Start fresh and no `/clear`, and a payment link in a group shows as plain text.

In a group chat you address a member with `@` and its name, such as "@Writer tighten the second paragraph" or "@Job Hunter is the Leiden post still open?". Capital letters do not matter, and a name with a space is written as it is.

- **Who answers**: the first member you mention answers. "@Writer and @Job Hunter, check the second paragraph" goes to Writer; Job Hunter joins only if Writer sends it a note. A message that mentions no member goes to the lead, also when it mentions an agent that is not in the group. A mention always names the agent with the longest matching name, so "@Job Hunter" never reaches a member called Job. When two agents' names match the same mention equally, it is plain text. A member reacts only to your messages addressed to it.
- **Replies and choices**: a reply to a member's message without a mention goes to that member, or to the lead when that agent is no longer in the group. Choosing an option on a member's question card answers that member, and only while it is still in the group. When a member asks you something, your next message to that member answers it; a message to another member leaves the question open.
- **Order**: messages are answered one at a time, in the order you wrote them. The member is fixed when you send the message, and work for one member never takes in a message you wrote to another.
- **No approvals in a group**: anything that would need your approval is refused with "This needs your approval: ask in Writer's own chat.", and no approval card appears. Sign-in and payments are refused the same way, and a member cannot start tasks or use your computer or local files in a group. This keeps every approval in the chat of the agent that asks for it, where a "yes" counts only for that agent.
- **Words to one member**: what you write to one member never lets another member act, even in the same group. "@Writer yes, send it" does not let Job Hunter send anything. A "yes" or a security code typed in a group never answers a card or a payment waiting in an agent's own chat.
- **Notes**: a member can pass work to another agent with a note. A note from a group starts its own exchange of at most 4 notes, carries no permission, and is answered in the receiving agent's own chat.
- **Stop**: **Stop** in the group's header or next to the message box stops every reply of the group that is queued, running or waiting and expires their approvals; the members' work in their own chats keeps running. **Stop** on an agent also stops its replies in groups, and the other members keep working.
- **Dismiss**: **Dismiss** on a member's question or choice card stops only that member's replies in the group and expires only their approvals; the other members keep working. In an agent chat it stops only that chat's work, never the main chat's. An archived agent's or group's chat cannot dismiss.
- **Reactions**: a reaction on a message in a group is saved and starts no reply.
- **Attention**: a group shows the count of replies you have not read, cleared by opening it. A member answering in a group shows **Working**, and the cost counts for that member.
- `/clear` works only in the main chat. In a group it is refused and clears nothing.
- A group's answers show only in the group, also while they stream, and never in the members' own chats.
- When a member asks you a question in a group, it stays open until you answer that member: messages to other members neither close its choice card nor clear its **Needs you**.
- The memory an agent recalls on its own before it answers comes only from the conversation it is working in: its own chat, the group, or for a delegated task also the chat that handed it over. Only the primary agent in the main chat recalls from every conversation. An agent with the Memory group can still search all past messages with history search, as data.

## Archive and restore

**Archive** in an agent's editor is refused while the agent has a schedule (see [Schedules](#schedules)) or leads an active group. The refusal lists each step, for example "Move 'Monday job search' to another agent and choose a new lead for 'Applications' first.", with a link to the schedules or to the group's settings. Leading an archived group never blocks.

Otherwise archive first stops all of the agent's work, as Stop does, including its replies in groups, and takes it out of every group it is in. A group left with fewer than 2 members is archived too, which stops its other members' work in that group. Then the agent leaves the active list and shows under **Archived**. An archived agent's chat stays readable but takes no new messages, and nothing can start work for it. An archived agent's name can be used again. **Restore** brings it back, unless another active agent now has its name.

## Roll back to a version without crew

Don't point an older version at an upgraded database without these steps. An older version doesn't know about agent work, so it could run an agent's task or approval as if it were yours. The steps below make the upgraded data safe for it. Your messages stay in the database, but the main chat starts with a cleared context, as after `/clear`, and stays cleared if you later upgrade to a version with crew again. They apply only to a self-hosted installation that uses the bundled PostgreSQL service, and the commands run from the folder that holds your `compose.yaml`, `.env` and `crew-quiesce.sql`. Every bundle includes `crew-quiesce.sql`. If your installation sets `DATABASE_URL` to an external database, these steps don't apply: restore the pre-upgrade database and the matching Nod data volumes with your own restore procedure, then start the older revision that matches them. The bundled `restore.sh` command works only with the bundled PostgreSQL service.

1. Back up first. Give the backup a new, absolute folder path, as in [Back up](/deploy/server-operations/#back-up):

   ```sh title="Terminal"
   sh backup.sh /absolute/path/to/new-backup-directory
   ```

   Go on only after the command succeeds, and keep the backup folder. If anything goes wrong later, restore it into a fresh installation as described in [Back up and update a server](/deploy/server-operations/).

2. With the new version still installed, stop the server so no new work starts, then run the quiesce script against the database. The script runs in one transaction: it either completes or changes nothing.

   ```sh title="Terminal"
   docker compose --file compose.yaml --env-file .env stop server \
     && docker compose --file compose.yaml --env-file .env exec -T postgres \
       psql -U nod -d nod -v ON_ERROR_STOP=1 -f - < crew-quiesce.sql
   ```

   Keep the server stopped from here until the previous version is installed. Go on only if this command exits without an error.

   If it reports an error, the script may still have committed, for example when the connection broke after the database finished. Keep the server stopped and check which happened:

   ```sh title="Terminal"
   docker compose --file compose.yaml --env-file .env exec -T postgres psql -U nod -d nod -c "SELECT CASE WHEN to_regclass('crew_quiesce_runs') IS NULL THEN NULL ELSE (xpath('/row/at/text()', query_to_xml('SELECT max(at) AS at FROM crew_quiesce_runs', false, true, '')))[1]::text END AS last_quiesce"
   ```

   - If `last_quiesce` shows the time you just ran the script, it committed. Continue with step 3, or, to stay on the current version, restore the backup from step 1 into a fresh installation.
   - If `last_quiesce` is empty or older, nothing was changed. Start the current version again with `docker compose --file compose.yaml --env-file .env start server` and stop here.

   The script touches only work that belongs to an agent chat, a group chat or a note. It cancels each such task that is still open, expires each approval that is still waiting for your answer, closes each choice card that is still open, and cancels each such reply that is queued, running or waiting. It also unlinks every such task, open or finished, from the work that ran it, so the older version can't reopen it. It records each link in the `crew_quiesced_tasks` table, and a version with crew links the tasks again when it starts. It clears the chat context, as `/clear` does, of every thread that has agent, group or note messages, which is the main chat of each owner who used crew. Words you typed in an agent chat then don't count as instructions in the main chat. The cleared context stays after a later upgrade to a version with crew, and the messages stay in the database. It turns off every schedule that is on and runs as an agent other than the primary, and records it in the `crew_quiesced` table, so the Crew page lists it under **Paused by a rollback** after a later upgrade. It records the run in the `crew_quiesce_runs` table. It does not delete anything, and it doesn't stop your main-chat work. It applies to the whole installation, so it affects every owner's agent work.

3. Only after the quiesce script succeeded, install the previous version's bundle, as in [Update a bundle](/deploy/server-operations/#update-a-bundle).

4. Open Nod and check what you see:
   - The main chat starts with a cleared context, as after `/clear`. Earlier messages, from the main chat and from agent chats, are no longer shown there or read as your instructions. They stay in the database.
   - No agent task or approval can run. The cancelled and expired ones stay in the database.
   - A reply or reaction to an agent's message starts new work in the main chat. It doesn't reopen the agent's task.
   - The crew tables stay in the database. If you upgrade to a version with crew again, your agents and their tasks are used again. Each chat, the main chat and agent chats alike, then shows and remembers only the messages from after the rollback.

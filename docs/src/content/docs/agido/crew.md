---
title: Crew
description: What an agent is in Agido, the starter templates, the primary agent and how to archive and restore agents.
editUrl: false
sidebar:
  order: 3
---

The Crew page lists your agents. An agent is a named profile inside your one Agido install: a name, a role, a persona, a colour, a voice, a model and a scope. Agents are stored on your own server like the rest of your data.

At this stage you can create and manage agents. You cannot chat with them yet, and creating one changes nothing about your main chat.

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
- **Scope**: the apps, tool groups, skills and MCP servers the agent may use. A scope can only remove options. **Schedules and settings** and **Computer and local files** belong to the primary agent only. For now the scope is saved and shown; it is not enforced until agents can run.

## The primary agent

Your main chat is the primary agent. Until you name it, the Crew page shows a **Main chat** card with a **Name your primary agent** button. Naming it saves a primary agent that you can rename, redescribe and recolour. It always keeps every capability, so its scope cannot be changed, and it cannot be archived. There is only one primary agent.

## Which words count

From the moment you create your first agent, every piece of work records which agent, place and conversation it belongs to, and that record never changes. Work that has no record does not run: it stops with "This work has no crew record, so it did not run. Nothing was sent or changed." Work from before your first agent belongs to the main chat.

Each chat is its own conversation. What you write in one conversation lets only that conversation's work act:

- A "yes", a reply to an approval card or a click on its buttons approves only a card from the chat you are in. A "yes" typed in another chat is an ordinary message there. WhatsApp and Telegram answers count as the main chat.
- When an agent checks whether you asked for an action, it reads its own conversation's recent messages. Your recent messages from other chats are shown to it too, but only as limits: "never email my landlord" said in the main chat still stops every agent, while "send it" said in another chat never lets this agent act.
- Lasting limits belong in your rules, which every agent always reads. Only your latest few messages from other chats are shown.

For example, Inbox is preparing a reply in its own chat, and you write in the main chat "Inbox can send the landlord reply now." When Inbox sends, it asks you again in Inbox's chat, because that go-ahead was said elsewhere. To avoid the repeated ask, say it in that agent's own chat.

## Archive and restore

**Archive** in an agent's editor removes it from the active list and shows it under **Archived**. An archived agent's name can be used again. **Restore** brings it back, unless another active agent now has its name.

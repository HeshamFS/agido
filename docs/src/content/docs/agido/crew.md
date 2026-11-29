---
title: Crew
description: What an agent is in Agido, the starter templates, the primary agent, agent chats, Stop and Start fresh, and how to archive and restore agents.
editUrl: false
sidebar:
  order: 3
---

The Crew page lists your agents. An agent is a named profile inside your one Agido install: a name, a role, a persona, a colour, a voice, a model and a scope. Agents are stored on your own server like the rest of your data.

You can create and manage agents and chat with every agent whose scope is **All**. An agent with a narrower scope is listed, but its chat opens only after the next update, when scopes are enforced.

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
- **Scope**: the apps, tool groups, skills and MCP servers the agent may use. A scope can only remove options. **Schedules and settings** and **Computer and local files** belong to the primary agent only, and no other agent is offered or allowed them. Schedules and settings also covers memory controls, notification preferences and prepared proactive work. Other agents can use only the Nod actions they need to chat: finding, reading and learning memory, searching history, skills, checking channels and usage, and bug reports; any other Nod action is refused. Other scope limits are saved and shown now and enforced in the next update; until then only agents with scope **All** can chat.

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

## Which words count

From the moment you create your first agent, every piece of work records which agent, place and conversation it belongs to, and that record never changes. Work that has no record does not run: it stops with "This work has no crew record, so it did not run. Nothing was sent or changed." Work from before your first agent belongs to the main chat.

Each chat is its own conversation. What you write in one conversation lets only that conversation's work act:

- A "yes", a reply to an approval card or a click on its buttons approves only a card from the chat you are in. A "yes" typed in another chat is an ordinary message there. WhatsApp and Telegram answers count as the main chat.
- When an agent checks whether you asked for an action, it reads its own conversation's recent messages. Your recent messages from other chats are shown to it too, but only as limits: "never email my landlord" said in the main chat still stops every agent, while "send it" said in another chat never lets this agent act.
- Lasting limits belong in your rules, which every agent always reads. Only your latest few messages from other chats are shown.

For example, Inbox is preparing a reply in its own chat, and you write in the main chat "Inbox can send the landlord reply now." When Inbox sends, it asks you again in Inbox's chat, because that go-ahead was said elsewhere. To avoid the repeated ask, say it in that agent's own chat.

## Archive and restore

**Archive** in an agent's editor first stops all of its work, as Stop does, then removes it from the active list and shows it under **Archived**. An archived agent's chat stays readable but takes no new messages, and nothing can start work for it. An archived agent's name can be used again. **Restore** brings it back, unless another active agent now has its name.

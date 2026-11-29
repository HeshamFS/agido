---
title: What leaves your install
description: Each outside service an Agido install can send data to, what it receives, and where you turn it off or choose another.
sidebar:
  order: 2
---

Agido runs on your own machine, but some work needs outside services. This page lists each one, what it receives and where you control it. Agido adds no outside service of its own: everything below comes with the upstream core. [Privacy and data](/trust/privacy/) has the full detail for each switch.

## While the agent works

| Service                | What it receives                                                                                                         | When                                    | Where you control it                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Your model provider    | Your conversations, the agent's instructions, and what the agent reads for a task: emails, web pages, screenshots, files | Every request                           | Settings → Models. A local OpenAI-compatible server keeps this on your machine, with lower quality on most hardware |
| App connections        | What the agent reads from or sends to a connected app, such as email it searches or sends                                | When a task uses that app               | Apps. Managed connections go through n8n's connection service and Composio; see [Privacy and data](/trust/privacy/) |
| The apps themselves    | The same content, at the app's own service                                                                               | When a task uses that app               | Your account with each app                                                                                          |
| Chat channels          | Your messages with the agent, voice notes and delivery receipts, through the channel's service                           | When you connect Telegram or WhatsApp   | Channels                                                                                                            |
| Websites               | Normal browser requests from your machine's address, and what you ask the agent to type or submit                        | When a task uses the browser            | Each step that submits or changes something passes the [trust check](/trust/approvals/) first                       |
| Link previews and maps | The address being previewed and map tile requests                                                                        | When a card with a preview or map shows | —                                                                                                                   |
| Speech                 | Voice you send for transcription, and text read aloud                                                                    | When you use voice                      | Settings → Voice & audio. Local speech keeps audio on your machine; other providers receive it                      |

## Sharing with n8n

These switches send data to n8n, the company behind the upstream project. Each is in Settings → Privacy & data, and [Privacy and data](/trust/privacy/) explains what each one sends.

| Switch              | What it sends                                                                                                                                                                                          | Default                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Usage data          | Features and screens you use, kinds of tasks, timings, costs, failures, basic device details, and your onboarding and survey answers as typed. Not your messages, the agent's replies or what it reads | On for new owners; a server can turn it off for everyone with [analytics settings](/deploy/analytics/) |
| Conversation traces | Your conversations and app results, with the personal details the agent recognizes removed; they can still identify you                                                                                | Off for new owners                                                                                     |
| Email updates       | Your email address, linked to your usage data                                                                                                                                                          | Only if you consent during onboarding                                                                  |
| Bug reports         | A report you review, then choose to send                                                                                                                                                               | Only when you send one                                                                                 |

## What you add around it

How you run the machine adds its own flows. List them for your install, for example:

- **Remote access.** A tunnel or reverse proxy carries all traffic to your public address. If TLS ends at that service, it can see the traffic. Keeping the install on your home network or a private network avoids this.
- **Off-site backups.** Encrypt the archive on your machine before upload, so the storage service sees only its size and time. Settings → General shows whether the last run succeeded. See [Back up](/deploy/server-operations/#back-up).

## Never leaves

- Your Vault key, owner key and database password, which stay in the server's `.env`. A backup carries them, so encrypt it before it leaves.
- Saved passwords, codes and cards. No tool returns them to the model. See [Vault](/trust/vault/).

## Related resources

- [About Agido](/agido/)
- [Privacy and data](/trust/privacy/)
- [Server configuration](/deploy/configuration/)

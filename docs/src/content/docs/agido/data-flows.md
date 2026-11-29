---
title: What leaves your install
description: Where to control the outside services an Agido install uses, what goes to n8n, and what your own setup adds.
editUrl: false
sidebar:
  order: 2
---

Agido runs on your own machine, but some work needs outside services. Agido adds no outside service of its own: every service it uses comes with the shared upstream core. [Privacy and data](/trust/privacy/) describes the main flows in more detail. This page shows where you control the main ones and what your own setup adds.

## Where you control the main services

- **Model services:** Settings → Models. They receive your conversations and what the agent reads for a task. Agent personas and the list of your agents are part of the instructions sent to the model service. Decision services you add there receive each action they check. See [Models](/connect/models/).
- **Connected apps:** Apps. The agent reads a connected account during tasks, and a schedule can also watch an account for changes. Managed connections go through n8n's connection service and Composio.
- **Chat channels:** Channels, for Telegram and WhatsApp.
- **Speech:** Settings → Voice & audio. Local speech processes audio on your machine without a cloud speech provider; other speech providers receive it. Voice notes sent through Telegram or WhatsApp still pass through that service.
- **Web search:** the search provider receives your queries. See the section on built-in web search in [Privacy and data](/trust/privacy/).
- **Websites:** the agent's browser sends normal requests from your machine's address. Steps such as submitting, signing in and paying pass the [trust check](/trust/approvals/) first, but a website's own scripts can read what is typed into its fields before that.

## What goes to n8n

| Flow                | What it sends                                                                                                                                                                                        | Where you control it                                                                                                                                                                        | Default                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usage data          | Features and screens you use, kinds of tasks, timings, costs, failures, basic device details, your fixed About you choices and survey answers, including text you type in a survey, to n8n in the EU | Settings → Privacy & data → **Share usage data**. A server can turn it off for everyone; see [Analytics](/deploy/analytics/)                                                                | On for new owners                                                                                                                                                                                               |
| Conversation traces | Your conversations and app results, with the personal details the agent recognizes removed; they can still identify you                                                                              | Settings → Privacy & data → **Share conversation traces**. The switch shows only when the server has a trace token (`NOD_TRACES_TOKEN`); see [Server configuration](/deploy/configuration/) | A server has no trace token unless you set one, so the switch is hidden and no traces are sent. With a token, traces are off for new owners and go to n8n's trace service, or to the one `NOD_TRACES_URL` names |
| Email updates       | Your email address, linked to your usage data. By default it goes to n8n's PostHog in the EU and Customer.io in the US                                                                               | The consent box on the last onboarding step. A server can turn signup off; see [Server configuration](/deploy/configuration/)                                                               | Only if you enter your address, tick the box and usage data is on                                                                                                                                               |
| Bug reports         | A report with diagnostic details. In the app you can review it and leave the diagnostic report out before sending                                                                                    | **Report bug**, or a report the agent drafts in chat                                                                                                                                        | Only when you send one, to the recipient the dialog names (n8n by default)                                                                                                                                      |

## What your setup adds

How you run the machine adds its own flows. Write them down for your install, for example:

- **Remote access.** A tunnel or reverse proxy carries all traffic to your public address. If TLS ends at that service, it can see the traffic. Keeping the install on your home network or a private network avoids this.
- **Off-site backups.** Encrypting the archive on your machine before upload keeps its contents private. The storage service still sees the file's name, size, upload time and your account, so keep personal details out of file names. **Settings → Backup** shows the last result your backup script reported. See [Back up](/deploy/server-operations/#back-up).

## Keys and saved secrets

- The keys that protect your install, such as the Vault key, the owner key and the database password, stay in its local configuration. On a server they are in the `.env` file, so a server backup carries them: encrypt it before it leaves. See [Vault](/trust/vault/) for where each kind of install keeps its keys.
- No tool returns a saved password, code or card to the model. Vault fills a saved login only on its matching website, and card details only in the checkout fields of a payment you approved, which can belong to a payment processor. See [Payments](/trust/payments/).

## Related resources

- [About Agido](/agido/)
- [Privacy and data](/trust/privacy/)
- [Server configuration](/deploy/configuration/)

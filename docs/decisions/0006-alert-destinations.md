# 0006: Slack and webhook alerts

Date: 2026-12-11

## Context

The owner asked for Slack alerts on 2026-12-09. Since M6, each team has had one webhook that receives every notification as signed JSON, which Slack can't read. Delivery failures are invisible, and the webhook URL is stored in plain text. Open decision 26 set the M6 defaults: in-app notifications, plus an optional signed JSON webhook, and no email. This decision extends them. The design is in [the M14 spec](../superpowers/specs/2026-12-11-alert-destinations-design.md).

## Decision

The owner's answers are marked (owner). The rest are the coordinator's calls, which follow from them.

1. **Slack format only (owner).**
   - A team's notifications go to **destinations**, each either Slack-format or signed JSON.
   - Slack's format also serves Mattermost, Rocket.Chat and Discord (through its `/slack` URL).
   - There's no Microsoft Teams or Telegram type, and still no email.
2. **Each destination chooses its events, plus a Production switch (owner).** When the switch is on, events about an instance pass only if that instance has Production on. Server events always pass.
3. **Successes reach destinations only (owner).** The new success events (update succeeded, backup succeeded, restore succeeded, server ready) never appear in the bell or its unread count. The bell keeps problems and recoveries.
4. **A list of destinations,** at most 10 per team, replaces the team's single webhook:
   - Each one shows its last success and its last failure, with a short error.
   - There's no delivery history.
   - A "Send test" button sends one message right away.
5. **Webhook URLs are secrets:**
   - stored encrypted
   - shown after saving only as a hint (scheme, host, last 4 characters)
   - never placed in logs, errors or job payloads
6. **The address checked is the address connected to.**
   - Delivery resolves the host once, refuses private addresses, and connects to that address.
   - Production keeps HTTPS only, no redirects and a 10 s timeout.
   - Development still allows any address.
7. **The kind `run_failed` is split by playbook** into `update_failed`, `backup_failed`, `restore_failed`, `removal_failed` and `bootstrap_failed`, so destinations can choose among them. Past notifications keep their kind.
8. **Owners manage destinations,** as they manage the webhook today. Admins see them read-only.
9. **The existing webhook moves into the list** as a destination named "Webhook". It takes the events it receives today, with the same secret, so receivers keep working.

## Consequences

- **The JSON body changes for receivers that read `kind`.** `run_failed` becomes one of the five new kinds, and an absolute `url` is added. The other fields and the signature are unchanged.
- **The team's `webhookUrl` and the `/teams/:teamId/webhook` endpoints are removed,** replaced by `/teams/:teamId/destinations`.
- **Each engine job reports its success after recording it,** with a call that can't fail the job. A restore's events also name its instance.
- **New work, milestone M14** (see the roadmap and [tasks](../tasks/README.md)):
  - T-074 (api): destinations, delivery and the new events
  - T-075 (web): the Notifications settings page

# Where client email replies go

When Balo emails a proposal to a client who isn't on Balo yet (see [Send a proposal to a client
who isn't on Balo](sending-a-proposal-to-a-client-who-isnt-on-balo.md)), the contact can just
reply to the email. Balo files the reply on the request, and the request's Balo owner gets an
in-app alert. The contact doesn't need to sign in.

This only works once the inbound email domain is set up (see "Turning it on" below). Until then
replies go to the Balo owner's own inbox, as they always did, and nothing is filed on Balo.

## Where to read replies

Open the request (Admin → Requests → the request). The **Email replies** section is in the
**Balo** panel, under **Notes**. It shows the newest reply first: who wrote it, their address, when it arrived,
the subject and the message. Attachments show as chips: select one to download it.

- The section appears only once there is a reply. An empty one stays hidden.
- You need the **Read client email replies on any request** permission. Admins and super admins
  have it by default. Without it, the section doesn't appear and the attachments can't be
  downloaded.
- Only Balo staff can see replies. The client and the expert never see them, and a reply never
  changes the proposal, the request or anyone's sign-in.
- Replies are shown as plain text: formatting, links and images in the original email don't
  render.

## What the labels mean

- **From an outside address** — the reply came from an address that isn't the contact, a member
  of the client's company, or anyone on the company's work domain, or the sender's mail provider
  reported a failed SPF or DMARC check. Balo keeps it and flags it, because a forwarded email
  answered by a stranger is worth a look before anyone acts on it. Replies from the contact,
  their colleagues and their domain are filed without a flag.
  The sender class comes from the From address and those authentication results. It isn't proof
  of who wrote the email, so check before acting on a reply either way.
- **Saving… refresh in a moment** on an attachment — Balo is still copying the file. Check
  again in a minute.
- **Couldn't be saved. Ask {sender} to send it again.** on an attachment — the file was over
  20 MB, its download link had expired, or the copy kept failing. The message itself is still
  there.
- **No message text** — the email had no readable text, only attachments or an image.

## What Balo drops, and why

Balo files a reply only if it looks like a person wrote it. These are dropped: nothing appears in
the panel, and the owner gets no alert:

- **Automatic replies**: out-of-office, vacation and bounce-style mail.
- **Spam**: anything that scores 6 or more on the mail provider's spam scale. Balo itself drops
  it.
- **Unknown addresses**: mail sent to the inbound domain that doesn't match a proposal email
  Balo sent.

Every drop is recorded. In analytics it is an `inbound_reply_dropped` event, and spam carries
`reason: spam`. In the API logs it is a `spam` drop under `brevo-inbound-webhook`. If a client
says they replied and nothing shows up, look there first (see "Checking whether a reply arrived"
below).

## Old emails still work

Each proposal email carries its own reply address. If the contact replies to an older email, for
example one sent before a resend, the reply is still filed on the same request. A closed request
still receives replies.

## Who gets the alert

The request's Balo owner gets an in-app alert when a reply is filed, including a held one. If
the request has no Balo owner, the reply is filed and no alert is sent, so assign an owner.

## Turning it on

The code ships with the feature switched off. Two environment variables switch it on, and the
mail provider needs a domain.

1. **Merge with `INBOUND_EMAIL_DOMAIN` unset.** Nothing changes for senders: replies keep going
   to the owner.
2. **Give the Railway R2 token write access, before anything below.** The API copies attachments
   into R2, and that token was read-only. Without **Object Write**, replies still file but every
   attachment ends as **Couldn't be saved**. Do this first so no reply arrives while the token can't write.
3. **Set up the receiving subdomain** (for example `reply.balo.expert`). At the DNS provider add
   two MX records for the subdomain: `inbound1.sendinblue.com.` at priority 10 and
   `inbound2.sendinblue.com.` at priority 20. Then verify the domain in Brevo under inbound
   parsing.
4. **Create the Brevo inbound webhook.** `POST /v3/webhooks` with `type: "inbound"`, `events:
["inboundEmailProcessed"]`, the subdomain as `domain`, the API's
   `/webhooks/brevo-inbound` URL as `url`, and `auth: { type: "bearer", token }`. Brevo has no
   request signature, so the shared bearer token is the only proof a request came from Brevo.
   If Brevo ignores `auth` on inbound webhooks, send the same value as a custom
   `Authorization: Bearer …` header instead.
5. **Set the environment variables.**
   - `INBOUND_EMAIL_DOMAIN` on **Vercel** (the web app mints reply addresses) and on **Railway**
     (the API parses incoming mail). Use the same subdomain on both.
   - `BREVO_INBOUND_WEBHOOK_SECRET` on **Railway**, equal to the bearer token from step 4.
     Generate it with `openssl rand -hex 32`. It must be at least 32 characters: a shorter value
     counts as not configured, and the webhook answers 429 until it's fixed.

Set the variables last, after R2 write access (step 2) is in place. The moment `INBOUND_EMAIL_DOMAIN` is set on Vercel, new proposal emails
use the new reply address and the send card and email preview change their wording from "replies
go to {owner}" to "replies go to {owner} and are saved with the request".

If only one host has the domain set, replies to new emails go nowhere useful: set both together.

## Checking whether a reply arrived

If a client says they replied and the section is empty:

1. Check the request's Balo owner got an alert, and that the proposal email was sent after the
   inbound domain went live. Older emails use the owner's address.
2. Ask Brevo what it received: `GET /v3/inbound/events` (filter by the sender's address) lists
   every inbound message and its processing status.
3. If Brevo shows the message as delivered to the webhook but nothing filed, look at the API
   logs for `brevo-inbound-webhook` (reasons logged: auto reply, spam, unknown route), or for an
   `inbound_reply_dropped` event in analytics. Balo itself drops mail scoring 6 or more as
   `reason: spam`. Logs never contain the message, the subject or the sender's address.

### Why a temporary failure answers 429, not 503

Brevo retries a webhook only on a timeout or a 429: four retries, at 10 minutes, 1 hour, 2 hours
and 8 hours. Any other 4xx or any 5xx makes it discard the message for good. So when Balo can't
file a reply right now (the database is busy, the webhook isn't configured yet), it answers 429 on purpose and Brevo tries again. A wrong bearer token answers 401, and
that one is not retried. If a reply is missing after a short outage on the API, the retry
usually brings it back within a few hours. Replays can't double up: each message is filed once
per proposal email.

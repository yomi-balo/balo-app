# Send a proposal to a client who isn't on Balo

Use this when an expert has submitted a proposal for a request you set up for a client whose
company nobody has joined yet (see [Set up a client who isn't on
Balo](setting-up-a-client-who-isnt-on-balo.md)). You email the proposal to the client's
contact, with an optional PDF. The contact opens it from a link, with no sign-in. When they
join, they become the company's owner.

## Before you start

- Every time the expert submits or resubmits a proposal while nobody has joined the company,
  the request's Balo owner gets an email and an in-app notice. Both open this card. If the
  request has no owner, or the owner is no longer an admin, all Balo admins get it instead.
  Once someone at the company has joined, these alerts stop, because the client reviews the
  proposal themselves.
- You need the **Email a proposal to a client who isn't on Balo** permission. Without it the
  card still shows the status (sent, opened or expired) but has no buttons. Admins and super
  admins have it by default.
- To change the contact's email address you also need the permission to set up clients (the
  one used in [Set up a client who isn't on Balo](setting-up-a-client-who-isnt-on-balo.md)).
  Without it the send is refused with "You can't change the contact's email. Ask someone who
  can set up clients." Sending to the address already on file needs only the first permission.
- The request needs a **Balo owner** who is still live Balo staff. The email goes out as
  "{Owner} via Balo", replies go to the owner (once the inbound email domain is live, they are
  filed on the request instead and the owner gets an in-app alert: see [Where client email
  replies go](where-client-email-replies-go.md)), and the owner gets the alerts and the 3-day
  reminder. They may not be the person sending, and the card says "you" only to the owner (it
  names the owner for anyone else). With no owner, or one who has left or lost staff access,
  Send is blocked and the card says so. Assign one on the request page, then come back.
- The company needs a **work domain**. The contact can only join from an address on the
  company's domain, so a company that was set up from a personal address (Gmail and the like)
  has none and the contact could never accept the invite. Send is blocked and the card says
  "{Company} was set up with a personal address, so {first name} couldn't join it. Set the
  client up with their work address before sending." Set the client up again with their work
  address, then come back.
- The proposal must be submitted by the expert, and the company must still have a pending
  owner invite for its contact. The card shows only while that invite is pending. Once the
  contact has joined and taken it, the card goes away and the client reviews the proposal on
  Balo like any other.

## Send the proposal

1. Open the request in **Admin**, then the expert's proposal. The **Send to client** card
   sits above the proposal.
2. Select **Send to client**. Check the contact's name and work email. This is the address
   you set up the company with, and you can change it here.
3. Optionally add a note, up to 1,000 characters (the counter under the editor shows where
   you are). It appears in the email under the greeting and can carry basic formatting and
   links. The first sentence becomes the preview line in the contact's
   inbox, so lead with the useful part.
4. Leave **Attach the proposal as a PDF (version {n})** ticked unless the client shouldn't
   get a file. The PDF is the same client-facing version they see on the page.
5. Use **Preview the email** to check the wording, then select **Send proposal**.

The email shows the client's price only: the total, the timeline and the payment schedule.
It never shows the expert's rate or Balo's margin.

Sending also issues the contact's owner invite. The contact joins by signing up with the
address you sent to, and becomes the company's owner. The invite is valid for 30 days from
each send.

## Ask the expert to revise

If the proposal isn't ready to go to the client, ask the expert to change it first. Nothing
goes to the client.

1. On the **Send to client** card, select **Ask {expert} to revise**. The button sits to the
   left of **Send to client**, and only shows while nobody at the company has joined and the
   proposal hasn't been sent yet.
2. Choose **What needs work**, such as pricing or the timeline.
3. Write a note to the expert, up to 4,000 characters. A note is required.
4. Select **Ask for changes**.

The expert gets your note by email and in the app, from "{your first name} @ Balo". Only the
expert sees the note. The client sees just that Balo asked for a revision, never your wording.
The card
shows **Changes requested** with a line saying who asked and when, and has no buttons while it
waits. When the expert resubmits, the card returns to **Ready to send** with the new version,
and the owner is told again.

Sending the proposal is the approval, so there is no separate approve step. If someone at the
client company joins while you have the dialog open, you'll be told they review proposals now
and the request is refused. Refresh to see the latest.

## What the card tells you

- **Sent** — the email has gone out. The card shows who it went to and when.
- **Expired** — the contact's link ran out. The card says so and no reminder is promised.
  Select **Resend** to send a fresh link.
- **Opened** — the contact opened the proposal on Balo. Opened always means opened on Balo:
  Balo can't see whether the email itself was opened, so a contact who read only the
  attached PDF still shows as Sent. The card says so when a PDF went out.

The request's Balo owner gets an in-app alert the first time the contact opens the
proposal. Later opens don't alert.

If the proposal is still unopened after 3 days, the Balo owner gets one in-app reminder. It doesn't
count toward the daily limit on follow-ups. After an open, or once the proposal is no longer
awaiting review, no reminder comes. You can see the reminder under **Proposals not opened
yet** on the request's Follow-ups tab in Lookup.

## Resend

Select **Resend** on the card. It opens the same dialog.

- A resend makes a new link and turns the old one off, so the old email's button stops
  working. The 3-day reminder starts again from the resend, and the card goes back to Sent.
- Change the email address to correct a typo. Balo cancels the invite to the old address,
  turns off its link and invites the new one, so only the new address can open the proposal
  and join. The new address has to be on the company's domain. Otherwise the send is refused
  ("That address isn't on {Company}'s domain, so they couldn't join. Use their work address
  on {domain}.") and nothing changes.
- A changed address also turns off the old address's links on the company's **other**
  proposals. Those proposals' cards go back to **Ready to send**, and each needs a **Resend**
  to reach the new address.

Use Resend if the contact says they can't find the email, the link has lapsed, or you need
to change the note or the PDF.

## What can go wrong

The dialog shows these as a message and a toast.

- **"You can't change the contact's email. Ask someone who can set up clients."** — you
  changed the address without the set-up permission. Put the original address back (**Undo
  changes**) or ask someone who has it.
- **"The note is over 1,000 characters. Shorten it and try again."** — trim the note.
- **"Check the name, email address and note, then try again."** — a name or the email address
  is missing or not valid.
- **"That address already has a member invite to {Company}. Use a different address, or cancel
  that invite first."** — that address already holds an invite to join as a member, not as the
  owner. Nothing was changed.
- **"That address isn't on {Company}'s domain, so they couldn't join. Use their work address
  on {domain}."** — you changed the address to one that isn't on the company's domain.
  Use an address on the domain named, or **Undo changes**.
- **"{Company} was set up with a personal address, so {first name} couldn't join it. Set the
  client up with their work address before sending."** — the company has no work domain.
  See "Before you start".
- **"You don't have permission to send proposals to clients."** — you no longer hold the
  permission.
- **"Assign a Balo owner to this request before sending."** — assign an owner on the request
  page.
- **"This company no longer has a pending contact, so there is nobody to send to.
  Refreshing."** — the contact joined, or the invite was cancelled, while you had the dialog
  open. The proposal now goes to the client on Balo.
- **"This proposal has changed since the page loaded, so it was not sent. Refreshing."** —
  the expert withdrew or replaced it. Check the new version, then send again.
- **"We couldn't send the proposal just now. Try again."** — nothing was sent (this includes
  a PDF that couldn't be prepared). If the failure came after the proposal was saved, Balo
  turns the new link off again, so the card goes back to **Ready to send** instead of
  showing a send that didn't happen. Try again, or send without the PDF.
- **The email shows as Sent but the contact never got it** — ask them to check spam, then
  Resend. If the address was wrong, change it in the dialog.
- **No alert after the contact says they opened it** — opening an old link doesn't count if
  you have since resent. Ask them to use the newest email.

## Good to know

- If a colleague at the client company shares the proposal with the contact's own address
  from Balo, that replaces the contact's link. The alert and the 3-day reminder then stop,
  because the contact's link is no longer the live one.
- Nothing here sends SMS.
- The staff-facing wording never claims an email was opened. If you see one that does, report
  it.

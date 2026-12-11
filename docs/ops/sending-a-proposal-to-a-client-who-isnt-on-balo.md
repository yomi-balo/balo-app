# Send a proposal to a client who isn't on Balo

Use this when an expert has submitted a proposal for a request you set up for a client whose
company nobody has joined yet (see [Set up a client who isn't on
Balo](setting-up-a-client-who-isnt-on-balo.md)). You email the proposal to the client's
contact, with an optional PDF. The contact opens it from a link, with no sign-in. When they
join, they become the company's owner.

## Before you start

- You need the **Email a proposal to a client who isn't on Balo** permission. Without it the
  card still shows the status (sent, opened or expired) but has no buttons. Admins and super
  admins have it by default.
- To change the contact's email address you also need the permission to set up clients (the
  one used in [Set up a client who isn't on Balo](setting-up-a-client-who-isnt-on-balo.md)).
  Without it the send is refused with "You can't change the contact's email. Ask someone who
  can set up clients." Sending to the address already on file needs only the first permission.
- The request needs a **Balo owner**. The email goes out as "{Owner} via Balo", replies go to
  the owner, and the owner gets the alerts. With no owner, Send is blocked and the card says
  so. Assign one on the request page, then come back.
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

## What the card tells you

- **Sent** — the email has gone out. The card shows who it went to and when.
- **Expired** — the contact's link ran out. The card says so and no reminder is promised.
  Select **Resend** to send a fresh link.
- **Opened** — the contact opened the proposal on Balo. Opened always means opened on Balo:
  Balo can't see whether the email itself was opened, so a contact who read only the
  attached PDF still shows as Sent. The card says so when a PDF went out.

You get an in-app alert the first time the contact opens the proposal. Later opens don't
alert.

If the proposal is still unopened after 3 days, you get one in-app reminder. It doesn't
count toward the daily limit on follow-ups. After an open, or once the proposal is no longer
awaiting review, no reminder comes. You can see the reminder under **Proposals not opened
yet** on the request's Follow-ups tab in Lookup.

## Resend

Select **Resend** on the card. It opens the same dialog.

- A resend makes a new link and turns the old one off, so the old email's button stops
  working. The 3-day reminder starts again from the resend, and the card goes back to Sent.
- Change the email address to correct a typo. Balo cancels the invite to the old address,
  turns off its link and invites the new one, so only the new address can open the proposal
  and join.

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
- **"That email address is already in use on Balo. Try a different address."** — that address
  already has an account or invite. Nothing was changed.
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
  a PDF that couldn't be prepared). Try again, or send without the PDF.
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

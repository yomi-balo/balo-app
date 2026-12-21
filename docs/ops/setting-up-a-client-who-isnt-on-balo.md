# Set up a client who isn't on Balo

Use this when a client has asked for help but nobody at their company has signed up yet. You
set up their company, write the brief for them, and raise the request. They hear nothing
until you send a proposal.

## Steps

1. Open **Admin**, then **Requests**. Under **New request** › **For a client who isn't on
   Balo yet**, select **Set up a client**. You need the **Set up a client company before
   anyone signs in** permission. Without it the section doesn't show.
2. Enter the company name, the contact's name, job title (optional) and work email, and
   choose the Balo owner. Choosing an owner needs the **Assign a Balo owner to a request**
   permission. Without it the owner stays unassigned.
3. When you leave the email field, Balo checks the domain. See the four results below.
4. Select **Continue to the brief**. The brief opens as the client would see it, with a
   banner naming the company and contact.
5. Finish and submit the brief. Nothing is saved before this step, so closing the brief
   creates nothing.

## What the domain check says

- **"No company on Balo uses {domain}"** — Balo has never seen the domain. A company is
  created with that domain.
- **"{Company} is set up, but nobody has signed in yet"** — a company already exists for the
  domain and no one has signed up. The request goes onto that company, and the contact is
  added alongside anyone already invited.
- **"{Company} is already on Balo"**, for a company with members — the form stops. Ask
  someone on their team to raise it, and you can take it from there on the request page.
  **Open {Company} in Lookup** takes you to the company to look at it.
- **"{Agency} is already on Balo"**, for an agency's domain — the form stops, because an
  agency's domain can't be used for a client company. Use the contact's company address.
- **"That's a personal address"** — a Gmail-style address. A company is created without a
  domain, so two contacts on personal addresses get two companies.

## What happens, and what doesn't

Submitting writes the company, its domain, the contact's invite, the request and the Balo
owner in one step. If anything fails, nothing is kept. No email or notification goes to the
client. The invite is stored but not sent: it goes out when you [send the first
proposal](sending-a-proposal-to-a-client-who-isnt-on-balo.md). Until then the contact can't
join from onboarding, because a stored invite that hasn't gone out isn't offered. It lapses
after 30 days.

A company set up this way starts with joining by domain set to **request**. Colleagues of the
contact who sign up with the company's email domain land in the join queue and see nothing of
the company until its owner accepts their invite and approves them. Colleagues joining and
the joining-by-domain setting belong to BAL-696 (Proposal before sign-up, part 4 of 4:
colleagues and outsiders).

Experts can't be named in the brief. Name them on the request page after you submit.

## Files for the brief

You can add up to 4 files, 5 MB each: PDF, PNG, JPEG, WEBP, TXT or VTT. TXT and VTT files can
be up to 500 KB each. Use TXT or VTT for call transcripts and notes.

Files you upload for the AI to draft from start as **Brief only**. If you write the brief
yourself, files you add on that step start shared, and so do files you add on it after an AI
draft; you can untick any of them. Tick **Share with the expert and client** on a Brief only
file to attach it to the request. Shared files show as **Shared**, and the review step before you
submit lists which is which.

Every file is read to draft the brief, shared or not, so what a private file says can end up
in the brief text. Read the brief before you submit.

Private files are never attached to the request, nobody can open them later (Balo staff
included), and they are deleted after 60 days. Keep your own copy of any transcript you need.

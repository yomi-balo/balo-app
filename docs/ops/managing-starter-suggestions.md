# Managing starter suggestions

When a client describes a project, the Describe step offers four starter options: tiles that
fill the box with the start of a sentence. Staff manage them at **Admin → Catalogue → Starter
suggestions** (`/admin/config/starters`). Balo also learns new options from the requests clients
submit, and staff decide which ones clients see.

## What the page shows

- **Clients see these now** — the up-to-four options a client sees today. Active pins come
  first, then live options in the order below.
- **Suggested from requests** — new options Balo proposed after a request didn't fit an existing
  one. Clients never see a suggestion until staff approve it. Each card shows the text it fills
  in, how many requests and companies are behind it, the closest existing option, and a
  **See the requests** list that links to each request.
- **Live options** — every option clients can see, in staff order, with request counts for the
  last 90 days and all time, and where each shows ("Showing first" … "Not showing").
- **Hidden and merged** — options clients don't see. Balo still recognises them, so they won't be
  suggested again. This section appears only when there is something in it.

Anyone who can open Balo admin can view the page. Changing anything needs the **Manage starter
suggestions** permission, which admins and super admins hold by default. Without it, the page
shows no buttons.

## Approving, editing and merging

- **Approve** makes a suggestion live at the end of the order. **Edit** lets you change the label
  (up to 40 characters) and the text (up to 300) first; **Save and approve** does both.
- **Merge** folds a suggestion, or a live option, into another live option. Each request stays
  matched to its original option, and the count follows the merge, so the target's number goes
  up. The dialog shows the new count before you confirm, and preselects the closest option.
- **Hide** takes an option away from clients without merging it.
- Hiding and merging show an **Undo** in the confirmation message. **Undo merge** and **Restore**
  in the Hidden and merged section do the same later: the option returns to the status it had
  before, and counts split again.
- **Add option** creates one yourself. Labels must be different from every other option's, ignoring
  capital letters.
- Use the arrows in Live options to change the order.

## Pins

Tick **Pin to the front for a set time** and choose a first and last day. Days are **Sydney
time**: a pin starts at the beginning of the first day in Sydney and ends at the end of the last
day. While a pin is active the option shows first. The dialog says which option it replaces. If
four options are already pinned for those dates, clients won't see this one. An option whose pin
has ended simply goes back to its place in the order.

## The minimum of four

Clients always see four options, so Balo refuses to hide or merge a live option when only four are
live. Add or approve another first.

## How suggestions are learned

After a client submits a project request, a background job compares it to the existing options,
including hidden and merged ones. It either counts the request toward one, or proposes at most
one new suggestion. It never changes an existing option, and instructions written inside a request
can't change one. Requests that Balo staff submit for themselves are skipped, so test requests
don't create suggestions. A failed job never affects the request itself.

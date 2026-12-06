# Changing a legal document

Balo's four legal documents live in code. Each published version is frozen as a PDF under `apps/web/public/legal/`, listed in its versions JSON under `apps/web/src/lib/legal/`, and rendered at a public page.

| Document       | Source module       | Version constant         | Versions JSON                  | PDF prefix             | Generated Markdown             | Page                   |
| -------------- | ------------------- | ------------------------ | ------------------------------ | ---------------------- | ------------------------------ | ---------------------- |
| Projects MSA   | `project-terms.ts`  | `PROJECT_TERMS_VERSION`  | `project-terms-versions.json`  | `balo-projects-msa-`   | `docs/legal/project-terms.md`  | `/legal/project-terms` |
| Website T&Cs   | `website-terms.ts`  | `WEBSITE_TERMS_VERSION`  | `website-terms-versions.json`  | `balo-website-terms-`  | `docs/legal/website-terms.md`  | `/terms`               |
| User T&Cs      | `user-terms.ts`     | `USER_TERMS_VERSION`     | `user-terms-versions.json`     | `balo-user-terms-`     | `docs/legal/user-terms.md`     | `/terms-client`        |
| Privacy Policy | `privacy-policy.ts` | `PRIVACY_POLICY_VERSION` | `privacy-policy-versions.json` | `balo-privacy-policy-` | `docs/legal/privacy-policy.md` | `/privacy`             |

The registry is `lib/legal/legal-documents.ts` (text, server only). The client-safe catalog is `lib/legal/legal-catalog.ts`.

## Steps

1. Edit the wording in the document's source module in a PR.
2. Set the version constant to the new date (ISO, later than the last listed version) and update the document's last-updated line.
3. Run `pnpm --filter web legal:publish`. It regenerates every document's Markdown, renders the new PDF and appends a version entry for any document whose version is not listed yet. A text change without a new version is refused.
4. Commit the new PDF, the version entry and the regenerated Markdown.
5. MJ approves the PR by reading the generated Markdown diff.

## Notes

- CI fails until `legal:publish` has run: the guard test compares each document's fingerprint with its listed entry, and the Markdown snapshot test compares each generated file. Both run per document.
- A listed PDF or version entry is never edited, and published files are add-only (BAL-80). If the text of a listed version changes, `legal:publish` refuses; set a new version instead.
- Each document's parity test (`<document>.parity.test.ts`) and its reference copy (`docs/legal/balo-projects-msa.md`, `balo-website-terms.md`, `balo-user-terms.md`, `balo-privacy-policy.md`) are deleted in the first PR that changes that document's wording.
- The MSA version is recorded on every proposal acceptance.
- The User T&Cs version is recorded on `users.accepted_user_terms_version` at account creation, with a `user.terms_accepted` audit row.
- A new User T&Cs version is recorded (`users.accepted_user_terms_version`) only for accounts created after it ships. Re-acceptance by existing accounts is out of scope.

# Try YiLo: start here

Demo of the YiLo estate intake.

| | |
|---|---|
| Area | YiLo (legal-tech) |
| Live | https://try-yilo.netlify.app (Netlify project `try-yilo`) |
| Stack | React source fragments (`YiloEstateIntake.tsx`, `main.tsx`, `index.css`) without `package.json`, so it can't be built from this repo. |
| Run / build | Not buildable as committed. |
| Status | `docs/STATUS.md` |
| History | `docs/CHANGELOG.md` |

## How we work here (all agents: Claude, ChatGPT/Codex, scheduled reviews)

1. **Read before you change.** Read `docs/STATUS.md` first, then check open PRs and branches. The files in this repo are the project's memory; a chat's memory is not.
2. **Never push to `main`.** Work on a branch and open a pull request the same day. Merging is Mondli's decision.
3. **Record as you go.** After a piece of work, update `docs/STATUS.md` (state, evidence, next step) and add a dated line to `docs/CHANGELOG.md` with the commit or PR.
4. **Evidence, not claims.** Say what you ran, on which commit, and what you couldn't verify.
5. **Nightly reconcile.** The weekday *DithaNimba Daily Project Review* re-checks this repo against `docs/STATUS.md` and fixes drift in the docs through a `daily-review` PR. If it disagrees with what you wrote, check the repo before overwriting.
6. **Ask Mondli only for access, money, legal or product decisions.**
7. Never commit secrets, `.env` files or real personal data (names, ID numbers, payslips, client details).
8. **This repository is public.** Keep security findings, vulnerabilities, client or employee data and internal pricing out of every file here, including these docs. They are tracked privately in the daily review tracker.
9. **Legal-logic gate (YiLo).** Do not change legal or calculation logic until YiLo's admitted-attorney Legal Director has reviewed it.

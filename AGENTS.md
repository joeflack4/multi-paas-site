# Agent instructions: MultiPaaS site

See `README.md` for what this is and how to run it.

## Tests and deploys
- Pull requests run no checks on GitHub, to save Actions minutes (Joe, 2026-12-26). Run the tests that matter for your change on your own computer, then merge.
- GitHub runs the tests on `main`, but not when only docs changed. Look at that run, and fix `main` first if it fails.
- When they pass, `main` deploys to Cloud Run by itself.

## Tickets
There are two project boards. This repo is public, so choose the place for each issue before you write it:

| Board | For | Issues are in |
|---|---|---|
| [jf4.dev/multi-paas-site-board](https://jf4.dev/multi-paas-site-board) (project 29) | Features, bugs and ideas. Everybody can read the issues | `joeflack4/multi-paas-site` |
| [jf4.dev/multi-paas-site-private-board](https://jf4.dev/multi-paas-site-private-board) (project 39) | Open security weaknesses, accounts and hosting, and business decisions | `joeflack4/multi-paas-site-private` |

- When unsure, use the private one: what was public stays known.
- Pull requests, commits, comments and run logs here are public too. Don't describe an open weakness in them, and don't name or describe a client.
- When you start work on a GitHub issue, set its project board Status to "In Progress".
- When it is merged or closed, set its Status to "Done".
- Push your work and merge your own PRs once your local tests pass, unless Joe asked otherwise. Changes to sign-in, account deletion, secrets or personal data get a separate review by another agent before merging.

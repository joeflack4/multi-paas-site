# Agent instructions: MultiPaaS site

See `README.md` for what this is and how to run it.

## Tests and deploys
- Pull requests run no checks on GitHub, to save Actions minutes (Joe, 2026-12-26). Run the tests that matter for your change on your own computer, then merge.
- GitHub runs the tests on `main`, but not when only docs changed. Look at that run, and fix `main` first if it fails.
- When they pass, `main` deploys to Cloud Run by itself.

## Tickets
- When you start work on a GitHub issue, set its project board Status to "In Progress".
- When it is merged or closed, set its Status to "Done".
- Push your work and merge your own PRs once your local tests pass, unless Joe asked otherwise. Changes to sign-in, account deletion, secrets or personal data get a separate review by another agent before merging.

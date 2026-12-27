# Agent instructions: MultiPaaS site

See `README.md` for what this is and how to run it.

## Tests and deploys
- Pull requests run no checks on GitHub, to save Actions minutes (Joe, 2026-12-26). Run the tests that matter for your change on your own computer, then merge.
- GitHub runs the tests on `main`, but not when only docs changed. Look at that run, and fix `main` first if it fails.
- When they pass, `main` deploys to Cloud Run by itself.

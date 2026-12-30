# MultiPaaS site

The public site for [MultiPaaS](https://github.com/joeflack4/MultiPaaS). It explains MultiPaaS, and an invited person can sign up, choose a plan, pay, and ask for their own copy (a node). A person sets the node up: this site creates nothing.

**Live:** https://multipaas-site-358109219573.us-central1.run.app. The first visit after a quiet time takes a moment longer.

**Status:** early, and hidden from search engines. Sign-up is by invitation. Payments are a stand-in until there are Stripe test keys, and real payments are off.

![Signing up, choosing a plan and asking for a node](docs/media/pr/first-version/demo.gif)

## Start it

Needs Node 22.12 or later. Nothing else: it starts its own Postgres.

```bash
npm ci
npm run dev
```

Then open http://localhost:3300. To sign up, make yourself an invitation in another terminal, and open the link that it prints:

```bash
npm run invite -- you@example.com
```

| Command | Does |
|---|---|
| `npm run requests` | Shows the node requests |
| `npm run requests -- <id> in_review "We're reading it"` | Moves one along: `received`, `in_review`, `needs_customer`, `setting_up`, `ready`, `declined` or `cancelled`. The client sees the note. Changes nothing when MultiPaaS Control is connected |
| `npm run control:key` | Makes the key pair for MultiPaaS Control, and prints the public half |
| `npm run stripe:setup` | Makes the products, prices and customer portal in Stripe's test mode |
| `npm test`, `npm run typecheck` | Tests |

Settings are in [.env.example](.env.example). All may stay empty on your own computer.

## The live site

Merging to `main` tests and deploys it to Cloud Run ([workflow](.github/workflows/ci.yml)). Its database is on Neon, and its secrets are in Google Secret Manager. For the owner, with `gcloud` signed in:

```bash
scripts/live.sh invite someone@example.com
scripts/live.sh requests
```

The [privacy notice](src/views/privacy.tsx) says what is kept. Change it together with the code.

## More

- [Design, payment and security rules](docs/design.md)
- [Issues](https://github.com/joeflack4/multi-paas-site/issues). For Joe: the [board](https://jf4.dev/multi-paas-site-board), and the [private board](https://jf4.dev/multi-paas-site-private-board) for security, accounts and business, with its [repo](https://github.com/joeflack4/multi-paas-site-private)

## Licence

[GPL-3.0](LICENSE)

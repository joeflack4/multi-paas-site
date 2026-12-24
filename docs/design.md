# Design

The public site for [MultiPaaS](https://github.com/joeflack4/MultiPaaS): it explains it, and lets an invited person sign up, choose a plan, pay, and ask for a node (their own copy of MultiPaaS). A person sets the node up. **This site never creates anything in the cloud.**

## Decided

| Decision | Why |
|---|---|
| **Its own service, repo and database** | It's open to everyone. MultiPaaS Control can reach every client |
| **[Hono](https://hono.dev), with pages made on the server** | Fast, little to break, and almost no JavaScript in the browser, so a strict content policy is possible |
| **[Better Auth](https://www.better-auth.com), email and password** | A well-known library, and it needs no other company. Its web routes aren't mounted: only our own forms call it |
| **Sign-up by invitation only.** `npm run invite -- someone@example.com` prints a link for one person | Joe isn't taking clients yet. The link also shows that the email is theirs, without an email service |
| **[Stripe Checkout](https://docs.stripe.com/payments/checkout) and Stripe's customer portal** | Stripe's pages take the card, so no card number reaches us. Link is a switch in Stripe's settings |
| **A stand-in without Stripe keys** | The whole flow can be tried for free. It goes through the same signed message as Stripe's |
| **Postgres** | Accounts and requests have to last. On your own computer it starts by itself |
| **A request needs no paid plan** | Nobody should pay before a person has said that it can be done. The request shows whether there is a plan |

## Payment

1. The server makes a Stripe customer and a Checkout page, and sends the browser there.
2. Stripe sends a signed message (webhook). We check the signature, and that it isn't from the wrong mode.
3. We ask Stripe for the subscription as it is now, and save that. So messages that come late, twice or in the wrong order do no harm.
4. **Coming back from Stripe proves nothing.** The page then says "waiting for confirmation".

**Real payments are off.** The server doesn't start with a live key unless `ALLOW_LIVE_PAYMENTS=true`.

Plans are in [plans.ts](../src/plans.ts). Stripe's prices are found by a lookup key, such as `multipaas_starter_monthly`, and checkout refuses if Stripe's amount isn't the one that our page shows.

## Security rules

- Every form post must come from our own address (`Origin`). Only Stripe's webhook may skip that, because it's signed.
- Every query for a client's data has the account's id in it. Someone else's request is a 404.
- Limits on sign-in, sign-up, requests and checkout, kept in the database.
- Sessions: a secure, HTTP-only cookie, for 7 days. We don't keep addresses or browser names.
- No secrets, tokens, emails or form text in the logs.
- Hidden from search engines until `SEARCH_ENGINES=allow`.

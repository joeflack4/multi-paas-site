# Design

The public site for [MultiPaaS](https://github.com/joeflack4/MultiPaaS): it explains it, and lets an invited person sign up, choose a plan, pay, and ask for a node (their own copy of MultiPaaS). A person sets the node up. **This site never creates anything in the cloud.**

## Decided

| Decision | Why |
|---|---|
| **Its own service, repo and database** | It's open to everyone. MultiPaaS Control can reach every client |
| **[Hono](https://hono.dev), with pages made on the server** | Fast, little to break, and almost no JavaScript in the browser, so a strict content policy is possible |
| **[Better Auth](https://www.better-auth.com), email and password** | A well-known library, and it needs no other company. Its web routes aren't mounted: only our own forms call it |
| **Sign-up by invitation only.** `npm run invite -- someone@example.com` prints a link for one person, and the code in it | Joe isn't taking clients yet. The link also shows that the email is theirs, without an email service |
| **[Stripe Checkout](https://docs.stripe.com/payments/checkout) and Stripe's customer portal** | Stripe's pages take the card, so no card number reaches us. Link is a switch in Stripe's settings |
| **A stand-in without Stripe keys** | The whole flow can be tried for free. It goes through the same signed message as Stripe's |
| **Postgres** | Accounts and requests have to last. On your own computer it starts by itself |
| **A request needs no paid plan** | Nobody should pay before a person has said that it can be done. The request shows whether there is a plan |

## Payment

1. The server makes a Stripe customer and a Checkout page, and sends the browser there.
2. Stripe sends a signed message (webhook). We check the signature, and that it isn't from the wrong mode.
3. We ask Stripe for the subscription as it is now, and save that. So messages that come late, twice or in the wrong order do no harm. One message is handled at a time for each customer.
4. **Coming back from Stripe proves nothing.** The page then says "waiting for confirmation".

**Real payments are off.** The server doesn't start with a live key unless `ALLOW_LIVE_PAYMENTS=true`.

Plans are in [plans.ts](../src/plans.ts). Stripe's prices are found by a lookup key, such as `multipaas_starter_monthly`, and checkout refuses if Stripe's amount isn't the one that our page shows.

## MultiPaaS Control

Our private app, where a person reads the requests. It's a separate service, and the two share only the [agreed interface](../src/control/contract.ts) (version 1.3, copied from Control). The site hands over new accounts, node requests and changes of payment, says what to delete, and asks how its requests are going. Each call is signed; Control holds only the public key (`npm run control:key`).

- **Nothing is lost.** What Control should be told is saved in the same database change as the account, request, payment or deletion itself. It waits there while Control is down or not set up, and is sent later, in order for each account. A sent message is emptied, because it holds personal data.
- **Visitors don't depend on it.** A page waits 2 seconds at most, and not at all for 30 seconds after a failure. Cloud Run runs nothing between visits, so visits also send what waits.
- **Control decides the status** of a request once connected. The site asks at most once a minute, when its owner looks.
- **Deleting.** A deleted account or old request leaves one message with ids and a time only. It waits 30 seconds, so that a message already on its way can't bring the data back, and it doesn't wait behind earlier messages, which one of Control's limits could hold up for ever. It's tried until Control takes it, and removed 30 days later.
- What Control refuses (deletions aside) isn't sent again. It's logged (kind, status and code) and stays in `control_outbox` with its `refused` code.

## Security rules

- Old data is discarded each day, as the [privacy notice](privacy-notice.md) says: [src/retention.ts](../src/retention.ts). Cloud Run runs nothing between visits, so [a workflow](../.github/workflows/clean-up.yml) asks for it, and GitHub emails Joe when it fails.
- A person deletes their own account, with their password: the plan is ended first, and if that fails nothing is deleted ([src/deletion.ts](../src/deletion.ts)).
- Every form post must come from our own address (`Origin`). Only Stripe's webhook may skip that, because it's signed.
- Every query for a client's data has the account's id in it. Someone else's request is a 404.
- Limits on sign-in, sign-up, requests and checkout, kept in the database. An IPv6 /64 counts as one address.
- Others can't lock an owner out by trying their email: the limit for an email doesn't stop an address that signed in rightly to that account in the last 90 days. We keep only a keyed hash of the two.
- At most 2 password hashes run at a time and 20 wait. More get "busy, try again".
- No database connection is held while we wait for Stripe. A lease in the database (it runs out by itself) lets one checkout for each account, and one message for each customer, run at a time.
- An invitation's token is after the `#` of its link, so a browser never sends it in an address, and no log gets it. A small script puts it into the form. Without JavaScript, the person pastes the code.
- A request that is sent slowly is ended: 10 seconds for the headers, 15 for all.
- In production the server doesn't start without its address, secret and `TRUST_PROXY` (on localhost the secret may be left out). A misspelled setting is an error.
- Sessions: a secure, HTTP-only cookie, for 7 days. We don't keep addresses or browser names in the database. Google's own request log does, for 30 days.
- No secrets, tokens, emails or form text in the logs.
- Hidden from search engines until `SEARCH_ENGINES=allow`.

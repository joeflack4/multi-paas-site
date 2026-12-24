# Privacy notice: draft

**Not on the site yet.** Claude wrote this from what the site really keeps. It isn't legal advice. `[Brackets]` are still open: see the end.

---

## Privacy at MultiPaaS

Last changed: [date]

This says what we keep about you when you use this website, why, and what you can ask for. It's about this website only. A node, your own copy of MultiPaaS, holds your app's data. That needs its own agreement, before any real data goes in.

**Who we are:** Joe Flack, in the United States. Write to [email address] about anything here.

### What we keep, and why

| What | Why | How long |
|---|---|---|
| Your email address | To invite you, sign you in, and write to you about your account and requests | Until your account is deleted. An invitation: 30 days after it was used or ended |
| Your password, scrambled so that we can't read it | To sign you in | Until your account is deleted |
| When you signed in | To keep you signed in, for 7 days at most | 30 days at most. Only the last time is kept, until your account is deleted, to know when your requests are old |
| Your node requests: the name, what the app does, expected use, where data has to be, and if it's sensitive | To decide if we can help, and to set up your node | Until your account is deleted, or 2 years after your last sign-in or the last change to the request, unless you still pay for a plan |
| Your plan, and if it's paid | To give you what you paid for | [As long as tax law asks for payment records] |
| Codes made from your email and internet address, which we can't read back | To stop people who try passwords or send too much | Up to 90 days |
| The server's log: your internet address, browser, the pages you opened, and when | To find faults and attacks | 30 days |

**Please don't put** passwords, keys, or other people's personal details in a request.

**Payments:** none are taken yet. When they are, Stripe's page takes your card. We never see the number. We give Stripe your email and an account number, and Stripe tells us your plan and if it's paid.

### Cookies

One cookie keeps you signed in. If you choose light or dark, your browser remembers it, and we don't get it. There are no advertising or tracking cookies, and no analytics.

### Who else sees it

- **Google Cloud** runs the website and keeps its log, in the United States.
- **Neon** keeps the database, in the United States.
- **Stripe** takes payments, when they're switched on. [Stripe's privacy policy](https://stripe.com/privacy).
- **Anthropic:** we use its AI tool Claude to help run this website, and it may see your email and your requests.

We may also have to give data to the authorities, if the law requires it. We don't sell your data, and we don't use it for advertising or to train AI models.

### What you can ask for

Write to [email address] to see what we have about you, correct it, get a copy, or have it deleted. We answer within [30 days]. There's no button for it yet: a person does it. We may keep payment records that the law asks for.

After something is deleted, it can stay in the database's history for up to 6 hours, and in the server's log for up to 30 days.

**This site is only for clients in the United States.**

### Safety

Traffic is encrypted, and only Joe, with the tools he uses, can reach the database. No website is perfectly safe. If your data is exposed, we tell you [as soon as we can, and within the time the law sets].

### Changes

If we change something that matters to you, we email you first. This site isn't for people under 18.

---

## Decided by Joe, 2026-12-23

- The notice names Joe himself. It can change to a company later.
- Clients from the United States only.
- AI tools such as Claude may see the requests, and the notice says so.
- Old requests: 2 years. Invitations and sign-in times: 30 days. It has to really happen, so [src/retention.ts](../src/retention.ts) does it each day, with tests.

## For Joe: three answers left

1. **Which email address** do people write to? The same one as in [issue 6](https://github.com/joeflack4/multi-paas-site/issues/6) is fine.
2. **How fast do you answer** someone who asks for their data? The draft says 30 days.
3. **Will a lawyer read it?** Worth it before the first paying client, also for how long payment records are kept.

## Before it goes on the site

- [x] Old sign-in times, invitations and requests are deleted on time
- [ ] An account can be deleted, at least with a script: [issue 14](https://github.com/joeflack4/multi-paas-site/issues/14)
- [ ] MultiPaaS Control discards its copies on the same days, before the site is connected to it: [issue 11](https://github.com/joeflack4/multi-paas-site/issues/11)
- [ ] The notice is a page, linked from the footer and the sign-up form

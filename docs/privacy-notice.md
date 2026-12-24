# Privacy notice

The one text is [src/views/privacy.tsx](../src/views/privacy.tsx), shown at `/privacy`. Change it together with the code. It was written from what the site really keeps, and isn't legal advice.

## Decided by Joe, 2026-12-23

- The notice names Joe himself. It can change to a company later.
- Clients from the United States only.
- AI tools such as Claude may see the requests, and the notice says so.
- Old requests: 2 years. Invitations and sign-in times: 30 days. It has to really happen, so [src/retention.ts](../src/retention.ts) does it each day, with tests.

## Open

- A lawyer reads it before the first paying client, also for how long payment records are kept.

## MultiPaaS Control's copy

Deleting an account, or an old request, tells Control to delete its copy ([issue 25](https://github.com/joeflack4/multi-paas-site/issues/25)). It's sent after 30 seconds at the earliest, and again until Control takes it. Without visitors, it goes with the daily clean-up.

- A client and their node stay in Control as a business record.
- As a safety net, Control deletes what it has about someone who isn't a client 27 months after the site last sent anything about them.

// The privacy notice, and the only copy of its text. Change it together with the code. See docs/privacy-notice.md
import { INVITE_DAYS, KNOWN_DAYS, REQUEST_YEARS, SESSION_DAYS, SIGNED_IN_DAYS } from '../retention.js'
import { Layout } from './layout.js'
import type { Page } from './types.js'
import { WriteTo } from './ui.js'

const KEPT = [
  {
    what: 'Your email address',
    why: 'To invite you, sign you in, and write to you about your account and requests',
    long: `Until your account is deleted. An invitation: ${INVITE_DAYS} days after it was used or ended`,
  },
  {
    what: "Your password, scrambled so that we can't read it",
    why: 'To sign you in',
    long: 'Until your account is deleted',
  },
  {
    what: 'When you signed in',
    why: `To keep you signed in, for ${SIGNED_IN_DAYS} days at most`,
    long: `${SESSION_DAYS} days at most. We keep the time of your last sign-in or request until your account is deleted, to know when your requests are old`,
  },
  {
    what: "Your node requests: the name, what the app does, expected use, where data has to be, and if it's sensitive",
    why: 'To decide if we can help, and to set up your node',
    long: `Until your account is deleted, or ${REQUEST_YEARS} years after your last sign-in or the last change to the request, unless you still pay for a plan`,
  },
  {
    what: "Your plan, and if it's paid",
    why: 'To give you what you paid for',
    long: 'Until your account is deleted. Stripe keeps its own payment records longer, with your email, as the law asks',
  },
  {
    what: "Codes made from your email and internet address, which we can't read back",
    why: 'To stop people who try passwords or send too much',
    long: `Up to ${KNOWN_DAYS} days`,
  },
  {
    what: "The server's log: your internet address, browser, the pages you opened, and when",
    why: 'To find faults and attacks',
    long: '30 days',
  },
]

// The roles keep it a table for screen readers where the style sheet stacks its cells
const Kept = () => (
  <table class="kept" role="table">
    <thead role="rowgroup">
      <tr role="row">
        <th scope="col" role="columnheader">What</th>
        <th scope="col" role="columnheader">Why</th>
        <th scope="col" role="columnheader">How long</th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      {KEPT.map((row) => (
        <tr role="row">
          <th scope="row" role="rowheader">{row.what}</th>
          <td role="cell"><span class="label" aria-hidden="true">Why</span>{row.why}</td>
          <td role="cell"><span class="label" aria-hidden="true">How long</span>{row.long}</td>
        </tr>
      ))}
    </tbody>
  </table>
)

export const Privacy = ({ page }: { page: Page }) => {
  const writeTo = <WriteTo url={page.contactUrl} />
  return (
    <Layout page={page} title="Privacy" description="What MultiPaaS keeps about you when you use this website, why, and what you can ask for.">
      <div class="wrap narrow page">
        <header class="page-head">
          <h1>Privacy at MultiPaaS</h1>
          <p class="muted">Last changed: December 24, 2026</p>
        </header>

        <p>
          This says what we keep about you when you use this website, why, and what you can ask for. It's about this website
          only. A node, your own copy of MultiPaaS, holds your app's data. That needs its own agreement, before any real data
          goes in.
        </p>
        <p><b>Who we are:</b> Joe Flack, in the United States. Write to {writeTo} about anything here.</p>

        <h2>What we keep, and why</h2>
        <Kept />
        <p>We delete old data once a day, so it can take a day longer.</p>
        <p><b>Please don't put</b> passwords, keys, or other people's personal details in a request.</p>
        <p>
          <b>Payments:</b> none are taken yet. When they are, Stripe's page takes your card. We never see the number. We give
          Stripe your email and an account number, and Stripe tells us your plan and if it's paid.
        </p>

        <p>
          We may copy your email, requests and plan to a private tool of ours, where Joe reads them. When we delete them here,
          we tell that tool to delete its copy. If we set up a node for you, its record of you as a client stays.
        </p>

        <h2>Cookies</h2>
        <p>
          One cookie keeps you signed in. If you choose light or dark, your browser remembers it, and we don't get it. There
          are no advertising or tracking cookies, and no analytics.
        </p>

        <h2>Who else sees it</h2>
        <ul>
          <li><b>Google</b> runs the website and keeps its log, in the United States. Its Gmail keeps the emails between us.</li>
          <li><b>Neon</b> keeps the database, in the United States.</li>
          <li>
            <b>Stripe</b> takes payments, when they're switched on. <a href="https://stripe.com/privacy">Stripe's privacy policy</a>.
          </li>
          <li><b>Anthropic:</b> we use its AI tool Claude to help run this website, and it may see your email and your requests.</li>
        </ul>
        <p>
          We may also have to give data to the authorities, if the law requires it. We don't sell your data, and we don't use
          it for advertising.
        </p>

        <h2>What you can ask for</h2>
        <p>
          You can delete your account yourself, on your <a href="/account">account page</a>. Write to {writeTo} to see what we
          have about you, correct it or get a copy. We answer within 30 days. We may keep payment records that the law asks for.
        </p>
        <p>
          After something is deleted, it can stay in the database's history for up to 6 hours. The server's log isn't part of
          your account: each line goes after 30 days.
        </p>
        <p><b>This site is only for clients in the United States.</b></p>

        <h2>Safety</h2>
        <p>
          Traffic is encrypted, and only Joe, with the tools he uses, can reach the database. No website is perfectly safe. If
          your data is exposed, we tell you as soon as we can, and within the time the law sets.
        </p>

        <h2>Changes</h2>
        <p>If we change something that matters to you, we email you first. This site isn't for people under 18.</p>
      </div>
    </Layout>
  )
}

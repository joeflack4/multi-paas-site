import { Layout } from './layout.js'
import type { Page } from './types.js'
import { Code, ExamplePrices, PlanCards, Tick } from './ui.js'

const STEPS = [
  ['Your app asks', 'Your server starts a run with the person’s message. The browser never talks to the agent service.'],
  ['The agent works with your tools', 'It looks things up and proposes changes through functions that your app offers. It doesn’t get into your database.'],
  ['A person approves where you want', 'For the tools you choose, the run stops and shows the facts from your own data. Someone says yes or no.'],
  ['Your app confirms it', 'Before the agent may say “done”, your app can check that the work really happened.'],
]

const FEATURES = [
  ['Rules for each tool', 'Set every tool to on, ask or off. An off tool isn’t offered to the model, and a call to it is refused.'],
  ['Approvals with evidence', 'Your app lists the facts first. If one isn’t right, the change is refused and nobody is asked.'],
  ['No change made twice', 'A run doesn’t repeat the same change. If nobody knows whether it happened, it isn’t tried again.'],
  ['Cost limits', 'Limits for each run, each day and each company, and on runs per minute.'],
  ['Run history', 'Each run records what it used, who approved it and what it cost.'],
  ['Stays on topic', 'If you say what an agent is for, a separate check turns other questions away with the same fixed answer.'],
  ['Your own node', 'A separate copy of MultiPaaS for you, with its own database and keys.'],
]

const NODE_SAMPLE = `import { Client } from 'multipaas'

const client = new Client({ url: process.env.AGENTS_URL!, appKey: process.env.AGENTS_APP_KEY! })

// org and user come from your own sign-in, never from the browser
let run = await client.start(org, { requestId, agent: 'support', userId, message, wait: 20 })
if (run.approval) {
  // Show run.approval.title, .arguments and .evidence to a person who may decide
  run = await client.decide(org, run.id, { approvalId: run.approval.id, approve: true, by: userId, wait: 20 })
}`

const PYTHON_SAMPLE = `from multipaas import Client

client = Client("https://agents.example.com", app_key)
run = client.start(org, request_id=form_id, agent="support", user_id=user, message=message, wait=20)

if run.status == "waiting_for_approval":
    show(run.approval.title, run.approval.arguments, run.approval.evidence)
    # Later, when a person has decided. Check first that they may
    run = client.decide(org, run.id, approval_id=run.approval.id, approve=True, by=user, wait=20)`

const RunPicture = () => (
  <figure class="run">
    <figcaption>
      <b>One agent run</b>
      <span class="tag">Made-up example from our demo shop</span>
    </figcaption>
    <ol>
      <li class="step">
        <p class="step-title">Customer writes</p>
        <p class="bubble">Order 1001 arrived broken. Can I have my money back?</p>
      </li>
      <li class="step">
        <p class="step-title">Looked up order 1001 <span class="pill">on</span></p>
        <p class="muted">Blue mug, $24.50</p>
      </li>
      <li class="step step-ask">
        <p class="step-title">Refund $24.50 <span class="pill pill-wait">ask: waits for a person</span></p>
        <ul class="ticks">
          <li><Tick />The customer reported a problem</li>
          <li><Tick />It wasn’t refunded before</li>
          <li><Tick />The amount is the full price</li>
        </ul>
        <p class="decision">Approved by Sam</p>
      </li>
      <li class="step step-done">
        <p class="step-title">Checked by the shop: done</p>
        <p class="muted">The refund is in the books.</p>
      </li>
    </ol>
  </figure>
)

export const Landing = ({ page }: { page: Page }) => {
  const talk = page.contactUrl ?? '#contact'
  return (
    <Layout page={page}>
      <section class="hero">
        <div class="wrap">
          <div class="hero-text">
            <p class="eyebrow">By invitation · early</p>
            <h1>Agents in your app that ask before they act</h1>
            <p class="lead">
              MultiPaaS runs an AI agent for your app. It works with your tools, a person approves what matters, and your app
              confirms what was really done.
            </p>
            <p class="actions">
              {page.email
                ? <a class="button" href="/account">Your account</a>
                : <a class="button" href={talk}>Talk to us</a>}
              <a class="button button-quiet" href="#how">See how it works</a>
            </p>
            <p class="muted small">So far it runs demos with made-up data.</p>
          </div>
          <RunPicture />
        </div>
      </section>

      <section class="band" aria-labelledby="problem">
        <div class="wrap split">
          <h2 id="problem">An agent that can act can also act wrongly</h2>
          <div>
            <p>
              A chatbot that only talks is easy to add. One that refunds an order or changes a record is harder. A model can
              misread a message, follow text that a stranger wrote, try the same thing twice, or say it finished when it didn’t.
            </p>
            <p>
              Instructions alone don’t stop this. MultiPaaS puts rules around the model, in code: what it may use, when a person
              decides, and how much it may cost.
            </p>
          </div>
        </div>
      </section>

      <section class="section" id="how" aria-labelledby="how-title">
        <div class="wrap">
          <h2 id="how-title">How it works</h2>
          <ol class="flow">
            {STEPS.map(([title, text]) => (
              <li>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section class="band" aria-labelledby="get">
        <div class="wrap">
          <h2 id="get">What you get</h2>
          <ul class="features">
            {FEATURES.map(([title, text]) => (
              <li>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section class="section" aria-labelledby="who">
        <div class="wrap">
          <h2 id="who">Who it’s for</h2>
          <div class="two">
            <div class="card">
              <h3>A business without technical staff</h3>
              <p>We run your node, look after it and install updates. Changes to your agents go through us.</p>
            </div>
            <div class="card">
              <h3>A team with developers</h3>
              <p>
                Use it as a service from any language, with packages for Python and Node. A Python app can also run the engine
                inside itself. If you host it, you install updates and fix what breaks, with our help if you pay for it.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section class="band" aria-labelledby="code">
        <div class="wrap">
          <h2 id="code">A short taste of the code</h2>
          <p class="section-lead">Start a run, show a person what waits, and send their answer.</p>
          <div class="stack">
            <Code title="Node" code={NODE_SAMPLE} />
            <Code title="Python" code={PYTHON_SAMPLE} />
          </div>
          <p><a href="/guide">Read the getting started guide</a></p>
        </div>
      </section>

      <section class="section" id="plans" aria-labelledby="plans-title">
        <div class="wrap">
          <h2 id="plans-title">Plans</h2>
          <ExamplePrices />
          <PlanCards />
          <p class="muted">You can ask for a node before you pay. A person first checks that we can do it.</p>
        </div>
      </section>

      <section class="band" id="questions" aria-labelledby="questions-title">
        <div class="wrap narrow">
          <h2 id="questions-title">Questions and answers</h2>
          <div class="faq">
            <details>
              <summary>Is it open now?</summary>
              <p>No. You need an invitation, and it’s early. So far it runs demos with made-up data.</p>
            </details>
            <details>
              <summary>Can I see it working?</summary>
              <p>Ask us. We can show you the demo shop: a customer asks for a refund, a person approves it, and the shop checks it.</p>
            </details>
            <details>
              <summary>Who sees my data?</summary>
              <p>
                <b>The model provider sees what the agent sends it.</b> That includes the person’s message, the agent’s
                instructions and what your tools return. You agree which companies see your data.
              </p>
              <p>
                Your node has its own database, which keeps the runs, including messages and tool results. If we run your node,
                we and the hosting companies we use can reach that data.
              </p>
            </details>
            <details>
              <summary>Which models does it use?</summary>
              <p>
                We choose one with you for your node. By default, models are reached through Hugging Face. There is also a mock
                model that costs nothing, for trying things out.
              </p>
            </details>
            <details>
              <summary>Do you store card numbers?</summary>
              <p>No. Stripe’s page takes the card, so the number doesn’t reach us.</p>
            </details>
            <details>
              <summary>What if the agent is wrong?</summary>
              <p>
                It can be. That’s why a change can need a person, your app can refuse it, and your app can check the result. The
                words of an answer can still be wrong, so try your own agent with real questions before you rely on it.
              </p>
            </details>
            <details>
              <summary>What does it not do?</summary>
              <ul>
                <li>Answers don’t stream word by word.</li>
                <li>It has no built-in document search. Your app can offer its own search as a tool.</li>
                <li>It has no screens for your users. Approvals appear in your app, which you build.</li>
                <li>Nodes aren’t created automatically. A person sets each one up.</li>
                <li>It can’t protect you from your own code, such as a tool that changes data but says it only reads.</li>
              </ul>
            </details>
          </div>
        </div>
      </section>

      <section class="section" id="contact" aria-labelledby="contact-title">
        <div class="wrap">
          <div class="contact">
            <h2 id="contact-title">Talk to us</h2>
            {page.contactUrl ? (
              <>
                <p>Tell us about your app and what an agent should do in it.</p>
                <p><a class="button" href={page.contactUrl}>Contact us</a></p>
              </>
            ) : (
              <p>Contact isn’t set up on this copy of the site yet. If you have an invitation, ask the person who sent it.</p>
            )}
          </div>
        </div>
      </section>
    </Layout>
  )
}

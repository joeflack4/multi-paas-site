// The code and facts here are from the MultiPaaS repo at commit 74a77c5: README.md, docs/api.md, docs/packages.md,
// packages/python, packages/node and examples/shop. Check this page again when the packages change.
import { Layout } from './layout.js'
import type { Page } from './types.js'
import { Code, Notice } from './ui.js'

const SECTIONS = [
  ['need', 'What you need'],
  ['keys', 'The two keys'],
  ['install', 'Install'],
  ['agents', 'Describe your agent'],
  ['tools', 'Offer your tools'],
  ['run', 'Start a run and handle an approval'],
  ['mock', 'Try it with the mock model'],
  ['real', 'Before real data'],
] as const

const Section = ({ id, children }: { id: (typeof SECTIONS)[number][0]; children?: unknown }) => {
  const at = SECTIONS.findIndex(([key]) => key === id)
  return (
    <section id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}><span class="num">{at + 1}</span> {SECTIONS[at]![1]}</h2>
      {children as any}
    </section>
  )
}

const AGENTS_FILE = `{
  "agents": {
    "support": {
      "version": "1",
      "instructions": "You work for a small shop's support desk. Look the order up, and refund it if it arrived damaged and hasn't been refunded yet. Take every fact from the tools.",
      "tools": [
        {
          "name": "find_order",
          "title": "Look up an order",
          "description": "Look up an order by its number.",
          "changes": false,
          "mode": "on",
          "parameters": {
            "type": "object",
            "properties": { "order": { "type": "string", "pattern": "^[0-9]{4}$" } },
            "required": ["order"],
            "additionalProperties": false
          }
        },
        {
          "name": "refund_order",
          "title": "Refund an order",
          "description": "Refund an order's full price.",
          "changes": true,
          "mode": "ask",
          "evidence": true,
          "parameters": {
            "type": "object",
            "properties": {
              "order": { "type": "string", "pattern": "^[0-9]{4}$" },
              "amount": { "type": "number" }
            },
            "required": ["order", "amount"],
            "additionalProperties": false
          }
        }
      ],
      "outcomes": ["done", "handed_over"],
      "success": ["done"],
      "check": true,
      "mock": {
        "steps": [
          { "tool": "find_order", "arguments": { "order": "1001" } },
          { "tool": "refund_order", "arguments": { "order": "1001", "amount": 24.5 } }
        ],
        "outcome": "done",
        "answer": "We've refunded your blue mug. Sorry that it arrived broken."
      }
    }
  }
}`

const PYTHON_TOOLS = `from multipaas import Refused, Tools, postgres_once

tools = Tools("my-client", pass_key, postgres_once(pool))

@tools.read("find_order")
def find_order(arguments, context):          # A plain function runs in a thread
    ...

@tools.change("refund_order")
async def refund_order(arguments, context):
    row = await context.db.fetchrow(
        "UPDATE orders SET refunded = price WHERE org_id = $1 AND number = $2 AND refunded = 0 RETURNING price",
        context.org, arguments.get("order"))
    if not row:
        raise Refused("There is no such order, or it was refunded already")
    return {"status": "refunded"}

@tools.evidence("refund_order")              # The facts, before a person is asked
def refund_facts(arguments, context):
    return [{"check": "The order exists", "ok": exists(context.org, arguments.get("order")), "detail": ""}]

@tools.check                                 # Was this run's work really done?
def check(arguments, context):
    return {"confirmed": refunded_by(context.org, context.run)}`

const PYTHON_ROUTE = `@app.post("/agent-tools/{tool}")
async def use_tool(tool: str, request: Request):
    status, answer = await tools.handle(tool, request.headers.get("authorization"), await request.body())
    return JSONResponse(answer, status)`

const NODE_TOOLS = `import express from 'express'
import { Refused, Tools, expressHandler, postgresOnce } from 'multipaas'

const tools = new Tools({ client: 'my-client', passKey: process.env.AGENTS_PASS_KEY!, once: postgresOnce(pool) })
  .read('find_order', async ({ order }, { org }) => findOrder(org, order))
  .change('refund_order', async ({ order }, { org }, db) => {
    const { rowCount } = await db.query('UPDATE orders SET refunded = price WHERE org = $1 AND id = $2 AND refunded = 0', [org, order])
    if (!rowCount) throw new Refused('There is no such order, or it was refunded already')
    return { status: 'refunded' }
  })
  .evidence('refund_order', async ({ order }, { org }) => [{ check: 'The order exists', ok: await exists(org, order), detail: order }])
  .check(async (_, { org, run }) => ({ confirmed: await refundedBy(org, run) }))

// Before any express.json(): the body has to be read as it arrived
app.post('/agent-tools/:tool', express.raw({ type: '*/*', limit: '64kb' }), expressHandler(tools))`

const ONCE_TABLE = `CREATE TABLE IF NOT EXISTS multipaas_once (
    key text PRIMARY KEY,  -- From the pass
    answer text,           -- Empty: started, and not known to have ended
    made_at timestamptz NOT NULL DEFAULT now()
);`

const PYTHON_RUN = `from multipaas import Client

client = Client("https://agents.example.com", app_key)
run = client.start(org, request_id=form_id, agent="support", user_id=user, message=message, wait=20)

if run.status == "waiting_for_approval":
    show(run.approval.title, run.approval.arguments, run.approval.evidence)
    # Later, when a person has decided. Check first that they may
    run = client.decide(org, run.id, approval_id=run.approval.id, approve=True, by=user, wait=20)`

const NODE_RUN = `import { Client } from 'multipaas'

const client = new Client({ url: process.env.AGENTS_URL!, appKey: process.env.AGENTS_APP_KEY! })

// org and user come from your own sign-in, never from the browser
let run = await client.start(org, { requestId, agent: 'support', userId, message, wait: 20 })
if (run.approval) {
  // Show run.approval.title, .arguments and .evidence to a person who may decide
  run = await client.decide(org, run.id, { approvalId: run.approval.id, approve: true, by: userId, wait: 20 })
}`

const ENGINE_MOCK = `from multipaas import Tools, memory_once
from multipaas.engine import Engine

tools = Tools(once=memory_once())            # For development only
...                                          # Register your functions, as in step 5

async with Engine("agents.json", tools, model="mock") as engine:
    run = await engine.start(org, request_id=form_id, agent="support", user_id=user, message=message, wait=20)`

export const Guide = ({ page }: { page: Page }) => (
  <Layout page={page} title="Getting started" description="Connect your app to MultiPaaS: keys, tools, a first run and an approval.">
    <div class="wrap guide">
      <header class="page-head">
        <h1>Getting started</h1>
        <p class="lead">Connect your app, offer it a tool, and approve your first action.</p>
      </header>
      <nav class="toc" aria-label="On this page">
        <ol>
          {SECTIONS.map(([id, title]) => <li><a href={`#${id}`}>{title}</a></li>)}
        </ol>
      </nav>
      <article>
        <Section id="need">
          <ul>
            <li>An invitation, and a node: your own copy of MultiPaaS. <a href="/#contact">Talk to us</a> first.</li>
            <li>An app with a server. The packages need Python 3.11 or later, or Node 22.1 or later. Other languages can call the service over HTTP.</li>
            <li>Data that your app can read and change through functions that you write.</li>
          </ul>
          <p>
            A Python app can also run the engine inside itself, with no node and no second service. You then need your own
            model key and database.
          </p>
        </Section>

        <Section id="keys">
          <p>Your app and your node each prove who they are with a secret key.</p>
          <dl class="keys">
            <div class="card">
              <dt>App key</dt>
              <dd><b>Your app → your node.</b> Your server sends it with each request, together with the company the request is for.</dd>
            </div>
            <div class="card">
              <dt>Pass key</dt>
              <dd><b>Your node → your app.</b> The node uses it to sign a short-lived pass for each tool call, which proves that the request comes from your node.</dd>
            </div>
          </dl>
          <Notice tone="warn" title="Both stay on the server">
            <p>Never put a key in a browser, a mobile app or your code repository. The two keys must be different, with at least 32 characters each.</p>
          </Notice>
          <p>With the engine inside your app, there is no app key or pass key.</p>
        </Section>

        <Section id="install">
          <p>
            <b>The packages aren’t published.</b> You get them from us: <code>pip install multipaas</code> or{' '}
            <code>npm install multipaas</code> alone won’t give you ours. With the copy from us:
          </p>
          <Code title="Python" code={`pip install ./packages/python
pip install "./packages/python[engine]"   # With the engine`} />
          <Code title="Node" code={`cd packages/node && npm ci && npm pack       # makes multipaas-0.1.0.tgz
cd ~/your-app && npm install /path/to/multipaas-0.1.0.tgz`} />
          <p>The version is 0.x, so things may still change.</p>
        </Section>

        <Section id="agents">
          <p>
            A short file says what each agent does, which tools it has, and the rules for them. If we run your node, we put the
            file on it for you. This is the demo shop’s, shortened:
          </p>
          <Code title="agents.json" code={AGENTS_FILE} />
          <ul>
            <li><code>mode</code>: <b>on</b>, <b>ask</b> (a person approves each use) or <b>off</b>.</li>
            <li><code>changes</code>: whether the tool changes anything.</li>
            <li><code>evidence</code>: ask your app for the facts before each use.</li>
            <li><code>check</code>: ask your app whether the work was done before a success is accepted.</li>
            <li><code>mock</code>: what the mock model does.</li>
          </ul>
        </Section>

        <Section id="tools">
          <p>
            A tool is a function in your app. Take the company and user from the context, which comes from the signed pass.
            <b> Never take them from the arguments:</b> the model wrote those.
          </p>
          <h3>Python</h3>
          <Code title="Python: the tools" code={PYTHON_TOOLS} />
          <p>Then one route, in any framework. This one is for FastAPI:</p>
          <Code title="Python: the route" code={PYTHON_ROUTE} />
          <h3>Node</h3>
          <Code title="Node: the tools and route" code={NODE_TOOLS} />
          <h3>Never make a change twice</h3>
          <p>
            <code>postgres_once</code> and <code>postgresOnce</code> save each change with its answer, so a repeat gets the
            first answer. They need this table in the database that your changes are in:
          </p>
          <Code title="SQL" code={ONCE_TABLE} />
          <ul>
            <li>Mark a tool that changes anything as a change. Only a change is protected.</li>
            <li>Say no with <code>Refused</code> only if nothing was changed.</li>
            <li>Limit the size of requests to the tool route in your server too.</li>
          </ul>
        </Section>

        <Section id="run">
          <p>
            Your server starts a run. Make one request id for each thing the user asks: the same id gives the same run. If the
            run waits for approval, show the facts to someone who may decide, then send their answer.
          </p>
          <Code title="Python: a run" code={PYTHON_RUN} />
          <Code title="Node: a run" code={NODE_RUN} />
          <table>
            <caption>What a run’s status means</caption>
            <thead><tr><th scope="col">Status</th><th scope="col">Means</th></tr></thead>
            <tbody>
              <tr><td><code>running</code></td><td>It’s working. Ask again.</td></tr>
              <tr><td><code>waiting_for_approval</code></td><td>A person has to decide.</td></tr>
              <tr><td><code>done</code></td><td>It ended with an outcome and an answer. The outcome can be that it couldn’t do the work.</td></tr>
              <tr><td><code>failed</code>, <code>stopped</code></td><td>The reason says why. A change may have been made before that.</td></tr>
            </tbody>
          </table>
        </Section>

        <Section id="mock">
          <p>
            The mock model follows the steps in your agents file and costs nothing. With a node, ask us to start yours with the
            mock model, then run step 6.
          </p>
          <p>With the Python engine inside your app, you can try it on your own computer:</p>
          <Code title="Python: the engine with the mock model" code={ENGINE_MOCK} />
          <p>Runs are kept in memory here, and lost at a restart.</p>
        </Section>

        <Section id="real">
          <ul class="checklist">
            <li>The company and user come from your own sign-in, and you check who may approve.</li>
            <li>Every tool checks its arguments, and each one is rightly marked as read or change.</li>
            <li>Changes use a database for “once”, not the in-memory one.</li>
            <li>Addresses use https, and keys are secret and different.</li>
            <li>A spending limit is also set at the model provider.</li>
            <li>You have agreed which companies see your data, including the model provider.</li>
            <li>The database with the runs is protected and backed up: it holds messages and tool results.</li>
            <li>No message text or personal details go into your logs.</li>
            <li>You tried the agent with your own questions, fair and unfair.</li>
          </ul>
        </Section>
      </article>
    </div>
  </Layout>
)

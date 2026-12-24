import { Layout } from './layout.js'
import { DATA_LOCATION, EXPECTED_USE, SENSITIVE_DATA, type FormErrors, type NodeRequestView, type NodeStatus, type Page } from './types.js'
import { Field, FormError, Notice, fieldAttrs, formatDate } from './ui.js'

export const STATUS: Record<NodeStatus, { label: string; tone: 'wait' | 'good' | 'bad' }> = {
  received: { label: 'Received', tone: 'wait' },
  in_review: { label: 'Being read', tone: 'wait' },
  needs_customer: { label: 'We need something from you', tone: 'wait' },
  setting_up: { label: 'Being set up', tone: 'wait' },
  ready: { label: 'Ready', tone: 'good' },
  declined: { label: 'Declined', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'bad' },
}

const BY_HAND = 'A person reads your request and sets up the node by hand. Nothing is created automatically.'

const Options = ({ from, chosen }: { from: Record<string, string>; chosen?: string }) => (
  <>
    {Object.entries(from).map(([value, label]) => <option value={value} selected={value === chosen}>{label}</option>)}
  </>
)

export const NewNode = ({ page, formId, errors, values }: { page: Page; formId: string; errors: FormErrors; values: Record<string, string | undefined> }) => (
  <Layout page={page} title="Ask for a node">
    <div class="wrap form-page wide">
      <h1>Ask for a node</h1>
      <p class="lead">A node is your own copy of MultiPaaS, with its own database and keys. {BY_HAND}</p>
      <Notice tone="warn" title="Don’t write secrets or personal data here">
        <p>No passwords, keys, or people’s personal data.</p>
      </Notice>
      <form class="card form" method="post" action="/nodes">
        <FormError errors={errors} />
        <input type="hidden" name="form_id" value={formId} />
        <Field name="name" label="A name for your node" hint="Such as your app’s name. 2 to 60 characters." errors={errors}>
          <input type="text" required minlength={2} maxlength={60} value={values.name ?? ''} {...fieldAttrs('name', errors, true)} />
        </Field>
        <Field name="purpose" label="What should the agent do?" hint="Which app, what people ask for, and what it may change. 10 to 2000 characters." errors={errors}>
          <textarea rows={7} required minlength={10} maxlength={2000} {...fieldAttrs('purpose', errors, true)}>{values.purpose ?? ''}</textarea>
        </Field>
        <Field name="expected_use" label="How much do you expect to use it?" errors={errors}>
          <select required {...fieldAttrs('expected_use', errors)}>
            <Options from={EXPECTED_USE} chosen={values.expected_use} />
          </select>
        </Field>
        <Field name="data_location" label="Where should your data be?" hint="Tell us your need. We’ll say whether we can meet it." errors={errors}>
          <select required {...fieldAttrs('data_location', errors, true)}>
            <Options from={DATA_LOCATION} chosen={values.data_location} />
          </select>
        </Field>
        <Field name="sensitive_data" label="Will it use sensitive data?" errors={errors}>
          <select required {...fieldAttrs('sensitive_data', errors)}>
            {/* Nothing is chosen for them */}
            <option value="">Choose one</option>
            <Options from={SENSITIVE_DATA} chosen={values.sensitive_data} />
          </select>
        </Field>
        <button class="button" type="submit">Send request</button>
      </form>
    </div>
  </Layout>
)

const PROGRESS: [NodeStatus, string][] = [
  ['received', 'We have your request'],
  ['in_review', 'A person reads it'],
  ['setting_up', 'We set up your node'],
  ['ready', 'Your node is ready'],
]

const progress = (status: NodeStatus) => {
  if (status === 'cancelled') {
    return [
      { title: 'We have your request', state: 'Done', kind: 'done' },
      { title: 'This request was cancelled', state: 'Cancelled', kind: 'declined' },
      { title: 'Your node is ready', state: 'Not happening', kind: 'todo' },
    ]
  }
  if (status === 'declined') {
    return [
      { title: 'We have your request', state: 'Done', kind: 'done' },
      { title: 'A person read it', state: 'Done', kind: 'done' },
      { title: 'We can’t set up this node', state: 'Declined', kind: 'declined' },
      { title: 'Your node is ready', state: 'Not happening', kind: 'todo' },
    ]
  }
  const waiting = status === 'needs_customer'
  const at = PROGRESS.findIndex(([key]) => key === (waiting ? 'in_review' : status))
  return PROGRESS.map(([, title], i) =>
    i < at || status === 'ready' || i === 0 && at === 0
      ? { title, state: 'Done', kind: 'done' }
      : i === at ? { title, state: waiting ? 'Waiting for you' : 'Now', kind: 'now' } : { title, state: 'Not yet', kind: 'todo' })
}

const ENDED: NodeStatus[] = ['ready', 'declined', 'cancelled']

// The address comes from another service: never make a link of anything else
const isHttps = (url: string) => URL.canParse(url) && new URL(url).protocol === 'https:'

export const NodePage = ({ page, request }: { page: Page; request: NodeRequestView }) => (
  <Layout page={page} title={request.name}>
    <div class="wrap page narrow">
      <header class="page-head">
        <p><a href="/account">Back to your account</a></p>
        <h1>{request.name}</h1>
        <p class="status-line">
          <span class={`pill pill-${STATUS[request.status].tone}`}>{STATUS[request.status].label}</span>
          <span class="muted">Updated {formatDate(request.updatedAt)}</span>
        </p>
      </header>

      {request.status === 'declined' && (
        <Notice tone="bad" title="We declined this request">
          <p>{request.note ? 'Our note below says more.' : 'Talk to us if you want to know more.'} You can send a new request.</p>
          <p><a href="/nodes/new">Ask for a node</a></p>
        </Notice>
      )}

      {request.status === 'needs_customer' && (
        <Notice tone="warn" title="We need something from you">
          {request.note && <p class="user-text">{request.note}</p>}
          <p><a href={page.contactUrl ?? '/#contact'}>Talk to us</a></p>
        </Notice>
      )}

      {request.status === 'ready' && request.nodeUrl && isHttps(request.nodeUrl) && (
        <section class="card note" aria-labelledby="node">
          <h2 id="node">Your node</h2>
          <p class="user-text"><a href={request.nodeUrl} rel="noreferrer">{request.nodeUrl}</a></p>
          <p>The keys come separately, from a person.</p>
        </section>
      )}

      {request.note && request.status !== 'needs_customer' && (
        <section class="card note" aria-labelledby="note">
          <h2 id="note">Note from us</h2>
          <p class="user-text">{request.note}</p>
        </section>
      )}

      <section aria-labelledby="progress">
        <h2 id="progress">Progress</h2>
        <ol class="progress">
          {progress(request.status).map((step) => (
            <li class={`is-${step.kind}`} aria-current={step.kind === 'now' ? 'step' : undefined}>
              <span class="step-title">{step.title}</span>
              <span class="step-state">{step.state}</span>
            </li>
          ))}
        </ol>
        {!ENDED.includes(request.status) && <p class="muted">{BY_HAND}</p>}
      </section>

      <section class="card" aria-labelledby="asked">
        <h2 id="asked">What you asked</h2>
        <dl class="facts">
          <dt>Purpose</dt>
          <dd class="user-text">{request.purpose}</dd>
          <dt>Expected use</dt>
          <dd>{EXPECTED_USE[request.expectedUse]}</dd>
          <dt>Data location</dt>
          <dd>{DATA_LOCATION[request.dataLocation]}</dd>
          <dt>Sensitive data</dt>
          <dd>{SENSITIVE_DATA[request.sensitiveData]}</dd>
          <dt>Asked on</dt>
          <dd>{formatDate(request.createdAt)}</dd>
        </dl>
      </section>
    </div>
  </Layout>
)

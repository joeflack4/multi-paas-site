import { PRICES_ARE_EXAMPLES, findPlan } from '../plans.js'
import { Layout } from './layout.js'
import type { FormErrors, NodeRequestView, Page, PlanState } from './types.js'
import { ExamplePrices, Field, FormError, Notice, PlanCards, Price, fieldAttrs, formatDate } from './ui.js'
import { STATUS } from './nodes.js'

const PLAN_STATE = {
  none: 'No plan yet',
  pending: 'Waiting for confirmation',
  paid: 'Paid',
  problem: 'A payment failed',
}

const planDates = (plan: PlanState) =>
  plan.endsAt
    ? `Cancelled. It runs until ${formatDate(plan.endsAt)}.`
    : plan.renewsAt && plan.state === 'paid'
      ? `Renews on ${formatDate(plan.renewsAt)}.`
      : null

const PlanSummary = ({ plan }: { plan: PlanState }) => {
  const chosen = plan.state === 'none' ? undefined : findPlan(plan.planId)
  const dates = planDates(plan)
  return (
    <>
      <p class="plan-line">
        <b>{chosen ? chosen.name : 'No plan'}</b>
        <span class={`pill pill-${plan.state === 'paid' ? 'good' : plan.state === 'problem' ? 'bad' : 'wait'}`}>{PLAN_STATE[plan.state]}</span>
      </p>
      {chosen && <Price plan={chosen} />}
      {dates && plan.state !== 'none' && <p class="muted">{dates}</p>}
    </>
  )
}

export const Overview = ({ page, plan, requests }: { page: Page; plan: PlanState; requests: NodeRequestView[] }) => {
  const steps = [
    {
      title: 'Choose a plan',
      text: 'You can also ask for a node first.',
      href: '/account/plan',
      link: plan.state === 'none' ? 'See the plans' : 'Your plan',
      state: { none: 'To do', pending: 'Waiting', paid: 'Done', problem: 'Needs you' }[plan.state],
    },
    {
      title: 'Ask for a node',
      text: 'Your own copy of MultiPaaS. A person sets it up.',
      href: '/nodes/new',
      link: requests.length ? 'Ask for another' : 'Ask for a node',
      state: requests.length ? 'Done' : 'To do',
    },
    {
      title: 'Read the guide',
      text: 'How your app talks to your node.',
      href: '/guide',
      link: 'Open the guide',
      state: 'Any time',
    },
  ]
  return (
    <Layout page={page} title="Your account">
      <div class="wrap page">
        <header class="page-head">
          <h1>Your account</h1>
          <p class="muted">Signed in as {page.email}</p>
        </header>

        <section aria-labelledby="first">
          <h2 id="first">First steps</h2>
          <ol class="first-steps">
            {steps.map((step) => (
              <li class="card">
                <p class={`pill ${step.state === 'Done' ? 'pill-good' : step.state === 'Any time' ? '' : 'pill-wait'}`}>{step.state}</p>
                <h3>{step.title}</h3>
                <p class="muted">{step.text}</p>
                <a class="more" href={step.href}>{step.link}</a>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="plan">
          <h2 id="plan">Your plan</h2>
          <div class="card">
            <PlanSummary plan={plan} />
            {PRICES_ARE_EXAMPLES && plan.state !== 'none' && <ExamplePrices />}
            <a class="more" href="/account/plan">{plan.state === 'none' ? 'Choose a plan' : 'Manage your plan'}</a>
          </div>
        </section>

        <section aria-labelledby="requests">
          <h2 id="requests">Your requests</h2>
          {requests.length ? (
            <ul class="requests">
              {requests.map((request) => (
                <li class="card">
                  <div>
                    <h3><a href={`/nodes/${request.id}`}>{request.name}</a></h3>
                    <p class="muted">Asked on {formatDate(request.createdAt)}</p>
                  </div>
                  <p class={`pill pill-${STATUS[request.status].tone}`}>{STATUS[request.status].label}</p>
                </li>
              ))}
            </ul>
          ) : (
            <div class="card empty">
              <p>You haven’t asked for a node yet.</p>
              <p><a class="button" href="/nodes/new">Ask for a node</a></p>
            </div>
          )}
        </section>

        <section aria-labelledby="delete">
          <h2 id="delete">Delete your account</h2>
          <a class="more" href="/account/delete">Delete your account</a>
        </section>
      </div>
    </Layout>
  )
}

export const DeleteAccount = ({ page, errors, hasPlan, hasNode, byMail }: { page: Page; errors: FormErrors; hasPlan: boolean; hasNode: boolean; byMail: boolean }) => {
  const writeToUs = <a href={page.contactUrl ?? '/#contact'}>Write to us</a>
  return (
    <Layout page={page} title="Delete your account">
      <div class="wrap form-page">
        <h1>Delete your account</h1>
        {byMail ? (
          <>
            <p>Please write to us to delete your account.</p>
            <p>{writeToUs}</p>
          </>
        ) : (
          <>
            <p>This deletes:</p>
            <ul>
              <li>your email address</li>
              <li>your password</li>
              <li>your sign-ins, on every device</li>
              <li>your node requests</li>
            </ul>
            <p><strong>It can’t be undone.</strong></p>
            {hasPlan && <Notice tone="warn"><p>Your plan ends now. We don’t refund automatically.</p></Notice>}
            {hasNode && (
              <Notice tone="warn">
                <p>This doesn’t switch off a node that we set up for you. {writeToUs} about that.</p>
              </Notice>
            )}
            <form class="card form" method="post" action="/account/delete">
              <FormError errors={errors} />
              <Field name="password" label="Your password" errors={errors}>
                <input type="password" autocomplete="current-password" required maxlength={128} {...fieldAttrs('password', errors)} />
              </Field>
              <button class="button button-bad" type="submit">Delete my account</button>
            </form>
          </>
        )}
        <p><a class="more" href="/account">Back to your account</a></p>
      </div>
    </Layout>
  )
}

export const AccountDeleted = ({ page }: { page: Page }) => (
  <Layout page={page} title="Your account is deleted">
    <div class="wrap form-page">
      <h1>Your account is deleted</h1>
      <p>You’re signed out, and your email can’t be used to sign in any more.</p>
      <p class="muted">
        What you wrote can stay in the database’s history for up to 6 hours. The server’s log of your visits goes after 30 days.{' '}
        <a href="/privacy">Privacy</a>
      </p>
      <p><a class="button" href="/">Go to the start page</a></p>
    </div>
  </Layout>
)

export const Plans = ({ page, plan, notice }: { page: Page; plan: PlanState; notice?: 'returned' | 'cancelled' | null }) => (
  <Layout page={page} title="Your plan">
    <div class="wrap page">
      <header class="page-head">
        <h1>{plan.state === 'none' ? 'Choose a plan' : 'Your plan'}</h1>
      </header>

      {(notice === 'returned' || plan.state === 'pending') && plan.state !== 'paid' && plan.state !== 'problem' && (
        <Notice title="Waiting for confirmation">
          <p>
            We’re waiting for the payment company to confirm your payment. Coming back to this page doesn’t confirm it.{' '}
            <a href="/account/plan?from=checkout">Look again</a>
          </p>
          {plan.state === 'pending' && <p>If your card was declined, you can choose a plan again.</p>}
        </Notice>
      )}
      {notice === 'cancelled' && (
        <Notice title="You left the payment page">
          <p>Nothing was changed. You can choose a plan whenever you like.</p>
        </Notice>
      )}
      {plan.state === 'problem' && (
        <Notice tone="bad" title="A payment failed">
          <p>Open “Manage” to check your payment details.</p>
        </Notice>
      )}

      <ExamplePrices />

      {plan.state !== 'none' && (
        <div class="card present">
          <h2>Your present plan</h2>
          <PlanSummary plan={plan} />
          <form method="post" action="/account/portal">
            <button class="button" type="submit">Manage</button>
          </form>
          <p class="muted small">Use “Manage” to cancel, or to change how you pay. To switch plans, talk to us.</p>
        </div>
      )}
      {/* A first payment that didn't go through can be tried again */}
      {(plan.state === 'none' || plan.state === 'pending') && (
        <PlanCards
          action={(option) =>
            option.usdPerMonth === null ? (
              <a class="button button-quiet" href={page.contactUrl ?? '/#contact'}>Talk to us</a>
            ) : (
              <form method="post" action="/account/checkout">
                <input type="hidden" name="plan" value={option.id} />
                <button class="button" type="submit">Choose {option.name}</button>
              </form>
            )
          }
        />
      )}
      <p class="muted">A node request doesn’t need a paid plan. <a href="/nodes/new">Ask for a node</a></p>
    </div>
  </Layout>
)

const StandInNote = () => (
  <div class="standin-banner">
    <p><b>This is a stand-in, not a payment page.</b></p>
    <p>It has no card fields. Don’t type card details anywhere here. Nothing is charged.</p>
  </div>
)

export const StandInCheckout = ({ page, planId, checkoutId }: { page: Page; planId: NonNullable<PlanState['planId']>; checkoutId: string }) => {
  const plan = findPlan(planId)
  return (
    <Layout page={page} title="Stand-in checkout">
      <div class="wrap form-page">
        <h1>Stand-in checkout</h1>
        <div class="standin">
          <StandInNote />
          {plan && (
            <>
              <h2>{plan.name} plan</h2>
              <Price plan={plan} />
              <ExamplePrices />
            </>
          )}
          <form class="actions" method="post" action={`/standin/checkout/${encodeURIComponent(checkoutId)}`}>
            <button class="button" type="submit" name="answer" value="pay">Pretend to pay</button>
            <button class="button button-quiet" type="submit" name="answer" value="cancel">Cancel</button>
          </form>
        </div>
      </div>
    </Layout>
  )
}

export const StandInPortal = ({ page, plan }: { page: Page; plan: PlanState }) => (
  <Layout page={page} title="Stand-in plan settings">
    <div class="wrap form-page">
      <h1>Stand-in plan settings</h1>
      <div class="standin">
        <StandInNote />
        <PlanSummary plan={plan} />
        <ExamplePrices />
        <form class="actions" method="post" action="/standin/portal">
          {plan.endsAt
            ? <button class="button" type="submit" name="answer" value="resume">Keep the plan</button>
            : <button class="button" type="submit" name="answer" value="cancel">Cancel the plan</button>}
          <button class="button button-quiet" type="submit" name="answer" value="fail">Pretend a payment fails</button>
        </form>
        <p><a href="/account/plan">Back to your plan</a></p>
      </div>
    </div>
  </Layout>
)

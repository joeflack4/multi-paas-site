import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Child } from 'hono/jsx'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createAuth, PASSWORD_MAX, PASSWORD_MIN, TooBusy } from './auth.js'
import type { Config } from './config.js'
import { createControlLink, type ControlLink } from './control/link.js'
import type { Pool } from './db.js'
import { deleteAccount } from './deletion.js'
import { claimInvite, findInvite, releaseInvite } from './invites.js'
import { createKnownSignIns, createLimiter, LIMITS, type Rule } from './limits.js'
import { createNodeRequests } from './nodes.js'
import { planStateFor } from './payments/plan.js'
import type { Standin } from './payments/standin.js'
import { CheckoutBusy, type Payments } from './payments/types.js'
import { BadWebhook, handleWebhook } from './payments/webhook.js'
import { findPlan } from './plans.js'
import { cleanUp, contact } from './retention.js'
import { clientAddress, originCheck, securityHeaders, WEBHOOK_PATH } from './security.js'
import { AccountDeleted, DeleteAccount, Overview, Plans, StandInCheckout, StandInPortal } from './views/account.js'
import { SignIn, SignUp } from './views/auth.js'
import { Guide } from './views/guide.js'
import { Landing } from './views/landing.js'
import { NewNode, NodePage } from './views/nodes.js'
import { Problem } from './views/problem.js'
import { Privacy } from './views/privacy.js'
import type { FormErrors, Page } from './views/types.js'

export interface Deps {
  config: Config
  pool: Pool
  payments: Payments
  log?: (line: string) => void
  /** The link to MultiPaaS Control, when the server also runs its timer */
  link?: ControlLink
}

type User = { id: string; email: string }
type Env = { Variables: { user: User | null } }
type C = Context<Env>

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url))

// Logs name only these shapes, so that no id, token or typed text reaches them
const ROUTES = [
  '/', '/guide', '/privacy', '/sign-in', '/sign-up', '/sign-up/open', '/sign-out', '/account', '/account/plan', '/account/checkout',
  '/account/portal', '/account/delete', '/nodes/new', '/nodes', '/standin/portal', '/api/health', '/robots.txt', '/favicon.svg',
  WEBHOOK_PATH, '/api/clean-up',
]
const routeName = (path: string) => {
  if (ROUTES.includes(path)) return path
  if (/^\/nodes\/[^/]+$/.test(path)) return '/nodes/:id'
  if (/^\/standin\/checkout\/[^/]+$/.test(path)) return '/standin/checkout/:id'
  return path.startsWith('/static/') ? '/static/*' : 'other'
}

export function createApp({ config, pool, payments, log = console.log, link = createControlLink(pool, config, log) }: Deps) {
  const app = new Hono<Env>()
  const auth = createAuth(pool, config)
  const nodes = createNodeRequests(pool, payments.mode)
  const hit = createLimiter(pool, config.authSecret)
  const known = createKnownSignIns(pool, config.authSecret)

  const pageFor = (c: C): Page => ({
    email: c.get('user')?.email ?? null,
    path: c.req.path,
    payments: payments.mode,
    contactUrl: config.contactUrl,
  })

  const send = async (c: C, view: Child, status: ContentfulStatusCode = 200) =>
    c.html(`<!doctype html>${await view!.toString()}`, status)

  const problem = (c: C, status: ContentfulStatusCode, title: string, text: string) =>
    send(c, <Problem page={pageFor(c)} status={status} title={title} text={text} />, status)

  const notFound = (c: C) => problem(c, 404, 'Page not found', "There's nothing at this address.")

  const forward = (c: C, cookies: string[]) => {
    for (const cookie of cookies) c.header('Set-Cookie', cookie, { append: true })
  }

  async function currentUser(c: C) {
    const { user, cookies } = await auth.session(c.req.header('cookie'))
    forward(c, cookies)
    c.set('user', user)
    if (user && c.req.method === 'GET') await link.pageView()
    return user
  }

  /** The signed-in user, or the answer to send instead */
  async function signedIn(c: C) {
    return (await currentUser(c)) ?? c.redirect('/sign-in', 303)
  }

  async function limited(c: C, rule: Rule, ...who: string[]) {
    const wait = await hit(rule, ...who)
    if (!wait) return null
    c.header('Retry-After', String(wait))
    return problem(c, 429, 'Too many tries', 'Please wait a while, then try again.')
  }

  async function form(c: C) {
    const body: Record<string, unknown> = await c.req.parseBody().catch(() => ({}))
    return (name: string) => (typeof body[name] === 'string' ? (body[name] as string) : '')
  }

  app.use(async (c, next) => {
    const start = Date.now()
    await next()
    log(
      JSON.stringify({
        method: c.req.method,
        route: routeName(c.req.path),
        status: c.res.status,
        ms: Date.now() - start,
        // Only the kind of error: its message could hold what someone typed
        ...(c.error ? { error: c.error.name, code: (c.error as { code?: string }).code } : {}),
      }),
    )
  })
  app.use(securityHeaders(config))
  app.use(originCheck(config, (c) => problem(c, 403, 'Not allowed', 'Please send the form from this site.')))

  const tooLarge = (c: C) => problem(c, 413, 'Too much', "That's more than we accept.")
  const formLimit = bodyLimit({ maxSize: 64 * 1024, onError: tooLarge })
  const webhookLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge })
  app.use((c, next) => (c.req.path === WEBHOOK_PATH ? webhookLimit : formLimit)(c, next))

  app.notFound(async (c) => {
    if (c.req.method === 'GET') await currentUser(c).catch(() => null)
    return notFound(c)
  })
  app.onError((error, c) => {
    if (error instanceof CheckoutBusy) {
      return problem(c, 409, 'Please wait', 'Your payment page is already opening. Please wait a moment, then try again.')
    }
    if (error instanceof TooBusy) {
      c.header('Retry-After', '5')
      return problem(c, 503, 'Busy', 'Many people are signing in just now. Please try again in a moment.')
    }
    return problem(c, 500, 'Something went wrong', 'Please try again in a moment.')
  })

  app.get('/api/health', async (c) => {
    try {
      await pool.query('select 1')
      return c.json({ ok: true })
    } catch {
      return c.json({ ok: false }, 503)
    }
  })

  // Open to all: it does nothing when it isn't due, and tells nothing but when it last ran
  app.get('/api/clean-up', async (c) => {
    const at = await cleanUp(pool, log)
    const ok = at !== null && Date.now() - at.getTime() < 21 * 3600_000
    return c.json({ ok, at }, ok ? 200 : 503)
  })

  app.get('/robots.txt', (c) => c.text(`User-agent: *\n${config.searchEngines ? 'Allow' : 'Disallow'}: /\n`))
  app.get('/favicon.svg', serveStatic({ root: PUBLIC, path: 'favicon.svg' }))
  app.use(
    '/static/*',
    async (c, next) => (/(^|[/\\])\./.test(c.req.path) ? notFound(c) : next()),
    serveStatic({ root: PUBLIC, rewriteRequestPath: (path) => path.slice('/static'.length) }),
  )

  app.get('/', async (c) => {
    await currentUser(c)
    return send(c, <Landing page={pageFor(c)} />)
  })

  app.get('/guide', async (c) => {
    await currentUser(c)
    return send(c, <Guide page={pageFor(c)} />)
  })

  app.get('/privacy', async (c) => {
    await currentUser(c)
    return send(c, <Privacy page={pageFor(c)} />)
  })

  app.get('/sign-in', async (c) => {
    if (await currentUser(c)) return c.redirect('/account', 303)
    return send(c, <SignIn page={pageFor(c)} errors={{}} />)
  })

  app.post('/sign-in', async (c) => {
    await currentUser(c)
    const field = await form(c)
    const email = field('email').trim().toLowerCase().slice(0, 254)
    const password = field('password')
    const address = clientAddress(c, config.trustProxy)
    // In this order, so that one address that is stopped can't go on to use up an email's limit
    const stop =
      (await limited(c, LIMITS.signInAddress, address)) ??
      (await limited(c, LIMITS.signInPair, email, address)) ??
      // Others can use this one up, so it doesn't stop an address that the owner has used
      ((await known.has(email, address)) ? null : await limited(c, LIMITS.signInEmail, email))
    if (stop) return stop
    const signed =
      email && password && password.length <= PASSWORD_MAX ? await auth.signIn(email, password) : null
    if (!signed) {
      const errors = { form: 'Wrong email or password.' }
      return send(c, <SignIn page={pageFor(c)} errors={errors} email={email} />, 400)
    }
    await known.add(email, address)
    await contact(pool, signed.userId)
    forward(c, signed.cookies)
    return c.redirect('/account', 303)
  })

  app.get('/sign-up', async (c) => {
    if (await currentUser(c)) return c.redirect('/account', 303)
    return send(c, <SignUp page={pageFor(c)} errors={{}} invite={null} />)
  })

  /** The sign-up form for a good invitation, else the page that asks for the code */
  async function signUpPage(c: C, token: string, errors: Record<string, string> = {}) {
    const email = await findInvite(pool, token)
    if (email) {
      const status = Object.keys(errors).length ? 400 : 200
      return send(c, <SignUp page={pageFor(c)} errors={errors} invite={{ token, email }} />, status)
    }
    const form = errors.form ?? "This code can't be used. It may be incomplete, already used or too old."
    return send(c, <SignUp page={pageFor(c)} errors={{ form }} invite={null} />, 400)
  }

  // The token comes in the form, never in an address, which logs would keep
  app.post('/sign-up/open', async (c) => {
    if (await currentUser(c)) return c.redirect('/account', 303)
    const stop = await limited(c, LIMITS.openInvite, clientAddress(c, config.trustProxy))
    if (stop) return stop
    return signUpPage(c, (await form(c))('invite').trim())
  })

  app.post('/sign-up', async (c) => {
    await currentUser(c)
    const address = clientAddress(c, config.trustProxy)
    const stop = await limited(c, LIMITS.signUp, address)
    if (stop) return stop
    const field = await form(c)
    const token = field('invite')
    const password = field('password')
    const again = (errors: Record<string, string>) => signUpPage(c, token, errors)
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      return again({ password: `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.` })
    }
    // The email comes from the invitation, never from the form
    const email = await claimInvite(pool, token)
    if (!email) return again({ form: "This invitation can't be used." })
    let account: Awaited<ReturnType<typeof auth.signUp>>
    try {
      account = await auth.signUp(email, password)
    } catch (error) {
      await releaseInvite(pool, token)
      if (error instanceof TooBusy) throw error
      return again({ form: "We couldn't make the account. If you already have one, sign in." })
    }
    await known.add(email, address)
    forward(c, account.cookies)
    await contact(pool, account.userId)
    await link.customer(account.userId, payments.mode)
    return c.redirect('/account', 303)
  })

  app.post('/sign-out', async (c) => {
    forward(c, await auth.signOut(c.req.header('cookie')))
    return c.redirect('/', 303)
  })

  app.get('/account', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    await link.customer(user.id, payments.mode)
    await link.ask(user.id)
    const [plan, requests] = await Promise.all([planStateFor(pool, user.id, payments.mode), nodes.list(user.id)])
    return send(c, <Overview page={pageFor(c)} plan={plan} requests={requests} />)
  })

  app.get('/account/plan', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    const plan = await planStateFor(pool, user.id, payments.mode)
    // Coming back from paying proves nothing: only the saved state counts
    const from = c.req.query('from')
    const unconfirmed = plan.state === 'none' || plan.state === 'pending'
    const notice = from === 'cancelled' ? 'cancelled' : from === 'checkout' && unconfirmed ? 'returned' : null
    return send(c, <Plans page={pageFor(c)} plan={plan} notice={notice} />)
  })

  app.post('/account/checkout', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    const stop = await limited(c, LIMITS.billing, user.id)
    if (stop) return stop
    const plan = findPlan((await form(c))('plan'))
    if (!plan || plan.usdPerMonth === null) {
      return problem(c, 400, 'No such plan', "That plan can't be bought here.")
    }
    return c.redirect(await payments.startCheckout({ userId: user.id, email: user.email, plan }), 303)
  })

  app.post('/account/portal', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    const stop = await limited(c, LIMITS.billing, user.id)
    if (stop) return stop
    return c.redirect(await payments.portalUrl(user.id), 303)
  })

  async function deletePage(c: C, userId: string, errors: FormErrors = {}) {
    const [plan, requests] = await Promise.all([planStateFor(pool, userId, payments.mode), nodes.list(userId)])
    const view = (
      <DeleteAccount
        page={pageFor(c)}
        errors={errors}
        hasPlan={plan.state !== 'none'}
        hasNode={requests.some((request) => request.status === 'setting_up' || request.status === 'ready')}
        byMail={Boolean(config.control)}
      />
    )
    return send(c, view, errors.password ? 400 : 200)
  }

  app.get('/account/delete', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    return deletePage(c, user.id)
  })

  app.post('/account/delete', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    // Telling MultiPaaS Control about a deletion isn't built yet: issue 25. A person does it until then
    if (config.control) return problem(c, 503, 'Please write to us', 'Please write to us to delete your account.')
    const stop = await limited(c, LIMITS.deleteAccount, user.id)
    if (stop) return stop
    const password = (await form(c))('password')
    if (!(await auth.verifyPassword(c.req.header('cookie'), password))) {
      return deletePage(c, user.id, { password: 'Wrong password.' })
    }
    if (!(await deleteAccount({ pool, payments, limiter: hit, log }, user))) {
      const text = "We couldn't end your plan, so nothing was deleted. Please try again in a moment."
      return problem(c, 502, "Your account wasn't deleted", text)
    }
    forward(c, await auth.signOut(c.req.header('cookie')))
    c.set('user', null)
    return send(c, <AccountDeleted page={pageFor(c)} />)
  })

  app.get('/nodes/new', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    return send(c, <NewNode page={pageFor(c)} formId={randomUUID()} errors={{}} values={{}} />)
  })

  app.post('/nodes', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    const stop = await limited(c, LIMITS.nodes, user.id)
    if (stop) return stop
    const field = await form(c)
    const values = {
      form_id: field('form_id'),
      name: field('name'),
      purpose: field('purpose'),
      expected_use: field('expected_use'),
      data_location: field('data_location'),
      sensitive_data: field('sensitive_data'),
    }
    const result = await nodes.create(user.id, values)
    if ('id' in result) {
      await link.soon()
      return c.redirect(`/nodes/${result.id}`, 303)
    }
    const formId = result.errors.form ? randomUUID() : values.form_id
    return send(c, <NewNode page={pageFor(c)} formId={formId} errors={result.errors} values={values} />, 400)
  })

  app.get('/nodes/:id', async (c) => {
    const user = await signedIn(c)
    if (user instanceof Response) return user
    let request = await nodes.get(user.id, c.req.param('id'))
    if (request) {
      await link.ask(user.id, request.id)
      request = await nodes.get(user.id, request.id)
    }
    return request ? send(c, <NodePage page={pageFor(c)} request={request} />) : notFound(c)
  })

  if (payments.mode === 'standin') standinRoutes(payments as Standin)

  function standinRoutes(standin: Standin) {
    app.get('/standin/checkout/:id', async (c) => {
      const user = await signedIn(c)
      if (user instanceof Response) return user
      const checkoutId = c.req.param('id')
      const planId = await standin.checkoutPlan(user.id, checkoutId)
      if (!planId) return notFound(c)
      return send(c, <StandInCheckout page={pageFor(c)} planId={planId} checkoutId={checkoutId} />)
    })

    app.post('/standin/checkout/:id', async (c) => {
      const user = await signedIn(c)
      if (user instanceof Response) return user
      const answer = (await form(c))('answer')
      if (answer !== 'pay' && answer !== 'cancel') return notFound(c)
      if (!(await standin.answerCheckout(user.id, c.req.param('id'), answer))) return notFound(c)
      await link.soon()
      return c.redirect(`/account/plan?from=${answer === 'pay' ? 'checkout' : 'cancelled'}`, 303)
    })

    app.get('/standin/portal', async (c) => {
      const user = await signedIn(c)
      if (user instanceof Response) return user
      if (!(await standin.hasCustomer(user.id))) return notFound(c)
      const plan = await planStateFor(pool, user.id, 'standin')
      return send(c, <StandInPortal page={pageFor(c)} plan={plan} />)
    })

    app.post('/standin/portal', async (c) => {
      const user = await signedIn(c)
      if (user instanceof Response) return user
      const answer = (await form(c))('answer')
      if (answer !== 'cancel' && answer !== 'resume' && answer !== 'fail') return notFound(c)
      if (!(await standin.answerPortal(user.id, answer))) return notFound(c)
      await link.soon()
      return c.redirect('/account/plan', 303)
    })
  }

  app.post(WEBHOOK_PATH, async (c) => {
    const body = Buffer.from(await c.req.arrayBuffer())
    try {
      await handleWebhook(pool, payments, body, c.req.header('stripe-signature') ?? '')
    } catch (error) {
      if (!(error instanceof BadWebhook)) throw error
      // Only refused messages are counted, so a real one is never blocked
      const wait = await hit(LIMITS.badWebhook, clientAddress(c, config.trustProxy))
      if (wait) c.header('Retry-After', String(wait))
      return c.body(null, wait ? 429 : 400)
    }
    await link.soon()
    return c.body(null, 200)
  })

  return app
}

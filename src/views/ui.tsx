// Small parts that several pages share
import type { PropsWithChildren } from 'hono/jsx'
import type { FormErrors } from './types.js'
import { PLANS, PRICES_ARE_EXAMPLES, type Plan } from '../plans.js'

export const Mark = () => (
  <svg class="mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
    <rect x="2" y="2" width="12" height="12" rx="3.5" fill="currentColor" />
    <rect x="19" y="3" width="10" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="2.5" />
    <rect x="3" y="19" width="10" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="2.5" />
    <rect x="18" y="18" width="12" height="12" rx="6" fill="currentColor" />
  </svg>
)

export const Tick = () => (
  <svg class="tick" viewBox="0 0 16 16" width="16" height="16" role="img" aria-label="Yes:">
    <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
)

/** Whom to write to about their data */
export const WriteTo = ({ url }: { url: string | null }) => {
  if (!url) return <>the person who invited you</>
  const address = /^mailto:([^?]*)/i.exec(url)?.[1]
  return <a href={url}>{address || 'our contact page'}</a>
}

export const formatDate = (date: Date) =>
  date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })

const COMMENT = /(^|\s)(#|\/\/) .*$/

/** A code sample. copy.js adds a copy button to it */
export const Code = ({ title, code }: { title: string; code: string }) => (
  <figure class="code">
    <figcaption>{title}</figcaption>
    <pre tabindex={0} role="region" aria-label={`Code: ${title}`}>
      <code>
        {code.split('\n').map((line) => {
          const at = line.search(COMMENT)
          return at < 0 ? `${line}\n` : <>{line.slice(0, at)}<span class="comment">{line.slice(at)}</span>{'\n'}</>
        })}
      </code>
    </pre>
  </figure>
)

export const Notice = ({ tone = 'info', title, children }: PropsWithChildren<{ tone?: 'info' | 'warn' | 'bad' | 'good'; title?: string }>) => (
  <div class={`notice notice-${tone}`}>
    {title && <p class="notice-title">{title}</p>}
    {children}
  </div>
)

export const FormError = ({ errors }: { errors: FormErrors }) => {
  const count = Object.keys(errors).length
  if (!count) return null
  return (
    <div class="notice notice-bad" role="alert">
      <p>{errors.form ?? 'Please check the marked fields.'}</p>
    </div>
  )
}

/** The attributes that tie a control to its hint and error */
export const fieldAttrs = (name: string, errors: FormErrors, hint = false) => {
  const ids = [hint && `${name}-hint`, errors[name] && `${name}-error`].filter(Boolean).join(' ')
  return {
    id: name,
    name,
    'aria-describedby': ids || undefined,
    'aria-invalid': errors[name] ? ('true' as const) : undefined,
  }
}

export const Field = ({ name, label, hint, errors, children }: PropsWithChildren<{ name: string; label: string; hint?: string; errors: FormErrors }>) => (
  <div class="field">
    <label for={name}>{label}</label>
    {hint && <p class="hint" id={`${name}-hint`}>{hint}</p>}
    {children}
    {errors[name] && <p class="field-error" id={`${name}-error`}>{errors[name]}</p>}
  </div>
)

export const ExamplePrices = () =>
  PRICES_ARE_EXAMPLES ? (
    <p class="example-note">
      <strong>These are example prices.</strong> They can change before we open.
    </p>
  ) : null

/** Show ExamplePrices near every price */
export const Price = ({ plan }: { plan: Plan }) =>
  plan.usdPerMonth === null ? (
    <p class="price"><span class="amount">Agreed with you</span></p>
  ) : (
    <p class="price">
      <span class="amount">${plan.usdPerMonth}</span> a month
    </p>
  )

export const PlanCards = ({ action }: { action?: (plan: Plan) => unknown }) => (
  <ul class="plans">
    {PLANS.map((plan) => (
      <li class="card plan">
        <h3>{plan.name}</h3>
        <p class="muted">{plan.for}</p>
        <Price plan={plan} />
        <ul class="ticks">
          {plan.includes.map((item) => <li><Tick />{item}</li>)}
        </ul>
        {action?.(plan) as any}
      </li>
    ))}
  </ul>
)

import { Layout } from './layout.js'
import type { FormErrors, Page } from './types.js'
import { Field, FormError, fieldAttrs } from './ui.js'

export const SignIn = ({ page, errors, email }: { page: Page; errors: FormErrors; email?: string }) => (
  <Layout page={page} title="Sign in">
    <div class="wrap form-page">
      <h1>Sign in</h1>
      <form class="card form" method="post" action="/sign-in">
        <FormError errors={errors} />
        <Field name="email" label="Email" errors={errors}>
          <input type="email" autocomplete="username" required value={email ?? ''} {...fieldAttrs('email', errors)} />
        </Field>
        <Field name="password" label="Password" errors={errors}>
          <input type="password" autocomplete="current-password" required minlength={10} maxlength={128} {...fieldAttrs('password', errors)} />
        </Field>
        <button class="button" type="submit">Sign in</button>
      </form>
      <p class="muted">New here? Accounts are by invitation. <a href="/#contact">Talk to us</a>.</p>
    </div>
  </Layout>
)

export const SignUp = ({ page, errors, invite }: { page: Page; errors: FormErrors; invite: { token: string; email: string } | null }) => (
  // The script takes the token from after the # of the link. Not after an error: it would send it again
  <Layout page={page} title="Create your account" script={invite || errors.form ? undefined : '/static/invite.js'}>
    <div class="wrap form-page">
      {invite ? (
        <>
          <h1>Create your account</h1>
          <form class="card form" method="post" action="/sign-up">
            <FormError errors={errors} />
            <p class="invited">
              Your invitation is for <b>{invite.email}</b>
            </p>
            <input type="hidden" name="invite" value={invite.token} />
            <Field name="password" label="Choose a password" hint="At least 10 characters." errors={errors}>
              <input type="password" autocomplete="new-password" required minlength={10} maxlength={128} {...fieldAttrs('password', errors, true)} />
            </Field>
            <button class="button" type="submit">Create account</button>
          </form>
          <p class="muted">
            What we keep: your email, a scrambled password, and what you write in requests. If you choose a plan, we also keep
            which plan it is and whether it’s paid. Your email, requests and plan are also shown in our own private management
            app. <a href="/privacy">How we handle your data</a>
          </p>
        </>
      ) : (
        <>
          <h1>You need an invitation</h1>
          <form class="card form" method="post" action="/sign-up/open">
            <FormError errors={errors} />
            <p>Accounts are by invitation only. If you have one, paste its code here.</p>
            <Field name="invite" label="Invitation code" errors={errors}>
              <input type="text" autocomplete="off" spellcheck={false} required {...fieldAttrs('invite', errors)} />
            </Field>
            <button class="button" type="submit">Continue</button>
          </form>
          <p class="muted">
            No code? <a href="/#contact">Talk to us</a>. Have an account? <a href="/sign-in">Sign in</a>.
          </p>
        </>
      )}
    </div>
  </Layout>
)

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
  <Layout page={page} title="Create your account">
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
            app.
          </p>
        </>
      ) : (
        <>
          <h1>You need an invitation</h1>
          <div class="card form">
            <FormError errors={errors} />
            <p>
              This link has no valid invitation. It may be incomplete, already used or too old. Accounts are by invitation
              only.
            </p>
            <p class="actions">
              <a class="button" href="/#contact">Talk to us</a>
              <a class="button button-quiet" href="/sign-in">Sign in</a>
            </p>
          </div>
        </>
      )}
    </div>
  </Layout>
)

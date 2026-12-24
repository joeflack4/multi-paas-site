// The shell of every page: head, header, the payments bar, main and footer. The server adds the doctype
import type { PropsWithChildren } from 'hono/jsx'
import type { Page } from './types.js'
import { Mark } from './ui.js'

const BAR = {
  standin: 'Payments are a stand-in here. No card is needed and nothing is charged.',
  test: 'Test payments. No real money moves.',
  live: null,
}

const NavLink = ({ page, href, children }: PropsWithChildren<{ page: Page; href: string }>) => (
  <li>
    <a href={href} aria-current={page.path === href ? 'page' : undefined}>{children}</a>
  </li>
)

export const Layout = ({ page, title, description, script, children }: PropsWithChildren<{ page: Page; title?: string; description?: string; script?: string }>) => {
  const bar = /^\/(account|nodes|standin)(\/|$)/.test(page.path) ? BAR[page.payments] : null
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>{title ? `${title} · MultiPaaS` : 'MultiPaaS: agents in your app that ask before they act'}</title>
        <meta name="description" content={description ?? 'Add an agent to your app. It uses your tools, a person approves what matters, and your app confirms what was done.'} />
        <link rel="icon" href="/static/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/static/site.css" />
        <script src="/static/theme.js"></script>
        <script src="/static/copy.js" defer></script>
        {script && <script src={script} defer></script>}
      </head>
      <body>
        <a class="skip" href="#main">Skip to content</a>
        <header class="site-header">
          <div class="wrap">
            <a class="wordmark" href="/">
              <Mark />
              <span>Multi<b>PaaS</b></span>
            </a>
            <nav aria-label="Main">
              <ul>
                {page.email ? (
                  <>
                    <NavLink page={page} href="/account">Account</NavLink>
                    <NavLink page={page} href="/account/plan">Plan</NavLink>
                    <NavLink page={page} href="/nodes/new">New node</NavLink>
                    <NavLink page={page} href="/guide">Guide</NavLink>
                  </>
                ) : (
                  <>
                    <li><a href="/#how">How it works</a></li>
                    <NavLink page={page} href="/guide">Guide</NavLink>
                    <li><a href="/#plans">Plans</a></li>
                    <NavLink page={page} href="/sign-in">Sign in</NavLink>
                  </>
                )}
              </ul>
            </nav>
            <div class="header-tools">
              {page.email && (
                <form method="post" action="/sign-out">
                  <button class="link-button" type="submit">Sign out</button>
                </form>
              )}
              <button class="theme-button" type="button" data-theme-toggle aria-pressed="false" aria-label="Dark theme">
                <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
                  <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.8" />
                  <path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor" />
                </svg>
              </button>
            </div>
          </div>
        </header>
        {bar && (
          <p class="payments-bar">
            <span class="wrap">{bar}</span>
          </p>
        )}
        <main id="main" tabindex={-1}>{children}</main>
        <footer class="site-footer">
          <div class="wrap">
            <p><b>MultiPaaS</b> is early, and by invitation only.</p>
            <ul>
              <li><a href="/guide">Getting started</a></li>
              <li><a href="/#questions">Questions</a></li>
              <li><a href="/#contact">Contact</a></li>
              <li><a href="/privacy">Privacy</a></li>
            </ul>
          </div>
        </footer>
      </body>
    </html>
  )
}

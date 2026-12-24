import { Layout } from './layout.js'
import type { Page } from './types.js'

export const Problem = ({ page, status, title, text }: { page: Page; status: number; title: string; text: string }) => (
  <Layout page={page} title={title}>
    <div class="wrap form-page problem">
      <p class="status-code">Error {status}</p>
      <h1>{title}</h1>
      <p class="lead">{text}</p>
      <p class="actions">
        <a class="button" href="/">Go to the start page</a>
        {page.email && <a class="button button-quiet" href="/account">Your account</a>}
      </p>
    </div>
  </Layout>
)

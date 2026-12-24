// Records the main flow with made-up data. Needs `npm run dev` running with the stand-in payments.
// npx tsx scripts/record-demo.ts <folder> [request|delete]     (only asking for a node and its progress, or only deleting the account)
import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync } from 'node:fs'
import { chromium } from 'playwright'

const out = process.argv[2] ?? '.data/demo'
mkdirSync(out, { recursive: true })
const short = process.argv[3] === 'request'
const deleting = process.argv[3] === 'delete'
const invited = execFileSync('npm', ['run', '-s', 'invite', '--', `sam-${Date.now()}@example.com`], { encoding: 'utf8' })
const link = invited.match(/https?:\/\/\S+/)![0]
const origin = new URL(link).origin

const browser = await chromium.launch()
const size = { width: 1280, height: 800 }
const context = await browser.newContext({ viewport: size, recordVideo: { dir: out, size }, colorScheme: 'light' })
const page = await context.newPage()
const problems: string[] = []
page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
page.on('pageerror', (error) => problems.push(error.message))
const pause = (ms = 1100) => page.waitForTimeout(ms)
const shot = (name: string) => page.screenshot({ path: `${out}/${name}.png` })
const type = async (selector: string, text: string) => {
  await page.locator(selector).click()
  await page.keyboard.type(text, { delay: 22 })
}
const scroll = async (selector: string) => {
  await page.locator(selector).evaluate((element) => element.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  await pause(1500)
}

if (!short && !deleting) {
  await page.goto(origin)
  await pause(1600)
  await page.locator('[data-theme-toggle], .theme-button, header button').first().click()
  await pause(1400)
  await scroll('#how')
  await scroll('#plans')
}

await page.goto(link)
// The page takes the token from the link and opens the form by itself
await page.waitForSelector('input[name=password]')
await pause(900)
await type('input[name=password]', 'a made-up password')
await page.locator('main button[type=submit]').click()
await pause(1700)
await shot('account')

if (deleting) {
  await page.locator('footer a[href="/privacy"]').click()
  await pause(1800)
  await scroll('.kept')
  await page.goto(`${origin}/account/delete`)
  await pause(1500)
  await type('input[name=password]', 'a made-up password')
  await page.locator('main button[type=submit]').click()
  await pause(2200)
  await shot('deleted')
} else {
  if (!short) {
    await page.goto(`${origin}/account/plan`)
    await pause()
    await page.locator('form:has(input[value=starter]) button, button[name=plan][value=starter]').first().click()
    await pause(1500)
    await page.locator('button[value=pay]').click()
    await pause(1700)
    await shot('plan')
  }

  await page.goto(`${origin}/nodes/new`)
  await pause(700)
  await type('[name=name]', 'Blue Mug Shop')
  await type('[name=purpose]', 'Customers write about orders. The agent looks the order up and asks us before a refund.')
  await page.locator('[name=expected_use]').first().selectOption('small')
  await page.locator('[name=data_location]').first().selectOption('us')
  await page.locator('[name=sensitive_data]').first().selectOption('personal')
  await pause(600)
  await page.locator('main button[type=submit]').click()
  await pause(2300)
  await shot('request')
  if (short) {
    const id = page.url().split('/').at(-1)!
    for (const [status, note] of [['in_review', "We're reading it."], ['needs_customer', 'Which shop system do you use?'], ['setting_up', 'Thanks. We set up your node now.']]) {
      execFileSync('npm', ['run', '-s', 'requests', '--', id, status!, note!])
      await page.reload()
      await pause(2200)
      await shot(status!)
    }
  } else {
    await page.goto(`${origin}/guide`)
    await pause(1400)
  }
}
await context.close()
await browser.close()
renameSync(await page.video()!.path(), `${out}/demo.webm`)
if (problems.length) throw new Error(`Errors in the browser:\n${problems.join('\n')}`)

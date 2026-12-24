// Applies the saved theme before the page is painted, and runs the theme button
(() => {
  const root = document.documentElement
  const system = matchMedia('(prefers-color-scheme: dark)')
  root.classList.add('js')

  let saved = null
  try { saved = localStorage.getItem('theme') } catch {}
  if (saved === 'light' || saved === 'dark') root.dataset.theme = saved

  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : system.matches)
  const show = () => document.querySelector('[data-theme-toggle]')?.setAttribute('aria-pressed', String(isDark()))

  document.addEventListener('DOMContentLoaded', show)
  system.addEventListener('change', show)
  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-theme-toggle]')) return
    root.dataset.theme = isDark() ? 'light' : 'dark'
    try { localStorage.setItem('theme', root.dataset.theme) } catch {}
    show()
  })
})()

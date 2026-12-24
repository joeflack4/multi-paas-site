// Adds a copy button to each code sample. Without JavaScript there is none
(() => {
  if (!navigator.clipboard) return
  const status = document.createElement('p')
  status.className = 'visually-hidden'
  status.setAttribute('role', 'status')
  document.body.append(status)

  for (const figure of document.querySelectorAll('figure.code')) {
    const button = document.createElement('button')
    const title = figure.querySelector('figcaption').textContent
    button.type = 'button'
    button.className = 'copy'
    button.textContent = 'Copy'
    button.setAttribute('aria-label', `Copy code: ${title}`)
    button.addEventListener('click', async () => {
      let said = 'Copied'
      try {
        await navigator.clipboard.writeText(figure.querySelector('code').textContent.trimEnd())
      } catch {
        said = 'Not copied'
      }
      button.textContent = status.textContent = said
      setTimeout(() => { button.textContent = 'Copy'; status.textContent = '' }, 2000)
    })
    figure.append(button)
  }
})()

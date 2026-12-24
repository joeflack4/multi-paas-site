// An invitation link has its token after #, which a browser never sends. This takes it out of
// the address bar, puts it into the form and sends the form.
(() => {
  const open = () => {
    const token = new URLSearchParams(location.hash.slice(1)).get('invite')
    const field = document.querySelector('#invite')
    if (!token || !field) return
    history.replaceState(null, '', location.pathname)
    field.value = token
    field.form.requestSubmit()
  }
  // Also when the link is opened while this page is already there
  addEventListener('hashchange', open)
  open()
})()

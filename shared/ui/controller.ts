// Touch controls and keyboard shortcuts share the same held commands.
export function driveController(activeClass: string) {
  const keys = new Set<string>()
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-key]')
  function press(code: string) {
    keys.add(code)
    for (const b of buttons) if (b.dataset.key === code) b.classList.add(activeClass)
  }
  function release(code: string) {
    keys.delete(code)
    for (const b of buttons) if (b.dataset.key === code) b.classList.remove(activeClass)
  }
  for (const b of buttons) {
    const code = b.dataset.key!
    b.onpointerdown = (e) => {
      e.preventDefault()
      b.setPointerCapture(e.pointerId)
      press(code)
    }
    b.onlostpointercapture = () => release(code)
  }
  window.addEventListener('keyup', (e) => release(e.code))
  function clear() {
    keys.clear()
    buttons.forEach((b) => b.classList.remove(activeClass))
  }
  const held = (k: string) => keys.has('Key' + k)
  const axis = (a: string, b: string) => Number(held(a)) - Number(held(b))
  return { keys, press, held, axis, clear }
}

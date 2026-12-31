const get = id => document.getElementById(id)
const rayNames = {0:'Raster',1:'Proxy rays',2:'Triangle shadows · proxy reflections',
  3:'Triangle shadows + reflections',auto:'Automatic'}

export function controls(actions, state) {
  let idle, notice
  function reveal() {
    document.body.classList.remove('idle')
    clearTimeout(idle)
    if (!state.paused) idle = setTimeout(() => document.body.classList.add('idle'),2600)
  }
  function announce(message) {
    const node = get('notice')
    node.textContent = message
    node.hidden = false
    clearTimeout(notice)
    notice = setTimeout(() => { node.hidden = true },1500)
  }
  const bindings = {
    play:['Space',actions.pause],
    slow:['KeyZ',actions.slow],
    replay:['KeyR',actions.replay],
    camera:['KeyC',() => { actions.camera(); announce(state.rig.name) }],
    fleet:['KeyB',() => { actions.fleet(); announce(state.fleet+' ships') }],
    fire:['Enter',() => actions.fire(0,0)],
    rays:['KeyT',() => { actions.rays(); announce(rayNames[state.rays]) }],
    stats:['KeyG',() => { get('meter').hidden = !get('meter').hidden }],
    full:['KeyF',async () => {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    }]
  }
  function name(id,title,pressed) {
    const node = get(id)
    node.title = title
    node.setAttribute('aria-label',title)
    if (pressed !== undefined) node.setAttribute('aria-pressed',String(pressed))
  }
  const pauseIcon = get('play').innerHTML
  function sync() {
    name('play',state.paused ? 'Play (Space)' : 'Pause (Space)')
    get('play').innerHTML = state.paused ? '<svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg>' : pauseIcon
    name('slow','Quarter speed (Z)',state.speed < 1)
    name('replay','Restart battle (R)')
    name('camera','Switch camera (C) · '+state.rig.name)
    name('fleet','Restart with '+(state.fleet === 512 ? 256 : 512)+' ships (B)',state.fleet === 512)
    name('fire','Fire at centre (Enter)')
    name('rays','Switch ray tracing (T) · '+rayNames[state.rays])
    name('stats','Performance (G)',!get('meter').hidden)
    name('full',document.fullscreenElement ? 'Exit fullscreen (F)' : 'Fullscreen (F)')
    get('rays').hidden = state.renderer.backend !== 'WebGPU'
    get('full').hidden = !document.fullscreenEnabled
    reveal()
  }
  const keys = new Map()
  for (const [id,[code,callback]] of Object.entries(bindings)) {
    const button = get(id)
    keys.set(code,button)
    button.addEventListener('click',async e => {
      if (e.detail) button.blur()
      try { await callback() } catch (err) { announce(err.message) }
      sync()
    })
  }
  window.addEventListener('keydown',e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
    if (e.target instanceof HTMLButtonElement && (e.code==='Space' || e.code==='Enter')) return
    const button = keys.get(e.code)
    if (button && !button.hidden) {
      e.preventDefault()
      button.click()
    }
  })
  document.addEventListener('fullscreenchange',sync)
  document.addEventListener('pointermove',reveal)
  document.addEventListener('pointerdown',reveal)
  document.querySelector('nav').hidden = false
  sync()
  return sync
}

export function performanceMeter(state) {
  const node = get('meter')
  const times = []
  let start = 0, frames = 0
  return {
    sample({gpu}) { times.push(gpu) },
    update(now, canvas, size, {destroyed,packet}) {
      frames++
      if (now-start<550) return
      const {backend, timed} = state.renderer
      const fps = (frames*1000/(now-start)).toFixed(0)
      const gpu = times.length ? times.sort((a,b) => a-b)[times.length>>1].toFixed(2)+' ms' : '—'
      const cadence = state.paused ? 'Paused' : fps+' fps'
      const rows = [backend+'  ·  '+cadence, timed ? 'GPU median  '+gpu : 'GPU timing unavailable',
        size.join('×')+' → '+canvas.width+'×'+canvas.height,
        rayNames[state.renderer.rays],
        state.fleet+' ships · '+packet[1]+' modules',
        destroyed+' detached']
      node.textContent = rows.join('\n')
      start = now
      frames = times.length = 0
    }
  }
}

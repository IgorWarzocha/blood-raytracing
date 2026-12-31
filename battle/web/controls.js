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
    name('camera',state.rig.name+' · Switch camera (C)')
    get('camera').title += ' · Shift+click to follow a ship, or P to follow at centre'
    name('fleet','Restart with '+(state.fleet === 2048 ? 256 : state.fleet*2)+' ships (B)',state.fleet > 256)
    name('fire','Fire at centre (Enter)')
    name('rays','Switch ray tracing (T) · '+rayNames[state.rays])
    name('stats','Performance and pilots (G)',!get('meter').hidden)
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
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing) return
    if (e.target instanceof HTMLButtonElement && (e.code==='Space' || e.code==='Enter')) return
    if (e.code==='KeyP') {
      e.preventDefault()
      actions.follow(0,0)
      return
    }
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
  return {sync,announce}
}

const classes = {
  0:'Flagship',6:'Dreadnought',12:'Strike',15:'Interceptor',18:'Ring carrier',24:'Cathedral',
  30:'Flight deck',33:'Hammer',36:'Collector',39:'Manta',42:'Racer',45:'Dart',48:'Gunship',51:'Drone'
}
const orders = ['Patrol','Attack','Cover','Evade']

export function pilotRows(packet,{attack,cover,evade,core,mode,contact,ally}) {
  const ship = index => classes[packet[7+16*index]]+' #'+index
  const rows = ['Attack '+attack+' · Cover '+cover+' · Evade '+evade]
  if (core<0) return rows
  rows.push(ship(core)+' · '+(mode<0 ? 'Wreck' : orders[mode]))
  if (ally>=0) rows.push('Protecting '+ship(ally))
  if (contact>=0) rows.push((mode===3 ? 'Threat ' : 'Target ')+ship(contact))
  return rows
}

export function performanceMeter(state) {
  const node = get('meter')
  const times = []
  let start = 0, frames = 0
  return {
    sample({gpu}) { times.push(gpu) },
    update(now, canvas, size, {destroyed,packet,modules}, sim) {
      frames++
      if (now-start<550 && (node.hidden || node.textContent)) return
      if (node.hidden) {
        node.textContent = ''
        frames = times.length = 0
        start = now
        return
      }
      const {backend, timed} = state.renderer
      const fps = (frames*1000/(now-start)).toFixed(0)
      const gpu = times.length ? times.sort((a,b) => a-b)[times.length>>1].toFixed(2)+' ms' : '—'
      const cadence = state.paused ? 'Paused' : fps+' fps'
      const rows = [backend+'  ·  '+cadence, timed ? 'GPU median  '+gpu : 'GPU timing unavailable',
        size.join('×')+' → '+canvas.width+'×'+canvas.height,
        rayNames[state.renderer.rays],
        state.fleet+' ships · '+modules+' modules',
        destroyed+' detached',
        ...pilotRows(packet,sim.status(state.rig.core))]
      node.textContent = rows.join('\n')
      start = now
      frames = times.length = 0
    }
  }
}

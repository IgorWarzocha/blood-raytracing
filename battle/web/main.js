import {createRenderer} from '../../rayframe/web/index.js'
import {Camera,flightControls} from './camera.js'
import {controls,performanceMeter} from './controls.js'
import {battle} from './simulation.js'

const get = id => document.getElementById(id)
const stage = get('stage')
const query = new URLSearchParams(location.search)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const fleet = [512,1024,2048].find(n => n === Number(query.get('fleet'))) ?? 256
const state = {paused:reduced.matches, speed:1, rig:new Camera(), rays:'auto', fleet}
const meter = performanceMeter(state)
const bench = query.has('benchmark')
const samples = {frames:[],gpu:[],backends:[]}
let canvas = document.querySelector('canvas')
let sim, scene, sky, shaders, view, keys, ui
let time = 0, last = 0, reset = true, settle = 8, animation, stopped = false
let size = [], aspect = 1

function resize() {
  const ratio = Math.min(devicePixelRatio,3840/innerWidth,2160/innerHeight)
  canvas.width = Math.max(1,Math.round(innerWidth*ratio))
  canvas.height = Math.max(1,Math.round(innerHeight*ratio))
  aspect = canvas.width/canvas.height
  invalidate()
}

function invalidate() {
  reset = true
  settle = 8
}

const actions = {
  pause() { state.paused = !state.paused; invalidate() },
  slow() { state.speed = state.speed === 1 ? .25 : 1 },
  camera() { state.rig.select(state.rig.index+1); invalidate() },
  rays() { state.rays = state.rays==='auto' ? 0 : state.rays===3 ? 'auto' : state.rays+1; invalidate() },
  replay() { time = 0; sim.reset(state.fleet); state.rig.select(0); invalidate() },
  fleet() { state.fleet = state.fleet === 2048 ? 256 : state.fleet*2; actions.replay() },
  follow(x,y) {
    if (!view || stopped) return
    const pilot = sim.pilotAt(view,aspect,x,y)
    if (!pilot) return ui.announce('No active ship there')
    state.rig.follow(pilot)
    ui.sync()
    ui.announce(state.rig.name)
    invalidate()
  },
  fire(x,y) {
    if (!view || stopped) return
    sim.fire(view,aspect,x,y)
    settle = 8
  }
}

function report(error) {
  stopped = true
  cancelAnimationFrame(animation)
  get('loading').hidden = true
  get('error').textContent = 'Could not render the battle. '+error.message
  get('error').hidden = false
  console.error(error)
}

function replaceCanvas() {
  const replacement = canvas.cloneNode(false)
  canvas.replaceWith(replacement)
  canvas = replacement
  return canvas
}

async function graphics(backend) {
  const renderer = await createRenderer(canvas,{
    backend,sky,shaders,replaceCanvas,models:sim.models,
    onError:error => recover(error).catch(report),
    onTiming:sample => {
      meter.sample(sample)
      if (bench) samples.gpu.push(sample)
    }
  })
  if (bench) samples.backends.push({name:renderer.backend,vendor:renderer.vendor})
  state.renderer = renderer
  document.body.dataset.backend = renderer.backend
  if (renderer.backend !== 'WebGPU') state.rays = 0
}

async function recover(error) {
  if (stopped) return
  if (state.renderer?.backend !== 'WebGPU') throw error
  stopped = true
  cancelAnimationFrame(animation)
  console.warn('Switching to raster after WebGPU loss',error)
  state.renderer.destroy()
  replaceCanvas()
  await graphics('webgl')
  stopped = false
  last = 0
  ui.sync()
  invalidate()
  animation = requestAnimationFrame(tick)
}

function record(now) {
  // Compare the actual module origins, not just the ship-wide power bus.
  const p = scene.packet
  const escort = [1,3,5,7,9,11].map(i => {
    const j = 4+16*i
    return {id:p[j+3], offset:Math.hypot(p[j]-p[20],p[j+1]-p[21],p[j+2]-p[22])}
  })
  samples.frames.push({now,time,size,rays:state.renderer.rays,damage:scene.destroyed,escort,
    pilot:sim.status(state.rig.core),ships:state.fleet,modules:scene.modules,environment:p[1]-scene.modules,effects:p[2]})
}

function tick(now) {
  try {
    if (stopped) return
    const ms = last ? now-last : 0
    last = now
    if (!document.hidden && (!state.paused || settle>0 || keys.size)) {
      const dt = Math.min(.08,ms*.001)
      if (!state.paused) time += dt*state.speed
      scene = sim.step(time)
      view = state.rig.update(scene.packet,time,aspect,keys,dt)
      size = state.renderer.draw(scene.packet,view,{
        frameMs:ms,reset,rays:state.rays,scale:fixedScale,
        lights:{panels:true,points:scene.points,sun:[.8,.58,.46],power:2.1,ambient:.3}
      })
      reset = false
      settle = Math.max(0,settle-1)
      if (bench) record(now)
      get('loading').hidden = true
    }
    if (scene) meter.update(now,canvas,size,scene,sim)
    animation = requestAnimationFrame(tick)
  } catch (error) {
    report(error)
  }
}

const requested = Number(query.get('scale'))
const fixedScale = requested>=.25 && requested<=1 ? requested : 'auto'

async function start() {
  const bundled = get('payload')
  const assets = bundled ? JSON.parse(bundled.textContent) : {}
  bundled?.remove()
  shaders = assets.shaders
  const [wasm,image] = await Promise.all([
    fetch(assets.wasm ?? 'battle.wasm').then(r => r.arrayBuffer()),
    fetch(assets.sky ?? 'orbit.webp').then(r => r.blob()).then(blob => createImageBitmap(blob))
  ])
  sky = image
  sim = await battle(wasm,state.fleet)
  if (/^[0-3]$/.test(query.get('rays'))) state.rays = Number(query.get('rays'))
  await graphics(query.get('backend') ?? 'auto')
  keys = flightControls(stage,state.rig,actions,() => { settle = 8 })
  resize()
  window.addEventListener('resize',resize)
  document.addEventListener('visibilitychange',() => { last = 0; invalidate() })
  ui = controls(actions,state)
  reduced.addEventListener('change',e => {
    if (e.matches) { state.paused = true; ui.sync(); invalidate() }
  })
  if (bench) window.benchmark = {...samples,backend:state.renderer.backend,vendor:state.renderer.vendor}
  animation = requestAnimationFrame(tick)
}

window.addEventListener('pagehide',e => {
  if (e.persisted) return
  cancelAnimationFrame(animation)
  stopped = true
  state.renderer?.destroy()
  sky?.close()
  sim?.destroy()
})
start().catch(report)

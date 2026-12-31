const add = (v,w,t=1) => v.map((x,k) => x+w[k]*t)
const position = (packet,i) => Array.from(packet.subarray(4+16*i,7+16*i))
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x))

// Orbit rigs: wide, flagship, dreadnought, then the pursuing interceptor.
// Track the core instance even when the rest of the ship has broken up.
const rigs = [
  {yaw:0, pitch:0, radius:18},
  {yaw:.04, pitch:-.22, radius:10.3, core:0},
  {yaw:.25, pitch:.15, radius:16, core:12},
  {yaw:-.68, pitch:-.18, radius:3, core:51}
]

export class Camera {
  constructor() { this.select(0) }

  select(index) {
    this.index = index % rigs.length
    Object.assign(this,rigs[this.index])
    this.offset = [0,0,0]
  }

  orbit(x,y) {
    this.yaw += x*.005
    this.pitch = clamp(this.pitch+y*.005,-1.42,1.42)
  }

  zoom(delta) {
    this.radius = clamp(this.radius*Math.exp(delta*.001),.6,110)
  }

  update(packet, time, aspect, keys, dt) {
    const {index,offset} = this
    const pivot = rigs[index].core
    const target = pivot === undefined ? [0,0,18] : position(packet,pivot)
    const yaw = this.yaw + Math.sin(time*.18)*(index ? .46 : .125)
    const pitch = this.pitch + Math.sin(time*.25)*(index ? .15 : .047)
    const {sin,cos} = Math
    const direction = [sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch)]
    const right = [cos(yaw),0,-sin(yaw)]
    const speed = (keys.has('ShiftLeft') ? 16 : 5)*dt
    for (let k=0;k<3;k++) {
      offset[k] += speed*(right[k]*(keys.has('KeyD')-keys.has('KeyA')) +
        direction[k]*(keys.has('KeyW')-keys.has('KeyS')))
    }
    offset[1] += speed*(keys.has('KeyE')-keys.has('KeyQ'))
    const distance = this.radius*Math.max(1,1.53/aspect)*(1-.038*sin(time*.32))
    const eye = add(add(target,offset),direction,-distance)
    const up = [sin(time*.21)*.042,1,0]
    return {eye,direction,up,time,fov:.9}
  }
}

export function flightControls(screen, camera, fire, changed) {
  const keys = new Set()
  window.addEventListener('keydown',e => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey) keys.add(e.code)
  })
  window.addEventListener('keyup',e => keys.delete(e.code))
  window.addEventListener('blur',() => keys.clear())
  let drag
  const fingers = new Map()
  const span = () => {
    const [a,b] = fingers.values()
    return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)
  }
  screen.addEventListener('pointerdown',e => {
    if (e.button !== 0) return
    screen.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId,e)
    drag = {x:e.clientX,y:e.clientY,moved:fingers.size>1}
    screen.focus({preventScroll:true})
  })
  screen.addEventListener('pointermove',e => {
    const last = fingers.get(e.pointerId)
    if (!last) return
    const before = fingers.size===2 && span()
    fingers.set(e.pointerId,e)
    drag.moved ||= Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>5
    if (before) camera.zoom(1000*Math.log(before/Math.max(2,span())))
    else if (drag.moved) camera.orbit(e.clientX-last.clientX,e.clientY-last.clientY)
    changed()
  })
  screen.addEventListener('pointerup',e => {
    if (!fingers.delete(e.pointerId) || drag.moved) return
    const rect = screen.getBoundingClientRect()
    fire(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
  })
  screen.addEventListener('lostpointercapture',e => fingers.delete(e.pointerId))
  screen.addEventListener('wheel',e => {
    e.preventDefault()
    camera.zoom(e.deltaY*(e.deltaMode===1 ? 16 : 1))
    changed()
  },{passive:false})
  return keys
}

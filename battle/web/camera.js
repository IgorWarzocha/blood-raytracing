const add = (v,w,t=1) => v.map((x,k) => x+w[k]*t)
const position = (packet,i) => Array.from(packet.subarray(4+16*i,7+16*i))
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x))

// Track the core instance even when the rest of the ship has broken up.
const rigs = [
  {name:'Wide',yaw:0, pitch:0, radius:28, target:[0,0,22]},
  {name:'Ring carrier',yaw:-.25, pitch:-.14, radius:47, core:66},
  {name:'Cathedral',yaw:.28, pitch:-.19, radius:59, core:72},
  {name:'Pursuit',yaw:-.21, pitch:-.19, radius:2.65, core:51, chase:true},
  {name:'Flagship',yaw:.04, pitch:-.22, radius:10.3, core:0},
  {name:'Dreadnought',yaw:.25, pitch:.15, radius:16, core:12},
  {name:'Manta',yaw:.35, pitch:-.49, radius:14, core:126},
  {name:'Fleet orbit',yaw:-1.14, pitch:-.48, radius:104, target:[7,3,55], sweep:.138}
]

export class Camera {
  constructor() { this.select(0) }

  select(index) {
    this.index = index % rigs.length
    this.mount(rigs[this.index])
  }

  follow({core,radius}) {
    this.index = -1 // Next camera is Wide.
    this.mount({name:'Pilot #'+core,core,chase:true,yaw:-.21,pitch:-.19,radius:radius*2.8})
  }

  mount({name,yaw,pitch,radius,core,chase,sweep,target}) {
    Object.assign(this,{core,chase,sweep,target,name,yaw,pitch,radius})
    this.trackedAt = undefined
    this.heading = 0
    this.climb = 0
    this.offset = [0,0,0]
  }

  orbit(x,y) {
    this.yaw += x*.005
    this.pitch = clamp(this.pitch+y*.005,-1.42,1.42)
  }

  zoom(delta) {
    this.radius = clamp(this.radius*Math.exp(delta*.001),.6,280)
  }

  update(packet, time, aspect, keys, dt) {
    const {index,offset} = this
    const {core,chase,sweep} = this
    const target = core === undefined ? this.target : position(packet,core)
    if (chase && !packet[15+16*core]) {
      // Follow the drive axis until impact, then coast alongside the debris
      // without inheriting the wreck's spin.
      const i = 16+16*core
      // Use simulation time so paused frames stay still. Turn across ±π by the short arc.
      const blend = this.trackedAt === undefined ? 1 : 1-Math.exp(-12*(time-this.trackedAt))
      const turn = Math.atan2(packet[i],packet[i+2])-this.heading
      this.heading += Math.atan2(Math.sin(turn),Math.cos(turn))*blend
      this.climb += (Math.asin(clamp(packet[i+1],-1,1))*.68-this.climb)*blend
      this.trackedAt = time
    }
    const swing = Math.sin(time*.18)*(index && !chase ? .46 : .125)
    const yaw = this.yaw + this.heading + (sweep ? sweep*time : swing)
    const pitch = clamp(this.pitch + this.climb + Math.sin(time*.25)*(index ? .15 : .047),-1.5,1.5)
    const {sin,cos} = Math
    const direction = [sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch)]
    const right = [cos(yaw),0,-sin(yaw)]
    const speed = (keys.has('ShiftLeft') ? 4 : 1)*Math.max(5,this.radius*.28)*dt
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

export function flightControls(screen, camera, {fire,follow}, changed) {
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
    drag = {x:e.clientX,y:e.clientY,follow:e.shiftKey,moved:fingers.size>1}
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
    const action = drag.follow || e.shiftKey ? follow : fire
    action(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
  })
  screen.addEventListener('lostpointercapture',e => fingers.delete(e.pointerId))
  screen.addEventListener('wheel',e => {
    e.preventDefault()
    camera.zoom(e.deltaY*(e.deltaMode===1 ? 16 : 1))
    changed()
  },{passive:false})
  return keys
}

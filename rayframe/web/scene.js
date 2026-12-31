// The Wasm allocation is caller-owned. Its view is borrowed until the next
// call into Wasm, which may grow memory and detach every old view.
export const capacity = 262144
export const uniformFloats = 48 + 4*12

export function frameSource(exports, write) {
  const bytes = capacity * 4
  const ptr = exports.blood_alloc(bytes, 16) >>> 0
  if (!ptr) throw Error('Could not allocate a Rayframe packet')
  let live = true
  return {
    read(...args) {
      if (!live) throw Error('Frame source is closed')
      let count
      try {
        count = write(...args, ptr, capacity)
      } catch (e) {
        live = false // A trapping Blood instance must not be re-entered.
        throw e
      }
      if (!Number.isInteger(count) || count < 4 || count > capacity) throw Error('Blood rejected this frame')
      return new Float32Array(exports.memory.buffer, ptr, count)
    },
    destroy() {
      if (live) exports.blood_free(ptr, bytes)
      live = false
    }
  }
}

export function geometry(models) {
  const ranges = [], boxes = []
  let offset = 0
  const mesh = new Float32Array(models.reduce((n, m) => n + m.vertices.length, 0))
  for (const {vertices, proxies = []} of models) {
    if (!vertices.length || vertices.length % 30 || !vertices.every(Number.isFinite)) {
      throw Error('Each triangle needs three finite 10-float vertices')
    }
    const first = boxes.length / 12
    for (const {min, max, color} of proxies) {
      if ([min, max, color].some(v => v.length !== 3 || !v.every(Number.isFinite)) ||
          min.some((x,i) => x >= max[i])) throw Error('Invalid ray box')
      boxes.push(...min, 0, ...max, 0, ...color, 0)
    }
    ranges.push({vertex:offset / 10, count:vertices.length / 10, first, boxes:proxies.length})
    mesh.set(vertices, offset)
    offset += vertices.length
  }
  return {ranges, mesh, boxes: new Float32Array(boxes.length ? boxes : 12)}
}

export function unpack(packet, ranges, poses, effects) {
  const [version, count, beams] = packet
  const end = 4 + count * 16
  if (version !== 1 || !Number.isInteger(count) || !Number.isInteger(beams) || count < 0 || beams < 0 ||
      end + beams * 12 !== packet.length || packet.length > capacity) throw Error('Malformed Rayframe packet')
  poses.set(packet.subarray(4, end))
  effects.set(packet.subarray(end))
  const draws = []
  let last = -1
  for (let i = 0; i < count; i++) {
    const j = i * 16
    const id = poses[j + 3], m = ranges[id]
    if (!m || id < last || !(poses[j + 7] > 0)) throw Error('Unknown or unsorted instance, or invalid scale')
    if (id !== last) draws.push({model:m, start:i, size:0})
    last = id
    draws.at(-1).size++
    // GPU-only fields in the copy, never mutate a game's Wasm memory.
    poses[j + 3] = m.first
    poses[j + 11] = m.boxes
    poses[j + 15] = packet[4 + j + 11] ? -1 : 1
  }
  return {draws, count, beams}
}

export const norm = v => {
  const n = Math.hypot(...v)
  if (!(n > 1e-8)) throw Error('Degenerate direction')
  return v.map(x => x/n)
}
export const cross = ([a,b,c],[x,y,z]) => [b*z-c*y, c*x-a*z, a*y-b*x]

// Rank by apparent energy near the camera. A small distance floor
// prevents a cockpit tracer from crowding out every large explosion.
// Each light is a finite line; zero extent gives a point without a
// separate shader path. Only the four winners reach the fragment stage.
function localLights(out,points,eye) {
  const scores = []
  for (const {position:p,end=p,color,intensity,radius=0} of points) {
    const x = end[0]-p[0]
    const y = end[1]-p[1]
    const z = end[2]-p[2]
    const inv = 1/Math.max(.000001,x*x+y*y+z*z)
    const a = eye[0]-p[0], b = eye[1]-p[1], c = eye[2]-p[2]
    const t = Math.max(0,Math.min(1,(x*a+y*b+z*c)*inv))
    const score = intensity/(100+(a-t*x)**2+(b-t*y)**2+(c-t*z)**2)
    if (scores.length===4 && score<=scores[3]) continue
    let i = scores.length
    while (i && score>scores[i-1]) i--
    scores.splice(i,0,score)
    if (scores.length>4) scores.pop()
    const start = 48+i*12
    out.copyWithin(start+12,start,uniformFloats-12)
    out.set([...p,intensity,...color,radius,x,y,z,inv],start)
  }
  return scores.length
}

export function uniforms(out, camera, width, height, jitter, count, rays, lights) {
  const {eye, direction, up = [0,1,0], fov = 0.9, near = .08, time = 0} = camera
  const f = norm(direction), r = norm(cross(up, f)), u = cross(f,r)
  const zoom = 1 / Math.tan(fov * .5)
  out.copyWithin(16, 0, 16)
  out.set([...eye, near, ...r, zoom * height/width, ...u, zoom, ...f, time])
  out.set([1/width, 1/height, ...jitter], 32)
  const {sun = [.65,.65,-.38], power = 1.65, color = [1,.87,.71], ambient = .32, points = []} = lights
  out.set([...norm(sun), power, ...color, ambient, count, rays, localLights(out,points,eye), Number(lights.panels === true)], 36)
}

// Cut within 12 readings under sustained pressure. Recover only after a
// longer quiet window, since each step replaces the internal render targets.
export class Resolution {
  constructor(scale = .75) {
    this.scale = scale
    this.rays = 3
    this.samples = []
  }
  sample(ms, hardwareTime, autoRays = false, autoScale = true) {
    if (!Number.isFinite(ms) || ms <= 0) return
    const window = this.samples
    window.push(ms)
    if (window.length%12) return
    const high = hardwareTime ? 14.9 : 20
    const low = hardwareTime ? 10.7 : 17.4
    const recent = window.slice(-12).sort((a,b) => a-b)
    const slow = recent[5]>high || recent[3]>high*.97 && recent[9]>high*1.3
    // Preserve primary detail and triangle shadows before cutting more
    // pixels. Latch the cheaper reflections to avoid oscillating every cut.
    const pressured = slow || (!hardwareTime && recent[8]>26)
    if (autoRays && this.rays===3 && pressured &&
        (!autoScale || !hardwareTime || this.scale<=.7 || recent[5]>high*1.35)) {
      this.rays = 2
    } else if (!autoScale) {
      window.length = 0
      return
    } else if (slow) {
      const step = recent[5] > high*1.5 ? .15 : .05
      this.scale = Math.max(.5,this.scale-step)
    } else if (window.length>=72) {
      if (window.sort((a,b) => a-b)[57]<low) this.scale = Math.min(1,this.scale+.05)
    } else return
    window.length = 0
    this.scale = Math.round(this.scale*100) / 100
  }
}

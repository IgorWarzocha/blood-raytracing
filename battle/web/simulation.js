import {loadModels, frameSource, pick, capacity, screenRay} from '../../rayframe/web/index.js'
import {dress} from './effects.js'

const stateLength = 262144

export async function battle(bytes, fleet = 256) {
  const {instance:{exports:e}} = await WebAssembly.instantiate(bytes)
  e.__wasm_call_ctors?.()
  const models = loadModels(e,e.battle_model,64)
  const frames = frameSource(e,e.battle_frame)
  const state = e.blood_alloc(stateLength*4,16) >>> 0
  if (!state) throw Error('Could not allocate simulation state')
  const out = e.blood_alloc(40,16) >>> 0
  if (!out) throw Error('Could not allocate pilot status')
  const buffer = new Float32Array(capacity)
  let scene, shots = []
  function reset(size = fleet) {
    if (![256,512,1024,2048].includes(size)) throw Error('Invalid fleet size')
    fleet = size
    const memory = new Float32Array(e.memory.buffer,state,stateLength)
    memory.fill(0)
    memory[stateLength-1] = fleet
    shots = []
    scene = null
  }
  function status(index = 65535) {
    if (!Number.isInteger(index) || index<0 || index>65535) return null
    if (e.battle_status(index,state,stateLength,out,10)!==10) return null
    const [attack,cover,evade,shots,hits,misses,core,mode,contact,ally] =
      new Float32Array(e.memory.buffer,out,10)
    return {attack,cover,evade,shots,hits,misses,core,mode,contact,ally}
  }
  reset()
  return {
    models, reset, status,
    pilotAt(camera,aspect,x,y) {
      if (!scene) return null
      const {packet} = scene
      const {index} = pick(models,packet,camera,aspect,x,y)
      if (index<0 || index>=scene.modules || packet[15+16*index]) return null
      const pilot = status(index)
      if (!pilot || pilot.mode<0) return null
      const i = 4+16*pilot.core
      const radius = models[packet[i+3]].radius*packet[i+7]
      return {core:pilot.core,radius}
    },
    step(time) {
      const frame = frames.read(time,state,stateLength)
      shots = shots.filter(s => time-s.time < .14)
      scene = dress(frame,models,time,buffer,shots,new Float32Array(e.memory.buffer,state,stateLength))
      scene.modules = fleet*3+18
      return scene
    },
    fire(camera,aspect,x,y) {
      if (!scene) return false
      const {time} = camera
      const hit = pick(models,scene.packet,camera,aspect,x,y)
      const {index,point,direction} = hit
      const from = screenRay(camera,aspect,shots.length%2 ? -.44 : .44,-1.23)
      const muzzle = camera.eye.map((value,k) => value+from[k]*.75)
      // A paused clock never ages tracers. Keep only the last shot at that instant.
      if (shots.at(-1)?.time === time) shots.pop()
      if (shots.length >= 12) shots.shift()
      shots.push({time,muzzle,point,terrain:index>=scene.modules})
      if (index<0 || index>=scene.modules) return false
      return !!e.battle_hit(time,index,...point,...direction,state,stateLength)
    },
    destroy() {
      frames.destroy()
      e.blood_free(out,40)
      e.blood_free(state,stateLength*4)
    }
  }
}

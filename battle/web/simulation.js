import {loadModels, frameSource, pick, capacity, screenRay} from '../../rayframe/web/index.js'
import {dress} from './effects.js'

const stateLength = 65536

export async function battle(bytes, fleet = 256) {
  const {instance:{exports:e}} = await WebAssembly.instantiate(bytes)
  e.__wasm_call_ctors?.()
  const models = loadModels(e,e.battle_model,54)
  const frames = frameSource(e,e.battle_frame)
  const state = e.blood_alloc(stateLength*4,16) >>> 0
  if (!state) throw Error('Could not allocate simulation state')
  const buffer = new Float32Array(capacity)
  let scene, shots = []
  function reset(size = fleet) {
    if (size !== 256 && size !== 512) throw Error('Invalid fleet size')
    fleet = size
    const memory = new Float32Array(e.memory.buffer,state,stateLength)
    memory.fill(0)
    memory[stateLength-1] = fleet
    shots = []
    scene = null
  }
  reset()
  return {
    models, reset,
    step(time) {
      const frame = frames.read(time,state,stateLength)
      shots = shots.filter(s => time-s.time < .14)
      scene = dress(frame,models,time,buffer,shots)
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
      shots.push({time,muzzle,point})
      if (index<0) return false
      return !!e.battle_hit(time,index,...point,...direction,state,stateLength)
    },
    destroy() {
      frames.destroy()
      e.blood_free(state,stateLength*4)
    }
  }
}

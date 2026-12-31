import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {battle} from '../battle/web/simulation.js'
import {Camera} from '../battle/web/camera.js'
import {geometry, unpack, capacity} from '../rayframe/web/scene.js'
import {acceleration,instances} from '../rayframe/web/bvh.js'
import {pick} from '../rayframe/web/index.js'

const wasm = await readFile(new URL('../battle/web/battle.wasm',import.meta.url))
const aspect = 16/9

test('player hit severs exactly the visible drive pod, with no model swap or power leak',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const initial = sim.step(0).packet.slice()
  const camera = new Camera().update(initial,0,aspect,new Set(),0)
  const x = 420/960-1, y = 1-735/540
  const hit = pick(sim.models,initial,camera,aspect,x,y)
  assert.equal(hit.index,4)
  assert.equal(sim.fire(camera,aspect,x,y),true)
  const start = 4+hit.index*16
  const impact = sim.step(0)
  assert.equal(impact.destroyed,1)
  assert.equal(impact.packet[start+11],1)
  assert.deepEqual(impact.packet.slice(start,start+11),initial.slice(start,start+11))
  const later = sim.step(1)
  assert.equal(later.destroyed,1)
  assert.equal(later.packet[start+3],initial[start+3])
  assert.ok(Math.hypot(...[0,1,2].map(k => later.packet[start+k]-later.packet[4+k]))>1)
  assert.equal(later.packet[15],0)
  sim.reset()
  assert.deepEqual(sim.step(0).packet,initial)
})

test('paused input stays bounded; a miss cannot remove or disable a part',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const packet = sim.step(0).packet
  const size = packet.length
  const cam = new Camera().update(packet,0,aspect,new Set(),0)
  for (let i=0;i<40;i++) assert.equal(sim.fire(cam,aspect,0,.96),false)
  const paused = sim.step(0)
  assert.equal(paused.packet.length,size+12)
  assert.equal(paused.destroyed,0)
})

test('moving and severed modules stay inside the GPU bounds and retain their ray geometry',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const geo = geometry(sim.models)
  const {models,nodes,triangles} = acceleration(geo)
  let leafFaces = 0
  for (let i=0;i<nodes.length;i+=8) {
    assert.ok(nodes[i+3]>i/8 && nodes[i+3]<=nodes.length/8)
    const faceRange = nodes[i+7]
    if (faceRange<0) continue
    const count = faceRange&7
    const first = faceRange>>3
    assert.ok(count>0 && count<=4 && first+count<=triangles.length/12)
    leafFaces+=count
  }
  assert.equal(leafFaces,geo.mesh.length/30)
  const scratch = new Float32Array(capacity)
  for (const time of [0,8.4,9.4,31]) {
    const {packet,destroyed} = sim.step(time)
    assert.equal(destroyed,time<8.4 ? 0 : time===8.4 ? 1 : 6)
    const {count} = unpack(packet,geo.ranges,scratch,new Float32Array(capacity))
    const tree = instances(packet,models)
    const seen = new Set()
    for (let i=0;i<tree.length;i+=8) {
      const id = tree[i+7]
      if (id<0) {
        assert.ok(tree[i+3]>i/8 && tree[i+3]<=tree.length/8)
        continue
      }
      seen.add(id)
      const p = 4+16*id
      const model = packet[p+3]
      assert.equal(tree[i+3],models[model].root)
      const v = sim.models[model].vertices
      for (let j=0;j<v.length;j+=10) {
        for (let k=0;k<3;k++) {
          const pos = packet[p+k]+packet[p+7]*(v[j]*packet[p+4+k]+v[j+1]*packet[p+8+k]+v[j+2]*packet[p+12+k])
          assert.ok(tree[i+k]-.0001<=pos && tree[i+4+k]+.0001>=pos)
        }
      }
    }
    assert.equal(seen.size,count)
  }
})

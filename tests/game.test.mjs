import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {battle} from '../battle/web/simulation.js'
import {Camera} from '../battle/web/camera.js'
import {geometry, unpack, capacity, Resolution} from '../rayframe/web/scene.js'
import {acceleration,instanceTree} from '../rayframe/web/bvh.js'
import {pick} from '../rayframe/web/index.js'

const wasm = await readFile(new URL('../battle/web/battle.wasm',import.meta.url))
const aspect = 16/9

test('player hit severs exactly the visible drive pod, with no model swap or power leak',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const initial = sim.step(0).packet.slice()
  const camera = new Camera().update(initial,0,aspect,new Set(),0)
  const x = 470/800-1, y = 1-570/450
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

test('changing fleet size resets damage without losing any active engines or player shots',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const original = sim.step(0).packet.slice()
  assert.equal(original[1],786+72)
  assert.ok(sim.step(120).destroyed>200)
  sim.reset(512)
  const {packet,destroyed} = sim.step(0)
  assert.equal(destroyed,0)
  assert.equal(packet[1],1554+72)
  let engines = 0
  for (let i=0;i<packet[1];i++) engines += sim.models[packet[7+16*i]].attachments.length
  let plumes = 0
  for (let i=4+16*packet[1];i<packet.length;i+=12) if (packet[i+7]===1) plumes++
  assert.equal(plumes,engines)
  const camera = new Camera().update(packet,0,aspect,new Set(),0)
  assert.ok(sim.fire(camera,aspect,470/800-1,1-570/450))
  const after = sim.step(0)
  assert.equal(after.destroyed,1)
  assert.equal(after.packet.at(-1),18)
  sim.reset(256)
  assert.deepEqual(sim.step(0).packet,original)
})

test('overload reduces reflection cost before sacrificing resolution only in auto ray mode',() => {
  const adaptive = new Resolution(), manual = new Resolution()
  for (let i=0;i<12;i++) {
    adaptive.sample(26,true,true)
    manual.sample(26,true)
  }
  assert.equal(adaptive.rays,2)
  assert.equal(adaptive.scale,.75)
  assert.equal(manual.rays,3)
  assert.ok(manual.scale<.75)
  const fixed = new Resolution()
  for (let i=0;i<12;i++) fixed.sample(17,true,true,false)
  assert.equal(fixed.scale,.75)
  assert.equal(fixed.rays,2)
  for (let i=0;i<144;i++) adaptive.sample(9,true,true)
  assert.ok(adaptive.scale>.75)
  assert.equal(adaptive.rays,2)
})

test('moving and severed modules stay inside the GPU bounds and retain their ray geometry',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const geo = geometry(sim.models)
  const {models,nodes,triangles} = acceleration(geo)
  const instances = instanceTree(models)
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
  for (const [fleet,time] of [[256,0],[256,8.4],[256,9.4],[512,31],[256,120]]) {
    if (time>10) sim.reset(fleet)
    const {packet,destroyed} = sim.step(time)
    if (time===0) assert.equal(destroyed,0)
    if (time<10) {
      // Unrelated dogfights now cause real damage during the opening salvo.
      const escort = [1,3,5,7,9,11].map(i => packet[19+16*i])
      assert.deepEqual(escort, time<8.4 ? [0,0,0,0,0,0] : time===8.4 ? [1,0,0,0,0,0] : [1,1,1,1,1,1])
    } else assert.ok(destroyed>6)
    const {count} = unpack(packet,geo.ranges,scratch,new Float32Array(capacity))
    const tree = instances(packet)
    assert.equal(tree.length,(2*count-1)*8)
    const seen = new Set()
    for (let i=0;i<tree.length;i+=8) {
      const id = tree[i+7]
      if (id<0) {
        const next = j => tree[j+7]<0 ? tree[j+3]*8 : j+8
        const left = i+8, right = next(left)
        assert.equal(next(right),tree[i+3]*8)
        assert.ok(right>left && right<tree.length)
        for (let k=0;k<3;k++) {
          assert.equal(tree[i+k],Math.min(tree[left+k],tree[right+k]))
          assert.equal(tree[i+4+k],Math.max(tree[left+4+k],tree[right+4+k]))
        }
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

test('swarm flights clear the solid sections of both moving titans',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  for (const ships of [256,512]) {
    sim.reset(ships)
    for (let time=0;time<=160;time++) {
      const {packet:p} = sim.step(time)
      for (const core of [66,72]) {
        const hull = 4+core*16, scale = p[hull+7]
        const boxes = []
        for (let part=hull;part<hull+96;part+=16) {
          if (!p[part+15]) boxes.push(...sim.models[p[part+3]].proxies)
        }
        for (let i=4;i<4+p[1]*16;i+=16) {
          const model = p[i+3]
          if (model<42 || model>=54 || model%3 || p[i+15]) continue
          const x = (p[i]-p[hull])/scale
          const y = (p[i+1]-p[hull+1])/scale
          const z = (p[i+2]-p[hull+2])/scale
          if (x*x+y*y+z*z>49) continue
          const local = [4,8,12].map(k => x*p[hull+k]+y*p[hull+k+1]+z*p[hull+k+2])
          const inside = boxes.some(({min,max}) => local.every((v,k) => v>=min[k] && v<=max[k]))
          assert.ok(!inside,'Fighter '+(i-4)/16+' crossed titan '+core+' at '+time+' s')
        }
      }
    }
  }
})

test('expanded fleets keep every pilot and every terrain instance through a reset', async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  for (const fleet of [1024,2048,256]) {
    sim.reset(fleet)
    const {packet,modules} = sim.step(0)
    assert.equal(modules,3*fleet+18)
    assert.equal(packet[1],modules+72)
    assert.equal(packet[7+16*modules],54)
    assert.equal(packet[7+16*(modules+71)],63)
    assert.ok(packet.every(Number.isFinite))
    const {attack,cover,evade} = sim.status()
    assert.equal(attack+cover+evade,fleet)
    assert.ok(sim.status(modules-1))
    assert.equal(sim.status(modules),null)
    assert.ok(sim.step(1).packet.every(Number.isFinite))
  }
})

test('a rock stops the player shot with a flash, not a ship kill or pilot lock',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const {packet,modules} = sim.step(0)
  const camera = new Camera().update(packet,0,aspect,new Set(),0)
  const aim = [camera,aspect,-.85,-.8]
  const hit = pick(sim.models,packet,...aim)
  assert.equal(hit.index,modules)
  assert.equal(sim.pilotAt(...aim),null)
  assert.equal(sim.fire(...aim),false)
  const impact = sim.step(0)
  assert.equal(impact.destroyed,0)
  assert.equal(impact.packet.length,packet.length+24)
  assert.deepEqual([...impact.packet.slice(-8,-5)],hit.point.map(Math.fround))
  assert.equal(sim.step(.15).packet.at(-1)===18,false)
})

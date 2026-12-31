import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {battle} from '../battle/web/simulation.js'
import {Camera} from '../battle/web/camera.js'
import {pilotRows} from '../battle/web/controls.js'

const wasm = await readFile(new URL('../battle/web/battle.wasm',import.meta.url))
const aspect = 16/9

test('inspecting a drive pod follows its live pilot without firing',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const rig = new Camera()
  const packet = sim.step(0).packet.slice()
  const wide = rig.update(packet,0,aspect,new Set(),0)
  const pod = [wide,aspect,470/800-1,1-570/450]
  assert.equal(sim.pilotAt(wide,aspect,0,.96),null)
  const pilot = sim.pilotAt(...pod)
  assert.equal(pilot.core,0)
  rig.follow(pilot)
  assert.deepEqual(sim.step(0).packet,packet)
  const chase = rig.update(packet,0,aspect,new Set(),0)
  const distance = Math.hypot(...chase.eye.map((v,k) => packet[4+k]-v))
  assert.ok(distance>pilot.radius)
  for (let k=0;k<3;k++) {
    assert.ok(Math.abs(chase.eye[k]+distance*chase.direction[k]-packet[4+k])<1e-6)
  }
  assert.ok(sim.fire(...pod))
  sim.step(0)
  assert.equal(sim.pilotAt(...pod),null)
  assert.equal(sim.status(rig.core).core,0)
  rig.select(rig.index+1)
  assert.deepEqual(rig.update(packet,0,aspect,new Set(),0),wide)
  assert.equal(sim.status(rig.core).core,-1)
})

test('pursuit turns across the heading seam, holds on pause and ignores wreck spin',() => {
  const rig = new Camera()
  rig.follow({core:0,radius:1})
  const packet = new Float32Array(20)
  function frame(time,angle) {
    packet.set([Math.sin(angle),0,Math.cos(angle)],16)
    return rig.update(packet,time,aspect,new Set(),.016)
  }
  frame(0,3)
  const turning = frame(.016,-3)
  assert.ok(rig.heading>3 && rig.heading<Math.PI)
  assert.deepEqual(frame(.016,-3),turning)
  const heading = rig.heading
  packet[15] = 1
  packet[4] = 12
  const wreck = frame(.5,.7)
  assert.equal(rig.heading,heading)
  assert.ok(wreck.eye[0]>9)
  rig.select(0)
  assert.equal(rig.core,undefined)
})

test('cover orders distinguish the protected ally from the hostile contact',async t => {
  const sim = await battle(wasm)
  t.after(() => sim.destroy())
  const {packet} = sim.step(1)
  let order
  for (let i=0;i<packet[1];i++) {
    order = sim.status(i)
    if (order.mode===2) break
  }
  assert.equal(order.mode,2)
  assert.ok(order.contact>=0 && order.ally>=0 && order.contact!==order.ally)
  const rows = pilotRows(packet,order)
  assert.ok(rows.includes('Attack '+order.attack+' · Cover '+order.cover+' · Evade '+order.evade))
  assert.ok(rows.some(row => row.startsWith('Protecting ') && row.endsWith('#'+order.ally)))
  assert.ok(rows.some(row => row.startsWith('Target ') && row.endsWith('#'+order.contact)))
})

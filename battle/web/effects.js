// The saved fracture pose and hit share world coordinates. Rotate the
// offset into the current basis so the ember follows a tumbling fragment.
function ember(packet,n,state,at) {
  const x = state[at+24]-state[at+2]
  const y = state[at+25]-state[at+3]
  const z = state[at+26]-state[at+4]
  const position = [packet[n],packet[n+1],packet[n+2]]
  for (let axis=4;axis<=12;axis+=4) {
    const a = at+2+axis
    const offset = x*state[a]+y*state[a+1]+z*state[a+2]
    for (let k=0;k<3;k++) position[k]+=offset*packet[n+axis+k]
  }
  return position
}

const coal = [1,.14,.023]
const laser = [.31,.92,1]

// Attach drive exhaust to local sockets without modifying game memory.
export function dress(packet, models, time, out, shots, state) {
  out.set(packet)
  const count = packet[1]
  let i = packet.length
  const points = []
  let destroyed = 0
  for (let b = 4+16*count; b<packet.length; b+=12) {
    const r = packet[b+3], power = packet[b+11]
    const spot = packet[b]===packet[b+4] && packet[b+1]===packet[b+5] && packet[b+2]===packet[b+6]
    if (spot && r>=.08) out[b+7] = -1
    // Skip dim trail segments and sparks. Thin fast rounds still cast
    // light along their length, not just where their tail used to be.
    if (r*power < .18 || (!spot && r<.08 && power<14)) continue
    points.push({position:out.subarray(b,b+3),end:spot ? undefined : out.subarray(b+4,b+7),
      radius:spot ? r : 0,color:out.subarray(b+8,b+11),intensity:r*power*(spot ? 2.4 : 3.6)})
  }
  let exhaustLimit = out.length - 12*shots.length
  for (const shot of shots) if (shot.terrain) exhaustLimit-=12
  for (let j=0;j<count;j++) {
    const n = 4+16*j, id = packet[n+3], scale = packet[n+7]
    if (id>=54) continue
    if (packet[n+15]) {
      destroyed++
      const at = j*40
      const age = time-state[at+1]
      const fade = 1-age/(3+2*scale)
      if (fade>0 && i+12<=exhaustLimit) {
        const position = ember(packet,n,state,at)
        const heat = fade*fade*(.86+.14*Math.sin(time*19+j))
        const radius = .29*scale
        points.push({position,radius,color:coal,intensity:12*radius*heat})
        out.set([...position,radius,...position,-1,...coal,8*heat],i)
        i+=12
      }
      continue
    }
    if (packet[n+11]) continue
    const hot = id < 30 ? (id>=6 && id<12) || (id>=15 && id<18) || id>=24 : id%6>=3
    const light = id>=42 || (id>=12 && id<18)
    const color = hot ? [1,.128,.022] : [.045,.47,1]
    for (const {position:[x,y,z],radius} of models[id].attachments) {
      if (i+12>exhaustLimit) break
      const r = scale*radius
      const flicker = .89+.07*Math.sin(time*35+i)+.04*Math.sin(time*73+j)
      const length = r*(light ? 11.3 : 6.9)*flicker
      for (let k=0;k<3;k++) {
        const a=n+k
        out[i+k]=packet[a]+scale*(x*packet[a+4]+y*packet[a+8]+(z-.02)*packet[a+12])
        out[i+4+k]=out[i+k]-length*packet[a+12]
      }
      out[i+3]=r*1.1
      out[i+7]=1
      out.set(color,i+8)
      out[i+11]=flicker*(light ? 7.9 : 5)
      i+=12
    }
  }
  for (const {time:born,muzzle,point,terrain} of shots) {
    if (i+12 > out.length) break
    const fade = 1-(time-born)/.14
    if (terrain && i+24<=out.length) {
      out.set([...point,.22,...point,-1,1,.64,.26,27*fade*fade],i)
      points.push({position:point,radius:.22,color:[1,.64,.26],intensity:16*fade*fade})
      i+=12
    }
    points.push({position:muzzle,end:point,color:laser,intensity:2*fade*fade})
    out.set([...muzzle,.019,...point,0,...laser,18*fade*fade],i)
    i+=12
  }
  out[2]+=(i-packet.length)/12
  return {packet:out.subarray(0,i), points, destroyed}
}

// Attach drive exhaust to local sockets without modifying game memory.
export function dress(packet, models, time, out, shots) {
  out.set(packet)
  const count = packet[1]
  let i = packet.length
  const points = []
  let destroyed = 0
  for (let b = 4+16*count; b<packet.length; b+=12) {
    const [x,y,z,r] = packet.subarray(b,b+4)
    const power = packet[b+11]
    if (r < .08) continue
    if (x===packet[b+4] && y===packet[b+5] && z===packet[b+6]) out[b+7] = -1
    if (power < .3) continue
    points.push({position:[x,y,z],color:packet.subarray(b+8,b+11),intensity:r*power*1.8})
  }
  points.sort((a,b) => b.intensity-a.intensity)
  const exhaustLimit = out.length - 12*shots.length
  for (let j=0;j<count;j++) {
    const n = 4+16*j, id = packet[n+3], scale = packet[n+7]
    if (packet[n+15]) destroyed++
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
  for (const {time:born,muzzle,point} of shots) {
    if (i+12 > out.length) break
    const fade = 1-(time-born)/.14
    out.set([...muzzle,.019,...point,0,.31,.92,1,18*fade*fade],i)
    i+=12
  }
  out[2]+=(i-packet.length)/12
  return {packet:out.subarray(0,i), points, destroyed}
}

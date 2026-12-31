// No queue drains: reuse a slot only after the browser finishes mapping it.
// A missing feature (or a saturated ring) means no reading, never a CPU proxy.
export function gpuTimer(device, report, fail) {
  if (!device.features.has('timestamp-query') || !report) return null
  const querySet = device.createQuerySet({type:'timestamp', count:4})
  const result = device.createBuffer({size:32, usage:GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC})
  const ring = Array.from({length:4}, () => device.createBuffer({
    size:32, usage:GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
  }))
  const stamp = i => ({querySet, beginningOfPassWriteIndex:i, endOfPassWriteIndex:i+1})
  const scene = stamp(0), resolve = stamp(2)
  let active = true
  return {
    start(frame) {
      const buffer = ring.find(b => b.mapState === 'unmapped')
      if (!buffer) return null
      return {
        scene, resolve,
        copy(encoder) {
          encoder.resolveQuerySet(querySet,0,4,result,0)
          encoder.copyBufferToBuffer(result,0,buffer,0,32)
        },
        read() {
          buffer.mapAsync(GPUMapMode.READ).then(() => {
            if (!active) return
            const [start,geometry,endPass,finish] = new BigUint64Array(buffer.getMappedRange())
            buffer.unmap()
            if (start > 0n && start <= geometry && geometry <= endPass && endPass <= finish && finish > start) {
              report({frame,gpu:Number(finish-start)/1e6, geometry:Number(geometry-start)/1e6,
                resolve:Number(finish-endPass)/1e6})
            }
          }).catch(error => { if (active) fail(error) })
        }
      }
    },
    destroy() {
      active = false
      querySet.destroy()
      result.destroy()
      for (const b of ring) b.destroy()
    }
  }
}

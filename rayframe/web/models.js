const limit = 1048576

export function decodeModel(data) {
  const [version, count, boxes, sockets] = data
  const end = 4+count*10
  if (version !== 1 || ![count,boxes,sockets].every(n => Number.isInteger(n) && n >= 0) ||
      count === 0 || count%3 || data.length !== end+boxes*9+sockets*4 || !data.every(Number.isFinite)) {
    throw Error('Invalid Rayframe mesh')
  }
  const vertices = data.slice(4,end), proxies = [], attachments = []
  // Conservative sphere about the shared ship origin. Even detached
  // modules rotate and scale about this origin in the submitted pose.
  let radius2 = 0
  for (let j=0;j<vertices.length;j+=10) {
    radius2 = Math.max(radius2,vertices[j]**2+vertices[j+1]**2+vertices[j+2]**2)
  }
  let i = end
  const xyz = k => Array.from(data.subarray(k,k+3))
  for (let j=0;j<boxes;j++,i+=9) proxies.push({min:xyz(i),max:xyz(i+3),color:xyz(i+6)})
  for (let j=0;j<sockets;j++,i+=4) attachments.push({position:xyz(i),radius:data[i+3]})
  return {vertices,proxies,attachments,radius:Math.sqrt(radius2)*1.00001}
}

export function loadModels(exports, write, count) {
  const bytes = limit*4
  const ptr = exports.blood_alloc(bytes,16) >>> 0
  if (!ptr) throw Error('Could not allocate a Rayframe mesh')
  let live = true
  try {
    return Array.from({length:count},(_,i) => {
      live = false
      const size = write(i,ptr,limit)
      live = true
      if (size < 4 || size > limit || !Number.isInteger(size)) throw Error('Blood rejected model '+i)
      return decodeModel(new Float32Array(exports.memory.buffer,ptr,size))
    })
  } finally {
    if (live) exports.blood_free(ptr,bytes)
  }
}

// Preorder, stackless BVHs. The first child always follows its parent.
// A miss jumps to the first node after the entire subtree.
function bounds(items, begin, end) {
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity]
  for (let i=begin;i<end;i++) {
    const box = items[i]
    for (let k=0;k<3;k++) {
      min[k] = Math.min(min[k],box.min[k])
      max[k] = Math.max(max[k],box.max[k])
    }
  }
  return {min,max}
}

function area({min,max}) {
  const a = max[0]-min[0], b = max[1]-min[1], c = max[2]-min[2]
  return a*b+b*c+c*a
}

const center = (b,k) => (b.min[k]+b.max[k])*.5
const byAxis = [0,1,2].map(k => (a,b) => center(a,k)-center(b,k))

// Large static meshes pay a little more at load to keep ray tests cheap.
// The much smaller, moving instance tree uses median splits instead.
function split(items, box, staticMesh) {
  let axis = 0
  for (let k=1;k<3;k++) {
    if (box.max[k]-box.min[k] > box.max[axis]-box.min[axis]) axis=k
  }
  items.sort(byAxis[axis])
  let mid = items.length>>1
  if (staticMesh && items.length>=10) {
    let best = Infinity
    for (let i=1;i<8;i++) {
      const pivot = Math.floor(items.length*i/8)
      const cost = pivot*area(bounds(items,0,pivot))+(items.length-pivot)*area(bounds(items,pivot,items.length))
      if (cost<best) {
        best = cost
        mid = pivot
      }
    }
  }
  return mid
}

function visit(items, tree, leaf, limit) {
  const index = tree.length/8
  const box = bounds(items,0,items.length)
  tree.push(...box.min,0,...box.max,-1)
  if (items.length <= limit) {
    tree[index*8+7] = leaf(items)
  } else {
    const mid = split(items,box,limit>1)
    visit(items.slice(0,mid),tree,leaf,limit)
    visit(items.slice(mid),tree,leaf,limit)
  }
  tree[index*8+3] = tree.length/8
  return box
}

export function acceleration({mesh,ranges}) {
  const triangles = [], nodes = []
  function leaf(items) {
    const index = triangles.length/12
    for (const {offset:i} of items) {
      const emission = Math.max(1,-mesh[i+9])
      for (let v=0;v<3;v++) {
        for (let k=0;k<3;k++) triangles.push(mesh[i+v*10+k]-(v ? mesh[i+k] : 0))
        triangles.push(mesh[i+6+v]*emission)
      }
    }
    // Up to 4 triangles per leaf. A single exact float carries both fields.
    return index*8+items.length
  }
  const models = ranges.map(({vertex,count}) => {
    const items = []
    for (let i=vertex*10; i<(vertex+count)*10; i+=30) {
      const min = [], max = []
      for (let k=0;k<3;k++) {
        min.push(Math.min(mesh[i+k],mesh[i+10+k],mesh[i+20+k])-.0001)
        max.push(Math.max(mesh[i+k],mesh[i+10+k],mesh[i+20+k])+.0001)
      }
      items.push({min,max,offset:i})
    }
    const root = nodes.length/8
    return {...visit(items,nodes,leaf,4),root}
  })
  if (triangles.length/12 >= 2**21) throw Error('Triangle BVH exceeds packed index range')
  return {models,triangles:new Float32Array(triangles),nodes:new Float32Array(nodes)}
}

export function instances(packet, models) {
  const items = []
  for (let i=0;i<packet[1];i++) {
    const p = 4+i*16
    const box = models[packet[p+3]]
    const min = [], max = []
    for (let k=0;k<3;k++) {
      let lo = packet[p+k], hi = lo
      for (let j=0;j<3;j++) {
        const factor = packet[p+4+j*4+k]*packet[p+7]
        const a = factor*box.min[j], b = factor*box.max[j]
        lo += Math.min(a,b)
        hi += Math.max(a,b)
      }
      min.push(lo)
      max.push(hi)
    }
    items.push({min,max,id:i})
  }
  const tree = []
  if (items.length) visit(items,tree,([item]) => item.id,1)
  // No skip field needed for a leaf. Store its local tree's root instead.
  for (let i=0;i<tree.length;i+=8) {
    const id = tree[i+7]
    if (id>=0) tree[i+3] = models[packet[7+id*16]].root
  }
  return new Float32Array(tree)
}

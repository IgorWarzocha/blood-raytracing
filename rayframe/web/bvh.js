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

// Static meshes pay a little more at load to keep ray tests cheap.
function split(items, box) {
  let axis = 0
  for (let k=1;k<3;k++) {
    if (box.max[k]-box.min[k] > box.max[axis]-box.min[axis]) axis=k
  }
  items.sort(byAxis[axis])
  let mid = items.length>>1
  if (items.length>=10) {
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

function visit(items, tree, leaf) {
  const index = tree.length/8
  const box = bounds(items,0,items.length)
  tree.push(...box.min,0,...box.max,-1)
  if (items.length <= 4) {
    tree[index*8+7] = leaf(items)
  } else {
    const mid = split(items,box)
    visit(items.slice(0,mid),tree,leaf)
    visit(items.slice(mid),tree,leaf)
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
    return {...visit(items,nodes,leaf),root}
  })
  if (triangles.length/12 >= 2**21) throw Error('Triangle BVH exceeds packed index range')
  return {models,triangles:new Float32Array(triangles),nodes:new Float32Array(nodes)}
}

// Transforms change every frame. Rebuild a compact tree in spatial order
// without sorting arrays of objects or allocating per instance. Each leaf
// stores the local mesh root in place of the internal node's skip address.
export function instanceTree(models) {
  let order = new Uint32Array(0)
  let boxes, tree
  function branch(begin,end,node,depth) {
    const i = node*8
    if (end-begin===1) {
      const box = order[begin]
      for (let k=0;k<8;k++) tree[i+k] = boxes[box+k]
      return
    }
    let x=Infinity, y=Infinity, z=Infinity, X=-Infinity, Y=-Infinity, Z=-Infinity
    for (let j=begin;j<end;j++) {
      const b = order[j]
      x=Math.min(x,boxes[b]); X=Math.max(X,boxes[b+4])
      y=Math.min(y,boxes[b+1]); Y=Math.max(Y,boxes[b+5])
      z=Math.min(z,boxes[b+2]); Z=Math.max(Z,boxes[b+6])
    }
    tree[i]=x; tree[i+1]=y; tree[i+2]=z
    tree[i+3]=node+2*(end-begin)-1
    tree[i+4]=X; tree[i+5]=Y; tree[i+6]=Z
    tree[i+7]=-1
    const axis = X-x>Y-y ? (X-x>Z-z ? 0 : 2) : (Y-y>Z-z ? 1 : 2)
    const cut = tree[i+axis]+tree[i+4+axis]
    let mid = begin
    for (let j=begin;j<end;j++) {
      const box = order[j], b = box+axis
      if (boxes[b]+boxes[b+4]<cut) {
        order[j]=order[mid]
        order[mid++]=box
      }
    }
    // Overlapping centres or pathological distributions still terminate.
    if (mid===begin || mid===end || depth>=24) mid = (begin+end)>>1
    branch(begin,mid,node+1,depth+1)
    branch(mid,end,node+2*(mid-begin),depth+1)
  }

  return packet => {
    const count = packet[1]
    if (!count) return new Float32Array()
    if (order.length<count) {
      order = new Uint32Array(count)
      boxes = new Float32Array(count*8)
      tree = new Float32Array((count*2-1)*8)
    }
    for (let i=0;i<count;i++) {
      const p = 4+i*16, b = i*8
      const box = models[packet[p+3]]
      order[i] = b
      for (let k=0;k<3;k++) {
        let lo = packet[p+k], hi = lo
        for (let j=0;j<3;j++) {
          const factor = packet[p+4+j*4+k]*packet[p+7]
          const l = factor*box.min[j], h = factor*box.max[j]
          lo += Math.min(l,h)
          hi += Math.max(l,h)
        }
        boxes[b+k]=lo
        boxes[b+4+k]=hi
      }
      boxes[b+3]=box.root
      boxes[b+7]=i
    }
    branch(0,count,0,0)
    return tree.subarray(0,(count*2-1)*8)
  }
}

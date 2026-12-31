import {cross, norm} from './scene.js'

// Convert normalized device coordinates (up is positive) into a world ray.
export function screenRay(camera, aspect, x, y) {
  const forward = norm(camera.direction)
  const right = norm(cross(camera.up ?? [0,1,0],forward))
  const up = cross(forward,right)
  const slope = Math.tan((camera.fov ?? .9)*.5)
  return norm(forward.map((f,k) => f+slope*(right[k]*aspect*x+up[k]*y)))
}

// Möller–Trumbore, as in the GPU tracer. Test actual triangles (both sides),
// not interiors or proxy volumes, so a wing can be shot clean off its strut.
function intersect(v, [ox,oy,oz], [dx,dy,dz], near, limit) {
  let t = limit
  for (let i=0; i<v.length; i+=30) {
    const ax = v[i], ay = v[i+1], az = v[i+2]
    const ex = v[i+10]-ax, ey = v[i+11]-ay, ez = v[i+12]-az
    const fx = v[i+20]-ax, fy = v[i+21]-ay, fz = v[i+22]-az
    const hx = dy*fz-dz*fy, hy = dz*fx-dx*fz, hz = dx*fy-dy*fx
    const det = ex*hx+ey*hy+ez*hz
    if (Math.abs(det)<1e-10) continue
    const x = ox-ax, y = oy-ay, z = oz-az
    const u = (x*hx+y*hy+z*hz)/det
    if (u<0 || u>1) continue
    const qx = y*ez-z*ey, qy = z*ex-x*ez, qz = x*ey-y*ex
    const b = (dx*qx+dy*qy+dz*qz)/det
    if (b<0 || u+b>1) continue
    const distance = (fx*qx+fy*qy+fz*qz)/det
    if (distance>near && distance<t) t=distance
  }
  return t
}

export function pick(models, packet, camera, aspect, x, y) {
  const direction = screenRay(camera,aspect,x,y)
  const forward = norm(camera.direction)
  const near = (camera.near ?? .08)/direction.reduce((s,d,i) => s+d*forward[i],0)
  let index = -1, distance = Infinity
  for (let j=0;j<packet[1];j++) {
    const p = 4+j*16
    const model = models[packet[p+3]]
    if (model.radius !== undefined) {
      const x = packet[p]-camera.eye[0], y = packet[p+1]-camera.eye[1], z = packet[p+2]-camera.eye[2]
      const t = x*direction[0]+y*direction[1]+z*direction[2]
      const r = model.radius*packet[p+7]
      if (t+r<near || t-r>distance || x*x+y*y+z*z-t*t>r*r) continue
    }
    const local = ([a,b,c]) => [4,8,12].map(k =>
      (a*packet[p+k]+b*packet[p+k+1]+c*packet[p+k+2])/packet[p+7])
    const origin = local(camera.eye.map((v,k) => v-packet[p+k]))
    const hit = intersect(model.vertices,origin,local(direction),near,distance)
    if (hit<distance) {
      distance = hit
      index = j
    }
  }
  const point = camera.eye.map((v,k) => v+direction[k]*(index<0 ? 500 : distance))
  return {index,distance,point,direction}
}

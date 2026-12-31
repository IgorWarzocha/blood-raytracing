import { acceleration, instanceTree } from './bvh.js'
import { capacity, uniformFloats, uniforms, unpack } from './scene.js'
import { gpuTimer } from './timer.js'
import { pipelines, group, skyMap } from './pipelines.js'
import { targets } from './targets.js'

const offsets = [[0,-1/6],[-.25,1/6],[.25,-.389],[-.375,-.056],
                 [.125,.278],[-.125,-.278],[.375,.056],[-.4375,.389]]

export async function webGPU(canvas, geo, sky, options) {
  const {onTiming, onError, powerPreference} = options
  const adapter = await navigator.gpu?.requestAdapter({powerPreference})
  if (!adapter || adapter.info?.isFallbackAdapter) throw Error('No hardware WebGPU adapter')
  const timed = onTiming && adapter.features.has('timestamp-query')
  const device = await adapter.requestDevice({requiredFeatures:timed ? ['timestamp-query'] : []})
  let active = true, running = false, startupError
  function fail(error) {
    if (active) {
      active = false
      if (running) onError(error)
      else startupError = error
    }
  }
  device.lost.then(info => { if (info.reason !== 'destroyed') fail(Error(info.message || 'GPU lost')) })
  device.addEventListener('uncapturederror',event => fail(event.error))
  try {
    const format = navigator.gpu.getPreferredCanvasFormat()
    device.pushErrorScope('out-of-memory')
    device.pushErrorScope('validation')
    const pipe = await pipelines(device,format,options.shaders)
    const timer = gpuTimer(device,onTiming,fail)
    const render = setup(device,pipe,geo,sky,timer)
    const validation = await device.popErrorScope()
    const oom = await device.popErrorScope()
    if (validation || oom) throw validation || oom
    if (startupError) throw startupError
    const context = canvas.getContext('webgpu')
    if (!context) throw Error('WebGPU canvas unavailable')
    options.claimed()
    device.pushErrorScope('validation')
    context.configure({device,format,alphaMode:'opaque'})
    const configError = await device.popErrorScope()
    if (configError || startupError) throw configError || startupError
    running = true
    return {
      backend:'WebGPU', vendor:adapter.info?.vendor, timed:!!timer,
      draw(packet, camera, settings) {
        if (!active) throw Error('WebGPU renderer is closed')
        return render(context.getCurrentTexture(),packet,camera,settings)
      },
      destroy() {
        active = false
        timer?.destroy()
        context.unconfigure()
        device.destroy()
      }
    }
  } catch (error) {
    active = false
    device.destroy()
    throw error
  }
}

function setup(device, pipe, geo, sky, timer) {
  const {queue} = device
  const {VERTEX,UNIFORM,STORAGE,COPY_DST} = GPUBufferUsage
  const allocate = (usage, size) => device.createBuffer({size,usage:usage|COPY_DST})
  const mesh = allocate(VERTEX,geo.mesh.byteLength)
  const proxies = allocate(STORAGE,geo.boxes.byteLength)
  queue.writeBuffer(mesh,0,geo.mesh)
  queue.writeBuffer(proxies,0,geo.boxes)
  const bvh = acceleration(geo)
  const worldTree = instanceTree(bvh.models)
  const nodes = allocate(STORAGE,bvh.nodes.byteLength)
  const triangles = allocate(STORAGE,bvh.triangles.byteLength)
  const world = allocate(STORAGE,capacity*4)
  queue.writeBuffer(nodes,0,bvh.nodes)
  queue.writeBuffer(triangles,0,bvh.triangles)
  const globals = allocate(UNIFORM,uniformFloats*4)
  const post = allocate(UNIFORM,16)
  const instances = [allocate(STORAGE,capacity*4),allocate(STORAGE,capacity*4)]
  const beams = allocate(VERTEX,capacity*4)
  const data = new Float32Array(uniformFloats)
  const poses = new Float32Array(capacity), effects = new Float32Array(capacity)
  const environment = skyMap(device,sky).createView()
  const filter = {magFilter:'linear',minFilter:'linear'}
  const repeat = device.createSampler({...filter,addressModeU:'repeat',mipmapFilter:'linear'})
  const sampler = device.createSampler(filter)
  const groups = instances.map((buffer,i) => group(device,pipe.layout,[
    {buffer:globals},repeat,environment,{buffer},{buffer:instances[1-i]},{buffer:proxies},
    {buffer:nodes},{buffer:triangles},{buffer:world}
  ]))
  let frame = 0, targetsNow, valid = false, previousCount = 0
  return (texture, packet, camera, settings) => {
    const {scale, rays, temporal, reset, lights} = settings
    const screen = [texture.width,texture.height]
    const size = screen.map(n => Math.max(1,Math.round(n*scale)))
    if (!targetsNow || screen.some((n,i) => n !== targetsNow.screen[i] || size[i] !== targetsNow.size[i])) {
      targetsNow?.destroy()
      targetsNow = targets(device,pipe,screen,size,post,sampler)
      valid = false
    }
    const {draws,count,beams:segments} = unpack(packet,geo.ranges,poses,effects)
    if (rays && count) queue.writeBuffer(world,0,worldTree(packet))
    const phase = frame % 2
    const reuse = valid && !reset && temporal && previousCount === count
    const [x,y] = temporal ? offsets[frame % offsets.length] : [0,0]
    const jitter = [2*x/size[0],2*y/size[1]]
    uniforms(data,camera,...size,jitter,count,rays,lights)
    if (!reuse) data.copyWithin(16,0,16)
    queue.writeBuffer(globals,0,data)
    queue.writeBuffer(post,0,new Float32Array([jitter[0]*.5,-jitter[1]*.5,Number(reuse),.19+(1-scale)*.55]))
    queue.writeBuffer(instances[phase],0,poses,0,count*16)
    if (!reuse) queue.writeBuffer(instances[1-phase],0,poses,0,count*16)
    if (segments) queue.writeBuffer(beams,0,effects,0,segments*12)
    const timing = timer?.start(frame)
    const encoder = device.createCommandEncoder()
    const pass = targetsNow.scene(encoder,timing?.scene)
    pass.setBindGroup(0,groups[phase])
    pass.setPipeline(pipe.depth)
    pass.setVertexBuffer(0,mesh)
    for (const {model,start,size} of draws) pass.draw(model.count,size,model.vertex,start)
    pass.setPipeline(pipe.mesh)
    for (const {model,start,size} of draws) pass.draw(model.count,size,model.vertex,start)
    pass.setPipeline(pipe.sky)
    pass.draw(3)
    if (segments) {
      pass.setPipeline(pipe.beam)
      pass.setVertexBuffer(0,beams)
      pass.draw(6,segments)
    }
    pass.end()
    targetsNow.finish(encoder,texture.createView(),phase,timing?.resolve)
    timing?.copy(encoder)
    queue.submit([encoder.finish()])
    timing?.read()
    valid = temporal
    previousCount = count
    frame++
    return size
  }
}

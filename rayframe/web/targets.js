import { group } from './pipelines.js'

const attachment = view => ({view,loadOp:'clear',storeOp:'store'})
const depth = view => ({view,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'})

export function targets(device, pipes, screen, size, params, sampler) {
  const textures = []
  function texture(size, format = 'rgba16float') {
    const t = device.createTexture({size,format,
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT})
    textures.push(t)
    return t.createView()
  }
  const small = size.map(n => Math.ceil(n/4))
  const color = texture(size), velocity = texture(size,'rg16float')
  const z = texture(size,'depth24plus')
  const halo = texture(small), scratch = texture(small)
  const history = [texture(screen),texture(screen)]
  const axes = [[1/small[0],0],[0,1/small[1]]].map(dir => {
    const buffer = device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
    device.queue.writeBuffer(buffer,0,new Float32Array([...dir,0,0]))
    return buffer
  })
  const bind = (pipe, ...inputs) => group(device,pipe.getBindGroupLayout(0),[sampler,...inputs])
  const down = group(device,pipes.downsample.getBindGroupLayout(0),[null,color])
  const x = bind(pipes.blur,halo,null,null,null,{buffer:axes[0]})
  const y = bind(pipes.blur,scratch,null,null,null,{buffer:axes[1]})
  const resolve = history.map(prev => bind(pipes.resolve,color,velocity,prev,halo,{buffer:params}))
  return {
    size,
    screen,
    scene(encoder, timestampWrites) {
      return encoder.beginRenderPass({colorAttachments:[attachment(color),attachment(velocity)],
        depthStencilAttachment:depth(z),timestampWrites})
    },
    finish(encoder, canvas, phase, stamps) {
      filter(encoder, pipes.downsample, down, [attachment(halo)])
      filter(encoder, pipes.blur, x, [attachment(scratch)])
      filter(encoder, pipes.blur, y, [attachment(halo)])
      filter(encoder, pipes.resolve, resolve[phase],
        [attachment(canvas),attachment(history[1-phase])], stamps)
    },
    destroy() {
      for (const resource of [...textures,...axes]) resource.destroy()
    }
  }
}

function filter(encoder, pipeline, bindings, colorAttachments, timestampWrites) {
  const pass = encoder.beginRenderPass({colorAttachments,timestampWrites})
  pass.setPipeline(pipeline)
  pass.setBindGroup(0,bindings)
  pass.draw(3)
  pass.end()
}

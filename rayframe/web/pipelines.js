async function source(name, shaders) {
  if (shaders?.[name] != null) return shaders[name]
  const response = await fetch(new URL(name,import.meta.url))
  if (!response.ok) throw Error(name + ': HTTP ' + response.status)
  return response.text()
}

async function shader(device, name, shaders) {
  const module = device.createShaderModule({code:await source(name,shaders), label:name})
  const {messages} = await module.getCompilationInfo()
  const errors = messages.filter(m => m.type === 'error')
  if (errors.length) throw Error(errors.map(m => name+':'+m.lineNum+' '+m.message).join('\n'))
  return module
}

const hdr = {format:'rgba16float'}
const motion = {format:'rg16float'}
const geometry = {
  arrayStride:40,
  attributes:[
    {shaderLocation:0, offset:0, format:'float32x3'},
    {shaderLocation:1, offset:12, format:'float32x3'},
    {shaderLocation:2, offset:24, format:'float32x4'}
  ]
}
const effects = {
  arrayStride:48, stepMode:'instance',
  attributes:[0,1,2].map(i => ({shaderLocation:i, offset:16*i, format:'float32x4'}))
}

export async function pipelines(device, format, shaders) {
  const [world,post] = await Promise.all([shader(device,'scene.wgsl',shaders),shader(device,'resolve.wgsl',shaders)])
  const {VERTEX,FRAGMENT} = GPUShaderStage
  const both = VERTEX|FRAGMENT
  const layout = device.createBindGroupLayout({entries:[
    {binding:0, visibility:both, buffer:{}},
    {binding:1, visibility:FRAGMENT, sampler:{}},
    {binding:2, visibility:FRAGMENT, texture:{}},
    ...[3,4,5,6,7,8].map(binding => ({binding,visibility:both,buffer:{type:'read-only-storage'}}))
  ]})
  const shared = device.createPipelineLayout({bindGroupLayouts:[layout]})
  const surface = (name,buffers,depthWriteEnabled,targets = [hdr,motion]) =>
    device.createRenderPipelineAsync({
      label:name, layout:shared,
      vertex:{module:world,entryPoint:(name==='depth'?'mesh':name)+'Vertex',buffers},
      primitive:{frontFace:'cw',cullMode:buffers[0]===geometry?'back':'none'},
      fragment:{module:world,entryPoint:name+'Pixel',targets},
      depthStencil:{format:'depth24plus',depthWriteEnabled,depthCompare:name==='mesh'?'equal':'less-equal'}
    })
  const filter = (name,targets = [hdr]) => device.createRenderPipelineAsync({
    label:name, layout:'auto', vertex:{module:post,entryPoint:'quad'},
    fragment:{module:post,entryPoint:name,targets}
  })
  const [sky,mesh,depth,beam,downsample,blur,resolve] = await Promise.all([
    surface('sky',[],false), surface('mesh',[geometry],false),
    surface('depth',[geometry],true,[{...hdr,writeMask:0},{...motion,writeMask:0}]),
    surface('beam',[effects],false,[
      {...hdr,blend:{color:{srcFactor:'one',dstFactor:'one'},
                     alpha:{srcFactor:'zero',dstFactor:'one-minus-src-alpha'}}},
      {...motion,writeMask:0}
    ]),
    filter('downsample'), filter('blur'), filter('resolve',[{format},hdr])
  ])
  return {layout,sky,mesh,depth,beam,downsample,blur,resolve}
}

export function group(device, layout, resources) {
  const entries = []
  resources.forEach((resource,binding) => {
    if (resource) entries.push({binding,resource})
  })
  return device.createBindGroup({layout,entries})
}

export function skyMap(device, bitmap) {
  if (!bitmap) return device.createTexture({
    size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING
  })
  const mipLevelCount = Math.min(7,1+Math.floor(Math.log2(Math.max(bitmap.width,bitmap.height))))
  const sky = device.createTexture({
    size:[bitmap.width, bitmap.height], mipLevelCount, format:'rgba8unorm',
    usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
  })
  let src = bitmap
  for (let mipLevel=0; mipLevel<mipLevelCount; mipLevel++) {
    const size = [Math.max(1,bitmap.width>>mipLevel), Math.max(1,bitmap.height>>mipLevel)]
    if (mipLevel) {
      const canvas = new OffscreenCanvas(...size)
      canvas.getContext('2d').drawImage(src,0,0,...size)
      src = canvas
    }
    device.queue.copyExternalImageToTexture({source:src},{texture:sky,mipLevel},size)
  }
  return sky
}

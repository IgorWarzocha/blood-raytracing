import {capacity, uniformFloats, uniforms, unpack} from './scene.js'

async function source(name, shaders) {
  if (shaders?.[name] != null) return shaders[name]
  const response = await fetch(new URL(name,import.meta.url))
  if (!response.ok) throw Error(name+': HTTP '+response.status)
  return response.text()
}

function programs(gl, own, scene, post, hdr) {
  // Keep dark gradients on devices without half-float render targets.
  const transfer = hdr ?
    'vec4 encode(vec3 c){return vec4(c,1);} vec3 decode(vec3 c){return c;}' :
    'vec4 encode(vec3 c){return vec4(sqrt(c)*.25,1);} vec3 decode(vec3 c){return c*c*16.;}'
  function link(code, name) {
    const program = own(gl.createProgram(),gl.deleteProgram)
    for (const stage of [gl.VERTEX_SHADER,gl.FRAGMENT_SHADER]) {
      const shader = gl.createShader(stage)
      const vertex = stage === gl.VERTEX_SHADER ? '#define VERTEX\n' : ''
      gl.shaderSource(shader,'#version 300 es\n#define '+name+'\n'+vertex+'precision highp float;\n'+transfer+'\n'+code)
      gl.compileShader(shader)
      gl.attachShader(program,shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(program).map(s => gl.getShaderInfoLog(s))
      throw Error(name+': '+logs.join('\n')+gl.getProgramInfoLog(program))
    }
    return program
  }
  const mesh = link(scene,'MESH'), sky = link(scene,'SKY'), beam = link(scene,'BEAM')
  const down = link(post,'DOWN'), blur = link(post,'BLUR'), resolve = link(post,'RESOLVE')
  gl.useProgram(resolve)
  gl.uniform1i(gl.getUniformLocation(resolve,'halo'),1)
  return {mesh,sky,beam,down,blur,resolve,
    axis:gl.getUniformLocation(blur,'axis'),sharp:gl.getUniformLocation(resolve,'axis')}
}

function texture(gl, own) {
  const tex = own(gl.createTexture(),gl.deleteTexture)
  gl.bindTexture(gl.TEXTURE_2D,tex)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
  return tex
}

function targets(gl, own, hdr, pipe) {
  const depth = own(gl.createRenderbuffer(),gl.deleteRenderbuffer)
  gl.bindRenderbuffer(gl.RENDERBUFFER,depth)
  function target() {
    const color = texture(gl,own)
    const fbo = own(gl.createFramebuffer(),gl.deleteFramebuffer)
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0)
    return {color,fbo}
  }
  const scene = target()
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth)
  const halo = target(), scratch = target()
  let width, height, w, h
  function resize(t, x, y) {
    gl.bindTexture(gl.TEXTURE_2D,t.color)
    gl.texImage2D(gl.TEXTURE_2D,0,hdr ? gl.RGBA16F : gl.RGBA8,x,y,0,gl.RGBA,hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,null)
    gl.bindFramebuffer(gl.FRAMEBUFFER,t.fbo)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw Error('Incomplete WebGL render target')
    }
  }
  function filter(program, input, output, location, x, y) {
    gl.bindFramebuffer(gl.FRAMEBUFFER,output)
    gl.useProgram(program)
    if (location) gl.uniform2f(location,x,y)
    gl.bindTexture(gl.TEXTURE_2D,input)
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
  return {
    begin(x,y) {
      if (width !== x || height !== y) {
        w = Math.ceil(x/4)
        h = Math.ceil(y/4)
        gl.bindRenderbuffer(gl.RENDERBUFFER,depth)
        gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,x,y)
        resize(scene,x,y)
        resize(halo,w,h)
        resize(scratch,w,h)
        width = x
        height = y
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,scene.fbo)
      gl.viewport(0,0,width,height)
      gl.enable(gl.DEPTH_TEST)
      gl.depthMask(true)
      gl.clear(gl.DEPTH_BUFFER_BIT)
    },
    finish(scale) {
      gl.disable(gl.DEPTH_TEST)
      gl.viewport(0,0,w,h)
      filter(pipe.down,scene.color,halo.fbo)
      filter(pipe.blur,halo.color,scratch.fbo,pipe.axis,1/w,0)
      filter(pipe.blur,scratch.color,halo.fbo,pipe.axis,0,1/h)
      gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D,halo.color)
      gl.activeTexture(gl.TEXTURE0)
      filter(pipe.resolve,scene.color,null,pipe.sharp,.19+(1-scale)*.55,0)
    }
  }
}

function geometryPass(gl, own, pipe, geo, sky) {
  const environment = texture(gl,own)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,6)
  if (sky) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,sky)
  else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
  gl.generateMipmap(gl.TEXTURE_2D)

  function buffer(target, data, usage) {
    const buf = own(gl.createBuffer(),gl.deleteBuffer)
    gl.bindBuffer(target,buf)
    gl.bufferData(target,data,usage)
    return buf
  }
  function attribute(index, size, stride, offset, divisor) {
    gl.enableVertexAttribArray(index)
    gl.vertexAttribPointer(index,size,gl.FLOAT,false,stride,offset)
    gl.vertexAttribDivisor(index,divisor)
  }
  const frame = new Float32Array(uniformFloats)
  const globals = buffer(gl.UNIFORM_BUFFER,frame.byteLength,gl.DYNAMIC_DRAW)
  gl.bindBufferBase(gl.UNIFORM_BUFFER,0,globals)
  const poses = new Float32Array(capacity), effects = new Float32Array(capacity)
  const mesh = own(gl.createVertexArray(),gl.deleteVertexArray)
  gl.bindVertexArray(mesh)
  buffer(gl.ARRAY_BUFFER,geo.mesh,gl.STATIC_DRAW)
  attribute(0,3,40,0,0)
  attribute(1,3,40,12,0)
  attribute(2,4,40,24,0)
  const instances = buffer(gl.ARRAY_BUFFER,poses.byteLength,gl.STREAM_DRAW)
  const beam = own(gl.createVertexArray(),gl.deleteVertexArray)
  gl.bindVertexArray(beam)
  const segments = buffer(gl.ARRAY_BUFFER,effects.byteLength,gl.STREAM_DRAW)
  for (let i=0;i<3;i++) attribute(i,4,48,i*16,1)
  gl.depthFunc(gl.LEQUAL)
  gl.blendFunc(gl.ONE,gl.ONE)

  return (packet,camera,size,lights) => {
    const {draws,count,beams} = unpack(packet,geo.ranges,poses,effects)
    uniforms(frame,camera,...size,[0,0],count,0,lights)
    gl.bufferSubData(gl.UNIFORM_BUFFER,0,frame)
    gl.bindTexture(gl.TEXTURE_2D,environment)
    gl.bindVertexArray(mesh)
    gl.useProgram(pipe.mesh)
    gl.bindBuffer(gl.ARRAY_BUFFER,instances)
    if (count) gl.bufferSubData(gl.ARRAY_BUFFER,0,poses,0,count*16)
    for (const {model,start,size} of draws) {
      // WebGL 2 has no base instance. Advance only the pose attributes.
      for (let i=0;i<4;i++) attribute(3+i,4,64,start*64+i*16,1)
      gl.drawArraysInstanced(gl.TRIANGLES,model.vertex,model.count,size)
    }
    gl.depthMask(false)
    gl.bindVertexArray(null)
    gl.useProgram(pipe.sky)
    gl.drawArrays(gl.TRIANGLES,0,3)
    if (beams) {
      gl.useProgram(pipe.beam)
      gl.bindVertexArray(beam)
      gl.bindBuffer(gl.ARRAY_BUFFER,segments)
      gl.bufferSubData(gl.ARRAY_BUFFER,0,effects,0,beams*12)
      gl.enable(gl.BLEND)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,beams)
      gl.disable(gl.BLEND)
      gl.bindVertexArray(null)
    }
  }
}

export async function webGL(canvas, geo, sky, options) {
  const [scene,post] = await Promise.all([
    source('gl-scene.glsl',options.shaders),source('gl-post.glsl',options.shaders)
  ])
  const gl = canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,powerPreference:options.powerPreference})
  if (!gl) throw Error('WebGL 2 unavailable')
  const cleanup = []
  function own(object, release) {
    if (!object) throw Error('WebGL resource allocation failed')
    cleanup.push(() => release.call(gl,object))
    return object
  }
  let active = true
  function lost() {
    active = false
    options.onError(Error('WebGL context lost'))
  }
  function destroy() {
    if (!active && !cleanup.length) return
    active = false
    canvas.removeEventListener('webglcontextlost',lost)
    gl.useProgram(null)
    while (cleanup.length) cleanup.pop()()
  }
  try {
    canvas.addEventListener('webglcontextlost',lost)
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR)
    const hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
    const pipe = programs(gl,own,scene,post,hdr)
    const render = geometryPass(gl,own,pipe,geo,sky)
    const output = targets(gl,own,hdr,pipe)
    return {
      backend:'WebGL 2',vendor,timed:false,destroy,
      draw(packet,camera,{scale,lights}) {
        if (!active) throw Error('WebGL renderer is closed')
        const size = [gl.drawingBufferWidth,gl.drawingBufferHeight].map(n => Math.max(1,Math.round(n*scale)))
        output.begin(...size)
        render(packet,camera,size,lights)
        output.finish(scale)
        return size
      }
    }
  } catch (error) {
    destroy()
    throw error
  }
}

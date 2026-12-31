import {geometry, Resolution} from './scene.js'
import {webGPU} from './webgpu.js'
import {webGL} from './gl.js'
export {frameSource, capacity} from './scene.js'
export {loadModels} from './models.js'
export {pick, screenRay} from './pick.js'

// The caller owns the canvas, its resolution, game time, inputs and frame loop.
// The renderer owns its device, history, timing and internal render targets.
export async function createRenderer(canvas, {
  models, sky, backend = 'auto', shaders, powerPreference = 'low-power',
  replaceCanvas, onTiming, onError = console.error, onFallback = console.warn
}) {
  if (!models?.length) throw Error('Supply at least one model')
  if (!['auto','webgpu','webgl'].includes(backend)) throw Error('Invalid graphics backend')
  const geo = geometry(models)
  const resolution = new Resolution()
  let auto = true, driver, claimed = false
  const options = {powerPreference, shaders, onError, claimed() { claimed = true }, onTiming(sample) {
    if (auto) resolution.sample(sample.gpu,true)
    onTiming?.(sample)
  }}
  if (backend !== 'webgl') {
    try {
      driver = await webGPU(canvas,geo,sky,options)
    } catch (error) {
      if (backend === 'webgpu' || (claimed && !replaceCanvas)) throw error
      // A canvas cannot switch context types once getContext has succeeded.
      if (claimed) canvas = replaceCanvas(canvas)
      onFallback(error)
    }
  }
  driver ??= await webGL(canvas,geo,sky,options)
  return {
    backend:driver.backend, vendor:driver.vendor, timed:driver.timed,
    destroy:driver.destroy,
    draw(packet, camera, {
      scale = 'auto', rays = 2, temporal = true, reset = false, lights = {}, frameMs
    } = {}) {
      if (scale !== 'auto' && !(Number.isFinite(scale) && scale>0 && scale<=1)) throw Error('Invalid render scale')
      if (![0,1,2,3].includes(rays)) throw Error('Invalid ray mode')
      auto = scale === 'auto'
      if (auto && !driver.timed) resolution.sample(frameMs,false)
      return driver.draw(packet,camera,{scale:auto ? resolution.scale : scale, rays,temporal,reset,lights})
    }
  }
}

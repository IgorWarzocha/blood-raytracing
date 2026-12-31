// Optional GPU regression: node tests/bloom.cjs (WebGL), VULKAN=1 node tests/bloom.cjs (WebGPU).
const assert = require('node:assert/strict')
const {join} = require('node:path')
const {test} = require('node:test')
const {chromium} = require('playwright')

async function profiles(backend) {
  const {createRenderer} = await import('/index.js')
  const canvas = document.querySelector('canvas')
  const renderer = await createRenderer(canvas,{backend,models:[{vertices:new Float32Array(30)}]})
  const camera = {eye:[0,0,0],direction:[0,0,1],fov:Math.PI/2}
  const {width,height} = canvas
  const ctx = new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true})
  try {
    // At z = half the canvas height, one world unit is one pixel. Move a
    // thin shot across the entire four-pixel downsampling grid in half steps.
    return Array.from({length:8},(_,i) => {
      const y = i/2, z = height/2
      const packet = new Float32Array([1,0,1,0,-100,y,z,.16,100,y,z,0,.025,.64,1,14])
      renderer.draw(packet,camera,{rays:0,scale:1,temporal:false})
      ctx.drawImage(canvas,0,0)
      const column = ctx.getImageData(Math.floor(width/2),0,1,height).data
      const blue = row => column[row*4+2]
      const mid = Math.floor(z-y)
      return [-1,1].map(sign => Array.from({length:42},(_,d) => blue(mid+sign*d)))
    })
  } finally {
    renderer.destroy()
  }
}

const backend = process.env.VULKAN ? 'webgpu' : 'webgl'
test(backend+' glow fades without a second band or a flickering cutoff',async t => {
  const browser = await chromium.launch({
    executablePath:process.env.CHROME || '/usr/bin/chromium',chromiumSandbox:true,
    args:backend==='webgpu' ? ['--enable-gpu','--enable-features=Vulkan','--use-angle=vulkan',
      '--enable-unsafe-webgpu'] : ['--enable-gpu']
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*',route => {
    const path = new URL(route.request().url()).pathname
    if (path==='/') return route.fulfill({contentType:'text/html',body:'<canvas width="255" height="127"></canvas>'})
    if (!/^\/[a-z-]+\.(js|wgsl|glsl)$/.test(path)) return route.abort()
    return route.fulfill({path:join(__dirname,'../rayframe/web',path),
      contentType:path.endsWith('.js') ? 'text/javascript' : 'text/plain'})
  })
  await page.goto('http://localhost/')
  const shots = await page.evaluate(profiles,backend)
  const energy = shots.map(sides => {
    for (const side of sides) {
      assert.ok(side[10]>10 && side.at(-1)<4,'expected a visible, local halo')
      for (let d=6;d<side.length;d++) assert.ok(side[d]<=side[d-1]+2,'secondary band at '+d+'px')
    }
    return sides.flatMap(side => side.slice(6)).reduce((a,b) => a+b)
  })
  assert.ok(Math.min(...energy)>.8*Math.max(...energy),'halo pulses at subpixel offsets: '+energy)
})

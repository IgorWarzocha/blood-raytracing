// Optional visual/performance check, using the local Playwright installation.
// Measure the actual offline artifact. Browser cadence is not a GPU timer.
const {chromium} = require('playwright')
const {pathToFileURL} = require('node:url')
const {resolve} = require('node:path')
const assert = require('node:assert/strict')

function summary(values) {
  if (!values.length) return null
  values.sort((a,b) => a-b)
  const at = p => Number(values[Math.floor(p*values.length)].toFixed(2))
  return {samples:values.length,median:at(.5),p95:at(.95)}
}

async function measure(browser) {
  const width = Number(process.env.WIDTH || 1920), height = Number(process.env.HEIGHT || 1080)
  const page = await browser.newPage({viewport:{width,height}})
  const seconds = Number(process.env.SECONDS_TO_RUN || 12)
  const url = pathToFileURL(resolve('dist/Low Orbit.html'))
  url.search = 'benchmark&'+(process.argv[2] || '')
  const errors = []
  page.on('pageerror',e => errors.push(e.message))
  page.on('console',event => {
    if (event.type()==='error') errors.push(event.text())
    if (event.type()==='warning') console.warn(event.text())
  })
  page.on('request',r => {
    if (!/^(file|data|blob):/.test(r.url())) errors.push(r.url())
  })
  await page.context().setOffline(true)
  await page.goto(url.href)
  await page.waitForFunction(() => window.benchmark?.frames.length || !document.querySelector('#error').hidden)
  assert.deepEqual(errors,[])
  if (process.env.SNAP) await page.screenshot({path:process.env.SNAP+'-open.png'})
  await page.waitForFunction(n => window.benchmark.frames.at(-1)?.time>=n,seconds,{timeout:seconds*3000+15000})
  const {backend,vendor,frames,gpu,backends} = await page.evaluate(() => window.benchmark)
  if (process.env.TRACE) require("node:fs").writeFileSync(process.env.TRACE, JSON.stringify({frames,gpu}))
  assert.equal(backends.length,1,'Renderer changed during benchmark; discard this run')
  const measured = frames.filter(f => f.time>=Math.min(2,seconds/3))
  const readings = gpu.filter(g => frames[g.frame]?.now >= measured[0].now)
  const gaps = measured.slice(1).map(({now},i) => now-measured[i].now)
  const sizes = [...new Set(measured.map(f => f.size.join('×')))]
  const rays = [...new Set(measured.map(f => f.rays))]
  const fps = 1000*gaps.length / (measured.at(-1).now-measured[0].now)
  const {ships,modules} = frames[0]
  assert.equal(ships,Number(url.searchParams.get('fleet')) || 256)
  assert.ok(frames.every(f => f.modules === ships*3+18 && f.environment===72))
  console.log(JSON.stringify({backend,vendor,width,height,seconds,ships,modules,sizes,rays,
    fps:Number(fps.toFixed(1)),frameMs:summary(gaps),gpuMs:summary(readings.map(r => r.gpu)),
    sceneMs:summary(readings.map(r => r.geometry)),resolveMs:summary(readings.map(r => r.resolve)),
    damage:measured.at(-1).damage},null,2))
  if (seconds>=9) {
    const last = measured.at(-1)
    assert.ok(last.damage>=6)
    assert.deepEqual(last.escort.map(m => m.id),frames[0].escort.map(m => m.id))
    assert.ok(frames[0].escort.every(m => m.offset === 0))
    assert.ok(last.escort.slice(1).every(m => m.offset>.01),'Escort did not physically separate')
  }
  if (process.env.SNAP) await page.screenshot({path:process.env.SNAP+'-end.png'})
  assert.deepEqual(errors,[])
}

async function main() {
  const browser = await chromium.launch({
    executablePath:process.env.CHROME || '/usr/bin/chromium',chromiumSandbox:true,
    args:process.env.VULKAN ? ['--enable-gpu','--enable-features=Vulkan','--use-angle=vulkan',
      '--enable-unsafe-webgpu'] : ['--enable-gpu']
  })
  try { await measure(browser) }
  finally { await browser.close() }
}
main().catch(e => {console.error(e);process.exitCode=1})

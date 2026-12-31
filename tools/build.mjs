// Build a self-contained file: no server, loader, remote assets or CDN.
import {execFileSync} from 'node:child_process'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const demo = 'battle/web/'
execFileSync('blood',['build','battle','--target','wasm32-unknown-unknown','--emit','cdylib',
  '--release','-o',demo+'battle.wasm'],{stdio:'inherit'})
const js = execFileSync('esbuild',[demo+'main.js','--bundle','--platform=browser',
  '--format=esm','--target=es2022','--minify'],{encoding:'utf8'})
const data = (name,type) => 'data:'+type+';base64,'+readFileSync(demo+name,'base64')
const shaders = ['scene.wgsl','resolve.wgsl','gl-scene.glsl','gl-post.glsl']
const payload = JSON.stringify({
  wasm:data('battle.wasm','application/wasm'),
  sky:data('orbit.webp','image/webp'),
  shaders:Object.fromEntries(shaders.map(name => [name,readFileSync('rayframe/web/'+name,'utf8')]))
}).replaceAll('<','\\u003c')
const html = readFileSync(demo+'index.html','utf8').replace('<script type="module" src="main.js"></script>',
  () => '<script type="application/json" id="payload">'+payload+'</script>\n<script type="module">'+
    js.replace(/<\/script/gi,'<\\/script')+'</script>')
mkdirSync('dist',{recursive:true})
writeFileSync('dist/Low Orbit.html',html)
console.log('dist/Low Orbit.html · '+(Buffer.byteLength(html)/1024/1024).toFixed(2)+' MiB')

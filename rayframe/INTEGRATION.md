# Rayframe in a browser game

[Play Low Orbit](https://igorwarzocha.github.io/blood-raytracing/) · [Download the offline demo](https://igorwarzocha.github.io/blood-raytracing/low-orbit.html)

Rayframe is a proof of concept for rendering Blood games in the browser. Blood writes meshes and frame data to WebAssembly memory. WebGPU rasterizes the visible surfaces and traces rays for shadows and reflections. WebGL2 keeps the game playable without ray tracing. Low Orbit is the example game. Its pilots use a model trained with [Blood ML](https://github.com/IgorWarzocha/blood-ml). The [training guide](../academy/TRAINING.md) explains how to reproduce the model and compare its orders with nearest-target attacks.

Copy the `rayframe/` directory into a Blood 0.0.28 workspace alongside the game. It has no package dependencies, host capabilities or runtime dependency on Bloodshot. The game owns time, input, cameras and simulation. Rayframe owns rendering.

## Minimal game

Use these files to draw a rotating triangle. The example works without any battle assets.

`workspace.blood`:

```blood
Workspace { members: ["game", "rayframe"] }
```

`game/package.blood`:

```blood
Package {
    name: "game"
    deps: [Dep { name: "rayframe" }]
    ffi: Ffi { symbols: ["model", "frame"] }
}
```

`game/src/main.blood`:

```blood
namespace game

@export("model")
pub fn model(id: u32, mut out: [f32]) -> u32 {
    if id != 0 { return 0 }
    let m = rayframe.Mesh.new()
    let a = rayframe.xyz(-1.0, -1.0, 0.0)
    let b = rayframe.xyz(0.0, 1.0, 0.0)
    let c = rayframe.xyz(1.0, -1.0, 0.0)
    m.triangle(a, b, c, base: rayframe.xyz(0.1, 0.75, 0.9), roughness: 0.4)
    m.write(mut out)
}

@export("frame")
pub fn frame(t: f32, mut out: [f32]) -> u32 {
    let f = rayframe.Frame.new()
    let p = rayframe.xyz(0.0, 0.0, 4.0)
    let dir = rayframe.xyz(0.0, 0.0, 1.0)
    f.instance(mut out, 0, rayframe.Transform.facing(p, dir, t, 1.0))
    f.finish(mut out)
}
```

`index.html`:

```html
<canvas width="800" height="450"></canvas>
<script type="module">
import {createRenderer, frameSource, loadModels} from './rayframe/web/index.js'

const {instance:{exports:e}} = await WebAssembly.instantiateStreaming(fetch('game.wasm'))
e.__wasm_call_ctors?.()
const models = loadModels(e,e.model,1)
const frames = frameSource(e,e.frame)
const renderer = await createRenderer(document.querySelector('canvas'),{models})
const camera = {eye:[0,0,0],direction:[0,0,1]}
let last = 0
function draw(now) {
  renderer.draw(frames.read(now / 1000),camera,{frameMs:now-last})
  last = now
  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
</script>
```

Build from the workspace root and serve that directory on localhost:

```sh
blood load .
blood build game --target wasm32-unknown-unknown --emit cdylib --release -o game.wasm
python -m http.server 8080 --bind 127.0.0.1
```

Use HTTPS in production. Serve Wasm as `application/wasm` and keep the four shader files beside the JS modules, or provide their raw source in `createRenderer`'s `shaders` object keyed by filename. See `tools/build.mjs` for offline packaging.

## From one mesh to a game

- Local coordinates are +X right, +Y up and +Z forward. Use clockwise winding as seen from the camera. Material colors are linear RGB. Roughness ranges from 0 to 1; negative values encode emission gain. Model indices start at zero.
- Build each mesh once. `Mesh.triangle`, `cap` and `join` write the visible geometry. Add interior `proxy` boxes for cheaper secondary rays. `socket` records a point and radius. The JS model exposes sockets as `attachments` in insertion order, without names. Each model packet holds up to 1,048,576 floats. The combined triangle BVH must contain fewer than 2,097,152 faces.
- Submit `Frame.instance` or `Frame.module` in ascending model order, then luminous `Frame.segment` lines. Keep instance order stable for motion vectors. A frame holds 262,144 floats: four for the header, 16 per instance, 12 per segment. A zero return means the packet is invalid or did not fit. `frames.read(...args)` appends the output pointer and capacity to the Wasm call. Its view is borrowed until the next call into Wasm.
- Give every detachable part its own mesh, sharing the intact object's local frame. After a hit, use `Transform.coast` with that part's local pivot, world velocity and angular velocity. `.Offline` kills power without breaking the joint. `.Detached` also records separation. The battle's impact rules live in `battle/src/damage.blood`, outside the renderer.
- `pick(models, packet, camera, aspect, x, y)` tests actual triangles. Use normalized screen coordinates from −1 to +1, positive Y up. The result includes world point, unit direction, distance and packet instance index (−1 on a miss).
- Set the canvas backing size, including any desired device pixel ratio. The camera takes `eye`, `direction`, optional `up`, vertical `fov` in radians, `near` and `time` in seconds. Supply an optional equirectangular `ImageBitmap` as `sky` when creating the renderer. Per draw, `lights` accepts a sun direction, power, color, ambient strength, optional panel weathering and up to four point lights with position, color and intensity.
- WebGPU rasterizes primary visibility and traces one shadow ray and one reflection ray where applicable. `rays` selects raster (0), proxy boxes (1), triangle shadows with proxy reflections (2, library default), or triangle shadows and reflections (3). This is hybrid rendering, not multi-bounce path tracing. WebGL 2 falls back to raster lighting and environment reflections.
- Low Orbit uses `rays: 'auto'`. It starts with triangle reflections and switches to proxy reflections under sustained load, even at fixed resolution. It keeps that choice for the renderer's lifetime. Set a numeric mode to override it. Read `renderer.rays` after a draw for the mode that frame used.
- `scale: 'auto'` adapts to GPU timings or the supplied `frameMs` if queries are unavailable. Set a fraction in (0, 1] for a fixed resolution. WebGPU reprojects history using per-object motion and depth. Pass `reset: true` on cuts, teleports and instance reordering. Use `temporal: false` to disable history and jitter.
- `onTiming({frame,gpu,geometry,resolve})` reports GPU timestamp deltas in milliseconds. Frame numbers start at zero. GPU covers the scene through the final resolve including bloom, excluding CPU simulation, uploads and presentation. Readings can arrive late or be absent. Do not treat animation cadence as GPU time.
- On startup, `backend: 'auto'` tries WebGPU then WebGL 2. Provide `replaceCanvas(old)` returning a new canvas if setup fails after a context was acquired. Use `onError` for device loss; recreate the renderer with a fresh canvas. Stop the frame loop before calling `frames.destroy()` and `renderer.destroy()`. Discard a trapping Wasm instance rather than re-entering it.

## Reproduce Low Orbit

From the original project root, run `node tools/build.mjs` with Blood 0.0.28, Node and esbuild (tested with 0.28.2) on PATH. Open `dist/Low Orbit.html` directly. It embeds the Wasm module, panorama, renderer and shaders. To regenerate the panorama with Blood and ImageMagick:

```sh
blood run --release tools/sky.blood | magick -size 7168x3584 -depth 8 rgb:- -quality 87 battle/web/orbit.webp
```

The battle opens with 256 ships. Press B to restart with 512, 1,024 or 2,048 ships, then again to return to 256. Shift+click a ship to follow its pilot, or press P to follow the ship at the centre of the screen. G shows the pilot's order, target and any ally under protection, along with fleet totals and performance. Press C to return to the wide view, then C again to cycle through the eight cameras.

Click a ship to fire, drag to orbit and scroll to zoom. Space pauses, Z switches to quarter speed and R restarts the current fleet. T cycles through the ray modes on WebGPU.

Low Orbit includes the trained model in the `pilot` package. Rayframe itself does not need it. Run `tools/train-pilot --replay` to compare pilot decisions with attacks on the nearest enemy. See [Retrain the Low Orbit pilots](../academy/TRAINING.md) for the training data, model and limits of the comparison.

Run `blood test --release`, `blood check`, `blood lint` and, after building, `node --test tests/*.test.mjs`. With Playwright available to Node, `node tools/measure.cjs` exercises the file offline and checks that the escort's original parts separate. Set `CHROME` to a Chromium executable.

For a repeatable load on Linux, pin the fleet, ray mode and resolution:

```sh
VULKAN=1 node tools/measure.cjs 'backend=webgpu&fleet=512&rays=3&scale=1'
```

This requests Vulkan and experimental WebGPU support in an isolated browser profile. Omit `rays` and `scale` to measure automatic quality. The default run discards two seconds of warmup, then reports frame cadence separately from GPU timings. The numbers cover all the resolutions and ray modes listed in the report.

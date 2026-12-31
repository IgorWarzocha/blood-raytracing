# Rayframe

Rayframe is a proof of concept for real-time ray tracing in browser games written in Blood. The game runs in WebAssembly. WebGPU draws the visible surfaces, then traces rays for shadows and reflections. Browsers without WebGPU can use the WebGL 2 renderer without ray tracing.

**[Play Low Orbit](https://igorwarzocha.github.io/blood-raytracing/)** · [Build your first scene](rayframe/INTEGRATION.md) · [Blood ML](https://github.com/IgorWarzocha/blood-ml)

[![Low Orbit: two fleets exchange fire among asteroids and orbital mining rigs](docs/low-orbit.webp)](https://igorwarzocha.github.io/blood-raytracing/)

## How the renderer works

The game creates meshes once. Each frame, it writes a compact list of model instances, transforms and luminous segments into WebAssembly memory. The browser reads that list directly. A thousand ships can share the same hull geometry while moving independently.

[Rayframe](rayframe/) handles rendering, including acceleration structures, motion history and adaptive resolution. The game owns the camera, simulation and input. The [integration guide](rayframe/INTEGRATION.md) starts with a rotating triangle and needs no battle assets or trained model.

## Low Orbit

[Low Orbit](battle/) is the stress test. Up to 2,048 pilots choose whether to attack, cover an ally or evade. A shot can tear off a drive pod, and the wreckage can intercept the next shot.

Press **B** to cycle through 256, 512, 1,024 and 2,048 ships. **Shift-click** a ship to follow it and press **G** to see its orders and GPU timings. Click to fire, drag to orbit, and press **Space** to pause. **T** switches ray modes on WebGPU.

The pilots share a small model trained with [Blood ML](https://github.com/IgorWarzocha/blood-ml). Each pilot evaluates its own contacts locally. The [training guide](academy/TRAINING.md) explains how to reproduce the weights and compare pilot decisions with attacks on the nearest opponent.

## Build the offline demo

Put Blood 0.0.28, Node.js and esbuild on your PATH. From the repository root:

```sh
node tools/build.mjs
```

Open `dist/Low Orbit.html` directly in a browser. The file includes the renderer, shaders, panorama, simulation and trained pilots. No server or training checkout is required.

## Run the checks

```sh
blood check
blood lint
blood test --release
node --test tests/*.test.mjs
tools/train-pilot --replay
```

Build the demo before running the JavaScript tests. For GPU measurements, see the [benchmark instructions](rayframe/INTEGRATION.md#reproduce-low-orbit).

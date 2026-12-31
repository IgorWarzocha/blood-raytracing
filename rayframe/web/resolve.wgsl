struct Quad { @builtin(position) clip: vec4f, @location(0) uv: vec2f }
@vertex fn quad(@builtin(vertex_index) i:u32) -> Quad {
  let xy = vec2f(f32(i&1u)*4.-1.,f32(i>>1u)*4.-1.);
  return Quad(vec4f(xy,0,1),xy*vec2f(.5,-.5)+.5);
}

@group(0) @binding(0) var linear: sampler;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var motion: texture_2d<f32>;
@group(0) @binding(3) var history: texture_2d<f32>;
@group(0) @binding(4) var halo: texture_2d<f32>;
@group(0) @binding(5) var<uniform> params: vec4f;

fn readScene(uv: vec2f) -> vec4f { return textureSampleLevel(scene,linear,uv,0.); }

@fragment fn downsample(s: Quad) -> @location(0) vec4f {
  let d = 1./vec2f(textureDimensions(scene));
  let a = readScene(s.uv+d).rgb+readScene(s.uv-d).rgb;
  let b = readScene(s.uv+vec2f(d.x,-d.y)).rgb+readScene(s.uv+vec2f(-d.x,d.y)).rgb;
  let c = (a+b)*.25;
  return vec4f(min(vec3f(16),c*smoothstep(.55,1.9,max(c.x,max(c.y,c.z)))),1);
}

@fragment fn blur(s: Quad) -> @location(0) vec4f {
  let x = params.xy;
  let a = readScene(s.uv+x*1.45)+readScene(s.uv-x*1.45);
  let b = readScene(s.uv+x*3.35)+readScene(s.uv-x*3.35);
  let c = readScene(s.uv+x*6.4)+readScene(s.uv-x*6.4);
  return .20*readScene(s.uv)+a*.215+b*.13+c*.055;
}

struct Result { @location(0) image: vec4f, @location(1) history: vec4f }

@fragment fn resolve(s: Quad) -> Result {
  let dim = vec2f(textureDimensions(scene));
  let px = 1./dim;
  let uv = s.uv + params.xy;
  let c = readScene(uv);
  let d = px*.65;
  let a = readScene(uv+d).rgb;
  let b = readScene(uv-d).rgb;
  let e = readScene(uv+vec2f(-d.x,d.y)).rgb;
  let f = readScene(uv+vec2f(d.x,-d.y)).rgb;
  let lo = min(c.rgb,min(min(a,b),min(e,f)));
  let hi = max(c.rgb,max(max(a,b),max(e,f)));
  let vel = textureSampleLevel(motion,linear,uv,0.).xy;
  let prev = s.uv+vel;
  let h = textureSampleLevel(history,linear,prev,0.);
  let inside = all(prev>vec2f(0)) && all(prev<vec2f(1));
  let valid = inside && c.a>.01 && abs(h.a-c.a)<.05*c.a;
  let local = clamp(h.rgb,lo,hi);
  let travel = length(vel*dim);
  let w = select(0.,params.z*clamp(.84-travel*.022,.16,.84),valid);
  let stable = mix(c.rgb,local,w);
  let sharp = clamp(stable+(stable-(a+b+e+f)*.25)*params.w,lo,hi);
  let bloom = textureSampleLevel(halo,linear,s.uv,0.).rgb;
  let rgb = sharp+bloom*.64;
  let q = s.uv*2.-1.;
  let gain = 1.-.12*dot(q,q);
  // Soft shoulder before display transfer. Keep a near-black star field.
  let x = max(vec3f(0),rgb*gain);
  let mapped = x*(1.+.08*x)/(1.+x);
  return Result(vec4f(sqrt(mapped),1.),vec4f(stable,c.a));
}

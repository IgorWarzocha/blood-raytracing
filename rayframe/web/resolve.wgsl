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
  // Extract highlights before averaging so a thin laser crossing a block
  // boundary doesn't drop below the threshold on both sides.
  let origin = vec2i(s.clip.xy)*4;
  let last = vec2i(textureDimensions(scene))-1;
  var sum = vec3f(0);
  for (var y=0; y<4; y++) {
    for (var x=0; x<4; x++) {
      let c = textureLoad(scene,min(origin+vec2i(x,y),last),0).rgb;
      sum += min(vec3f(16),c*smoothstep(.55,1.9,max(c.x,max(c.y,c.z))));
    }
  }
  return vec4f(sum/16.,1);
}

// Radius 8, sigma 2.7. Each linear sample covers two consecutive texels.
@fragment fn blur(s: Quad) -> @location(0) vec4f {
  let x = params.xy;
  let a = readScene(s.uv+x*1.44874)+readScene(s.uv-x*1.44874);
  let b = readScene(s.uv+x*3.38223)+readScene(s.uv-x*3.38223);
  let c = readScene(s.uv+x*5.31985)+readScene(s.uv-x*5.31985);
  let d = readScene(s.uv+x*7.26332)+readScene(s.uv-x*7.26332);
  return .147985*readScene(s.uv)+a*.250654+b*.129213+c*.039169+d*.006972;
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
  // A partial 4x4 block pads the halo, not the scene.
  let haloUV = uv*dim/(4.*vec2f(textureDimensions(halo)));
  let bloom = textureSampleLevel(halo,linear,haloUV,0.).rgb;
  let rgb = sharp+bloom*.64;
  let q = s.uv*2.-1.;
  let gain = 1.-.12*dot(q,q);
  // Soft shoulder before display transfer. Keep a near-black star field.
  let x = max(vec3f(0),rgb*gain);
  let mapped = x*(1.+.08*x)/(1.+x);
  return Result(vec4f(sqrt(mapped),1.),vec4f(stable,c.a));
}

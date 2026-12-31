struct View {
  eye: vec4f, right: vec4f, up: vec4f, front: vec4f,
}
struct Point { pos: vec4f, color: vec4f, extent: vec4f }
struct Frame {
  view: View, previous: View,
  pixel: vec4f, sun: vec4f, light: vec4f, settings: vec4f,
  points: array<Point,4>,
}
struct Pose {
  center: vec4f, right: vec4f, up: vec4f, front: vec4f,
}
struct Box { low: vec4f, high: vec4f, color: vec4f }

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var skyFilter: sampler;
@group(0) @binding(2) var sky: texture_2d<f32>;
@group(0) @binding(3) var<storage,read> scene: array<Pose>;
@group(0) @binding(4) var<storage,read> previous: array<Pose>;
@group(0) @binding(5) var<storage,read> boxes: array<Box>;

fn basis(p: Pose) -> mat3x3f { return mat3x3f(p.right.xyz,p.up.xyz,p.front.xyz); }

fn project(v: View, d: vec3f) -> vec4f {
  let z = dot(v.front.xyz, d);
  return vec4f(dot(v.right.xyz,d)*v.right.w, dot(v.up.xyz,d)*v.up.w, z-v.eye.w, z);
}

fn jitter(p: vec4f) -> vec4f {
  return p + vec4f(frame.pixel.zw*p.w,0,0);
}

fn environment(d: vec3f, lod: f32) -> vec3f {
  let uv = vec2f(atan2(d.x,d.z)*.15915494, -asin(clamp(d.y,-1.,1.))*.31830989)+.5;
  let col = textureSampleLevel(sky, skyFilter, uv, lod).rgb;
  return col*col*(1.+smoothstep(.81,1.,col.r)*1.2);
}

struct Surface {
  @invariant @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) material: vec4f,
  @location(3) old: vec4f,
  @location(4) panel: vec2f,
}
struct Sample {
  @location(0) hdr: vec4f,
  @location(1) velocity: vec2f,
}
fn sampleColor(rgb: vec3f, depth: f32, frag: vec4f, old: vec4f) -> Sample {
  let prev = old.xy / max(old.w,.001) * vec2f(.5,-.5)+.5;
  let here = frag.xy*frame.pixel.xy - frame.pixel.zw*vec2f(.5,-.5);
  return Sample(vec4f(rgb,depth), prev-here);
}

@vertex fn skyVertex(@builtin(vertex_index) i: u32) -> Surface {
  let clip = vec2f(f32(i&1u)*4.-1., f32(i>>1u)*4.-1.);
  let v = frame.view;
  let uv = clip-frame.pixel.zw;
  let dir = v.front.xyz+v.right.xyz*(uv.x/v.right.w)+v.up.xyz*(uv.y/v.up.w);
  return Surface(vec4f(clip,1,1),dir,vec3f(0),vec4f(0),project(frame.previous,dir),vec2f(0));
}

@fragment fn skyPixel(s: Surface) -> Sample {
  return sampleColor(environment(normalize(s.world),0.),60000.,s.clip,s.old);
}

@vertex fn meshVertex(@builtin(instance_index) id: u32, @location(0) vertex: vec3f,
                      @location(1) n: vec3f, @location(2) mat: vec4f) -> Surface {
  let pose = scene[id];
  let world = pose.center.xyz+basis(pose)*vertex*pose.right.w;
  let last = previous[id];
  let old = last.center.xyz+basis(last)*vertex*last.right.w;
  let a = abs(n);
  let panel = select(vec2f(select(vertex.x,vertex.y,a.x>a.y),vertex.z),vertex.xy,a.z>max(a.x,a.y));
  return Surface(jitter(project(frame.view,world-frame.view.eye.xyz)),world,
                 basis(pose)*n,select(mat,vec4f(mat.rgb*.36,max(.55,mat.w)),pose.front.w<0.),project(frame.previous,old-frame.previous.eye.xyz),panel);
}

struct Node { low: vec4f, high: vec4f }
struct Triangle { a: vec4f, e: vec4f, f: vec4f }
@group(0) @binding(6) var<storage,read> nodes: array<Node>;
@group(0) @binding(7) var<storage,read> faces: array<Triangle>;
@group(0) @binding(8) var<storage,read> tree: array<Node>;

fn overlaps(box: Node, origin: vec3f, inv: vec3f, t: f32) -> bool {
  let a = (box.low.xyz-origin)*inv;
  let b = (box.high.xyz-origin)*inv;
  let lo = min(a,b);
  let hi = max(a,b);
  return max(0.,max(lo.x,max(lo.y,lo.z))) <= min(t,min(hi.x,min(hi.y,hi.z)));
}

// A ray parameter stays in world units even inside a scaled instance.
fn trace(o: vec3f, d: vec3f, anyHit: bool, fullMesh: bool, reach: f32) -> vec4f {
  var nearest = reach;
  var hit = vec4f(0);
  let invD = 1./(d+vec3f(1e-10));
  let total = i32(frame.settings.x)*2-1;
  var i = 0;
  while (i<total) {
    let node = tree[i];
    let leaf = node.high.w>=0.;
    if (!overlaps(node,o,invD,nearest)) {
      i = select(i32(node.low.w),i+1,leaf);
      continue;
    }
    i++;
    if (!leaf) { continue; }
    let p = scene[u32(node.high.w)];
    let rot = transpose(basis(p));
    let origin = rot*(o-p.center.xyz)/p.right.w;
    let dir = rot*d/p.right.w;
    let inv = 1./(dir+vec3f(1e-10));
    let localSun = rot*frame.sun.xyz;
    if (fullMesh) {
      var j = u32(node.low.w);
      let stop = u32(nodes[j].low.w);
      while (j<stop) {
        let b = nodes[j];
        if (!overlaps(b,origin,inv,nearest)) {
          j = u32(b.low.w);
          continue;
        }
        j++;
        if (b.high.w<0.) { continue; }
        let range = u32(b.high.w);
        let first = range>>3u;
        for (var k=first; k<first+(range&7u); k++) {
          let face = faces[k];
          let h = cross(dir,face.f.xyz);
          let det = dot(face.e.xyz,h);
          if (abs(det)<1e-10) { continue; }
          let delta = origin-face.a.xyz;
          let u = dot(delta,h)/det;
          let q = cross(delta,face.e.xyz);
          let v = dot(dir,q)/det;
          let t = dot(face.f.xyz,q)/det;
          if (u>=0. && v>=0. && u+v<=1. && t>.0002 && t<nearest) {
            if (anyHit) { return vec4f(1); }
            nearest = t;
            let n = normalize(cross(face.e.xyz,face.f.xyz));
            let base = vec3f(face.a.w,face.e.w,face.f.w)*select(1.,.08,p.front.w<0.);
            let light = max(0.,dot(n,localSun));
            hit = vec4f(base*(.16+light*frame.sun.w),1);
          }
        }
      }
    } else {
      let end = u32(p.center.w+p.up.w);
      for (var j = u32(p.center.w); j<end; j++) {
        let box = boxes[j];
        let a = (box.low.xyz-origin)*inv;
        let b = (box.high.xyz-origin)*inv;
        let lo = min(a,b);
        let hi = max(a,b);
        let t = max(max(lo.x,lo.y),lo.z);
        if (t > .001 && t < nearest && t < min(min(hi.x,hi.y),hi.z)) {
          if (anyHit) { return vec4f(1); }
          nearest = t;
          let n = -sign(inv)*step(vec3f(t),lo);
          let light = max(0.,dot(n,localSun));
          hit = vec4f(box.color.rgb*(.18+light*frame.sun.w)*select(1.,.36,p.front.w<0.),1);
        }
      }
    }
  }
  return hit;
}

fn grain(cell: vec2f) -> f32 {
  var h = fract(cell.xyx*vec3f(.1031,.1030,.0973));
  h += dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}

fn weathering(panel: vec2f) -> f32 {
  var p = panel*vec2f(5.4,2.8)+.37;
  let footprint = max(fwidth(p),vec2f(.001));
  let px = max(footprint.x,footprint.y);
  p.y += grain(vec2f(floor(p.x),5.));
  let seam = abs(fract(p+.5)-.5);
  var line = 1.-smoothstep(vec2f(0),footprint+.013,seam);
  line *= min(vec2f(1),.045/footprint);
  let plates = .32*(grain(floor(p))-.5)-.61*max(line.x,line.y);
  let dust = .31*(grain(floor(p*vec2f(7,4)))-.5);
  return .89+plates*(1.-smoothstep(.14,.52,px))+dust*(1.-smoothstep(.04,.18,px));
}

@fragment fn depthPixel() {}

@fragment fn meshPixel(s: Surface) -> Sample {
  let n = normalize(s.normal);
  let v = normalize(frame.view.eye.xyz-s.world);
  let depth = 1./s.clip.w;
  let base = s.material.rgb*mix(1.,weathering(s.panel),frame.settings.w);
  let rough = s.material.w;
  if (rough < 0.) { return sampleColor(-rough*base,depth,s.clip,s.old); }
  let ndv = clamp(dot(n,v),0.,1.);
  let reflected = reflect(-v,n);
  let sun = frame.sun.xyz;
  let lambert = max(0.,dot(n,sun));
  let start = s.world+n*.004;
  var visibility = 1.;
  if (frame.settings.y > .5 && lambert > 0.) {
    visibility = 1.-.87*trace(start,sun,true,frame.settings.y>1.5,1e8).w;
  }
  var bounce = environment(reflected,2.+4.*rough);
  if (frame.settings.y > .5) {
    let hit = trace(start,reflected,false,frame.settings.y>2.5,1e8);
    bounce = mix(bounce,hit.rgb,hit.w);
  }
  let metal = 1.-smoothstep(.29,.67,rough);
  let spec = pow(max(0.,dot(reflected,sun)),mix(160.,12.,rough));
  let fill = mix(vec3f(.38,.54,.84),vec3f(.93,1.18,1.52),.5-.5*n.y);
  var rgb = base*frame.light.w*fill*.61;
  rgb += frame.light.rgb*visibility*frame.sun.w*(base*lambert*1.16+spec*(1.-rough)*1.45);
  let fresnel = pow(1.-ndv,4.);
  rgb += bounce*(mix(vec3f(.075),base*.65,metal)+fresnel*.66);
  rgb += vec3f(.11,.20,.32)*fresnel;
  // Only the strongest nearby flash gets a shadow ray. Stop at its
  // luminous shell, so solids behind the flash cannot block it.
  var flash = vec3f(0);
  var ray = vec4f(0);
  var strength = .09;
  for (var i=0u; i<u32(frame.settings.z); i++) {
    let pt = frame.points[i];
    let delta = pt.pos.xyz-s.world;
    let diff = delta+pt.extent.xyz*clamp(-dot(delta,pt.extent.xyz)*pt.extent.w,0.,1.);
    let r2 = max(.01,dot(diff,diff));
    let l = diff*inverseSqrt(r2);
    let highlight = pow(max(0.,dot(l,reflected)),12.);
    let facing = max(dot(n,l),0.);
    let energy = pt.pos.w/(.34+r2);
    let contribution = (base*(.2+facing)+highlight*.7)*pt.color.rgb*energy;
    rgb += contribution;
    if (pt.color.w>0. && facing*energy>strength && r2<144.) {
      strength = facing*energy;
      flash = contribution;
      ray = vec4f(l,sqrt(r2)-pt.color.w);
    }
  }
  if (frame.settings.y>.5 && ray.w>.02) {
    let blocked = trace(start,ray.xyz,true,false,ray.w).w;
    let falloff = 1.-smoothstep(9.,12.,ray.w);
    rgb -= flash*(.8*blocked*falloff*smoothstep(.09,.32,strength));
  }
  return sampleColor(rgb,depth,s.clip,s.old);
}

struct Streak {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(linear) dist: vec2f,
  @location(1) @interpolate(flat) shape: vec3f,
  @location(2) @interpolate(flat) color: vec3f,
}

// Form a capsule in pixel space so thin shots still leave a subpixel trace.
// Cropping at the near plane before division avoids behind-camera streaks.
@vertex fn beamVertex(@builtin(vertex_index) i: u32, @location(0) start: vec4f,
                      @location(1) end: vec4f, @location(2) glow: vec4f) -> Streak {
  let v = frame.view;
  var a = project(v,start.xyz-v.eye.xyz);
  var b = project(v,end.xyz-v.eye.xyz);
  if (max(a.w,b.w) <= v.eye.w) {
    return Streak(vec4f(0,0,-1,1),vec2f(0),vec3f(0),vec3f(0));
  }
  if (a.w < v.eye.w) { a = mix(a,b,(v.eye.w-a.w)/(b.w-a.w)); }
  if (b.w < v.eye.w) { b = mix(b,a,(v.eye.w-b.w)/(a.w-b.w)); }
  let px = frame.pixel.xy*2.;
  let delta = (b.xy/b.w-a.xy/a.w)/px;
  let span = length(delta);
  let axis = select(vec2f(1,0),delta/max(span,.001),span>.001);
  let rad = min(180.,start.w*v.up.w/(px.y*.5*(a.w+b.w)));
  // Keep the Gaussian core at least half a pixel in sigma. Scale its
  // brightness by rad/width below so distant shots still fade with size.
  let width = max(1.15,rad);
  let corner = array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),
                              vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i];
  let d = corner*width*4.;
  let offset = (axis*d.x+vec2f(-axis.y,axis.x)*d.y)*px;
  let p = select(a,b,corner.x>0.);
  let pos = p+vec4f(p.w*offset,0,0);
  return Streak(jitter(pos),d+vec2f(select(0.,span,corner.x>0.),0.),
    vec3f(span,width,end.w), glow.rgb*(glow.w*rad/width));
}

fn turbulence(uv: vec2f) -> f32 {
  let c = floor(uv);
  let u = smoothstep(vec2f(0),vec2f(1),fract(uv));
  return mix(mix(grain(c),grain(c+vec2f(1,0)),u.x),
             mix(grain(c+vec2f(0,1)),grain(c+vec2f(1)),u.x),u.y);
}

@fragment fn beamPixel(s: Streak) -> @location(0) vec4f {
  let len = s.shape.x;
  let x = clamp(s.dist.x,0.,len);
  let t = x / max(len,.001);
  let radius = s.shape.y*(1.-.64*t*s.shape.z);
  let sep = (s.dist-vec2f(x,0))/radius;
  let d2 = dot(sep,sep);
  var gain = exp(-d2*2.6)+.09*exp(-d2*.32);
  var tint = s.color;
  if (s.shape.z>0.) {
    let plume = 1.-smoothstep(.02,1.,t);
    let rings = .88+.2*cos(27.*t-frame.view.front.w*7.);
    gain *= plume*rings;
  } else if (s.shape.z<0.) {
    if (d2>=9.) { return vec4f(0); }
    let phase = frame.view.front.w;
    let cloud = turbulence(sep*3.+phase*.8)+.54*turbulence(sep*9.-phase*1.8);
    let edge = smoothstep(.38,1.23,cloud);
    gain = (exp(-d2*1.55)*(.03+edge*1.2)+gain*.11)*(1.-smoothstep(4.,9.,d2));
    tint *= mix(vec3f(1,.18,.045),vec3f(1,.91,.64),edge);
  }
  let energy = tint*gain;
  return vec4f(energy,clamp(max(max(energy.x,energy.y),energy.z),0.,1.));
}

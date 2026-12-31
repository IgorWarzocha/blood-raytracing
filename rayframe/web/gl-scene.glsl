struct Point { vec4 pos, color, extent; };
layout(std140) uniform Frame {
  vec4 eye, right, up, front;
  vec4 previous[4];
  vec4 pixel, sun, light, settings;
  Point points[4];
};

#ifdef VERTEX
vec4 project(vec3 world) {
  vec3 d = world-eye.xyz;
  float z = dot(front.xyz,d);
  return vec4(dot(right.xyz,d)*right.w, dot(up.xyz,d)*up.w, z-2.*eye.w, z);
}

#ifdef SKY
out vec3 direction;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1)*4.-1.;
  direction = front.xyz+right.xyz*(p.x/right.w)+up.xyz*(p.y/up.w);
  gl_Position = vec4(p,1,1);
}
#endif

#ifdef MESH
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 n;
layout(location=2) in vec4 surface;
layout(location=3) in vec4 center;
layout(location=4) in vec4 axisX;
layout(location=5) in vec4 axisY;
layout(location=6) in vec4 axisZ;
out vec3 world, normal;
out vec2 panel;
out vec4 material;
void main() {
  mat3 basis = mat3(axisX.xyz,axisY.xyz,axisZ.xyz);
  world = center.xyz+basis*vertex*axisX.w;
  normal = basis*n;
  material = surface;
  if (axisZ.w < 0.) material = vec4(surface.rgb*.36,max(.55,surface.w));
  vec3 a = abs(n);
  panel = a.z>max(a.x,a.y) ? vertex.xy : vec2(a.x>a.y ? vertex.y : vertex.x,vertex.z);
  gl_Position = project(world);
}
#endif

#ifdef BEAM
layout(location=0) in vec4 start;
layout(location=1) in vec4 end;
layout(location=2) in vec4 glow;
flat out vec3 shape, color;
out vec2 distanceW;
void main() {
  vec4 a = project(start.xyz), b = project(end.xyz);
  if (max(a.w,b.w) <= eye.w) {
    gl_Position = vec4(0,0,-2,1);
    return;
  }
  if (a.w < eye.w) a = mix(a,b,(eye.w-a.w)/(b.w-a.w));
  if (b.w < eye.w) b = mix(b,a,(eye.w-b.w)/(a.w-b.w));
  vec2 px = pixel.xy*2.;
  vec2 delta = (b.xy/b.w-a.xy/a.w)/px;
  float span = length(delta);
  vec2 axis = span>.001 ? delta/span : vec2(1,0);
  float rad = min(180.,start.w*up.w/(pixel.y*(a.w+b.w)));
  // Half-pixel minimum sigma keeps thin shots lit between pixel centres.
  float width = max(1.15,rad);
  vec2 corner = vec2(gl_VertexID & 1,gl_VertexID >> 1)*2.-1.;
  vec2 d = corner*width*4.;
  vec4 p = corner.x>0. ? b : a;
  p.xy += (axis*d.x+vec2(-axis.y,axis.x)*d.y)*px*p.w;
  gl_Position = p;
  // Cancel perspective interpolation for pixel-space distances in GLSL ES.
  distanceW = (d+vec2(corner.x>0. ? span : 0.,0))*p.w;
  shape = vec3(span,width,end.w);
  color = glow.rgb*(glow.w*rad/width);
}
#endif

#else
out vec4 result;
uniform sampler2D panorama;
vec3 environment(vec3 d, float lod) {
  vec2 uv = vec2(atan(d.x,d.z)*.15915494,-asin(clamp(d.y,-1.,1.))*.31830989)+.5;
  vec3 c = textureLod(panorama,uv,lod).rgb;
  return c*c*(1.+smoothstep(.81,1.,c.r)*1.2);
}

#ifdef SKY
in vec3 direction;
void main() { result = encode(environment(normalize(direction),0.)); }
#endif

#ifdef MESH
in vec3 world, normal;
in vec2 panel;
in vec4 material;

float grain(vec2 cell) {
  vec3 h = fract(cell.xyx*vec3(.1031,.1030,.0973));
  h += dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}

float weathering() {
  vec2 p = panel*vec2(5.4,2.8)+.37;
  vec2 footprint = max(fwidth(p),vec2(.001));
  float px = max(footprint.x,footprint.y);
  // Stagger plates and fade fine scratches before they become subpixel.
  p.y += grain(vec2(floor(p.x),5.));
  vec2 seam = abs(fract(p+.5)-.5);
  vec2 line = 1.-smoothstep(vec2(0),footprint+.013,seam);
  line *= min(vec2(1),.045/footprint);
  float plates = .26*(grain(floor(p))-.5)-.55*max(line.x,line.y);
  float dust = .22*(grain(floor(p*vec2(7,4)))-.5);
  return .92+plates*(1.-smoothstep(.14,.52,px))+dust*(1.-smoothstep(.04,.18,px));
}

void main() {
  vec3 base = material.rgb;
  float rough = material.w;
  if (rough < 0.) {
    result = encode(-rough*base);
    return;
  }
  base *= mix(1.,weathering(),settings.w);
  vec3 n = normalize(normal), v = normalize(eye.xyz-world);
  vec3 reflected = reflect(-v,n);
  float lambert = max(0.,dot(n,sun.xyz));
  vec3 bounce = environment(reflected,2.+4.*rough);
  float metal = 1.-smoothstep(.29,.67,rough);
  float spec = pow(max(0.,dot(reflected,sun.xyz)),mix(160.,12.,rough));
  vec3 fill = mix(vec3(.38,.54,.84),vec3(.93,1.18,1.52),.5-.5*n.y);
  vec3 rgb = base*light.w*fill*.63;
  rgb += light.rgb*sun.w*(base*lambert*1.16+spec*(1.-rough)*1.65);
  float fresnel = pow(1.-clamp(dot(n,v),0.,1.),4.);
  rgb += bounce*(mix(vec3(.075),base*.65,metal)+fresnel*.66);
  rgb += vec3(.135,.24,.38)*fresnel;
  for (int i=0; i<int(settings.z); i++) {
    Point pt = points[i];
    vec3 delta = pt.pos.xyz-world;
    vec3 diff = delta+pt.extent.xyz*clamp(-dot(delta,pt.extent.xyz)*pt.extent.w,0.,1.);
    float r2 = max(.01,dot(diff,diff));
    vec3 l = diff*inversesqrt(r2);
    float highlight = pow(max(0.,dot(l,reflected)),12.);
    rgb += (base*(.2+max(dot(n,l),0.))+highlight*.7)*pt.color.rgb*pt.pos.w/(.34+r2);
  }
  result = encode(rgb);
}
#endif

#ifdef BEAM
flat in vec3 shape, color;
in vec2 distanceW;
void main() {
  vec2 dist = distanceW*gl_FragCoord.w;
  float x = clamp(dist.x,0.,shape.x);
  float t = x/max(shape.x,.001);
  float radius = shape.y*(1.-.64*t*shape.z);
  vec2 sep = (dist-vec2(x,0))/radius;
  float d2 = dot(sep,sep);
  float taper = 1.-max(shape.z,0.)*smoothstep(.02,1.,t);
  float gain = exp(-d2*2.6)+.09*exp(-d2*.32);
  result = encode(color*(gain*taper));
}
#endif
#endif

#ifdef VERTEX
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1,gl_VertexID >> 1)*2.;
  gl_Position = vec4(uv*2.-1.,0,1);
}
#else
in vec2 uv;
out vec4 result;
uniform highp sampler2D scene, halo;
uniform vec2 axis;

vec3 sampleAt(vec2 offset) { return decode(texture(scene,uv+offset).rgb); }
vec3 pairAt(vec2 offset) { return sampleAt(offset)+sampleAt(-offset); }

void main() {
  vec3 center = sampleAt(vec2(0));
#ifdef BLUR
  result = encode(.2*center+.215*pairAt(axis*1.45)+.13*pairAt(axis*3.35)+.055*pairAt(axis*6.4));
#else
  vec2 d = 1./vec2(textureSize(scene,0));
#ifdef DOWN
  vec3 c = (pairAt(d)+pairAt(vec2(d.x,-d.y)))*.25;
  result = encode(min(vec3(16),c*smoothstep(.55,1.9,max(c.x,max(c.y,c.z)))));
#else
  d *= .65;
  vec3 a = sampleAt(d), b = sampleAt(-d);
  vec3 e = sampleAt(vec2(-d.x,d.y)), f = sampleAt(vec2(d.x,-d.y));
  vec3 lo = min(center,min(min(a,b),min(e,f)));
  vec3 hi = max(center,max(max(a,b),max(e,f)));
  vec3 sharp = clamp(center+(center-(a+b+e+f)*.25)*axis.x,lo,hi);
  vec3 rgb = sharp+decode(texture(halo,uv).rgb)*.64;
  vec2 q = uv*2.-1.;
  vec3 x = max(vec3(0),rgb*(1.-.12*dot(q,q)));
  result = vec4(sqrt(x*(1.+.08*x)/(1.+x)),1);
#endif
#endif
}
#endif

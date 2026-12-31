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
#ifdef DOWN
  // Extract individual highlights before the 4x4 average.
  ivec2 origin = ivec2(gl_FragCoord.xy)*4;
  ivec2 last = textureSize(scene,0)-1;
  vec3 sum = vec3(0);
  for (int y=0; y<4; y++) {
    for (int x=0; x<4; x++) {
      vec3 c = decode(texelFetch(scene,min(origin+ivec2(x,y),last),0).rgb);
      sum += min(vec3(16),c*smoothstep(.55,1.9,max(c.x,max(c.y,c.z))));
    }
  }
  result = encode(sum/16.);
#elif defined(BLUR)
  // Radius 8, sigma 2.7. Each linear sample covers two consecutive texels.
  vec3 center = sampleAt(vec2(0));
  result = encode(.147985*center+.250654*pairAt(axis*1.44874)+.129213*pairAt(axis*3.38223)
                  +.039169*pairAt(axis*5.31985)+.006972*pairAt(axis*7.26332));
#else
  vec3 center = sampleAt(vec2(0));
  vec2 dim = vec2(textureSize(scene,0));
  vec2 d = .65/dim;
  vec3 a = sampleAt(d), b = sampleAt(-d);
  vec3 e = sampleAt(vec2(-d.x,d.y)), f = sampleAt(vec2(d.x,-d.y));
  vec3 lo = min(center,min(min(a,b),min(e,f)));
  vec3 hi = max(center,max(max(a,b),max(e,f)));
  vec3 sharp = clamp(center+(center-(a+b+e+f)*.25)*axis.x,lo,hi);
  vec2 haloUV = uv*dim/(4.*vec2(textureSize(halo,0)));
  vec3 rgb = sharp+decode(texture(halo,haloUV).rgb)*.64;
  vec2 q = uv*2.-1.;
  vec3 x = max(vec3(0),rgb*(1.-.12*dot(q,q)));
  result = vec4(sqrt(x*(1.+.08*x)/(1.+x)),1);
#endif
}
#endif

// The press. Every ink is one plate: a single channel of a 2D canvas that holds coverage (0..255).
// The shader then prints all plates on the stock with real multiply (or screen), halftone,
// misregistration, paper tooth and ink dropouts. Sub-frames are averaged in linear light for motion blur.
// The launch film (media/source) and the website both print with it.
export let W = 1920, H = 1080
/** Size of the sheet in drawing units. The film keeps 1920 x 1080; the website follows the window. */
export const setStage = (w, h) => { W = w; H = h }
export const HEX = { stock: '#F4F6F5', green: '#12493A', key: '#17211C', blue: '#2F5FD0', pink: '#FF5C9E', yellow: '#FFC917', teal: '#00A19B', orange: '#FF7A2E', violet: '#8A5BD6', red: '#E2382F', lime: '#8CC63E' }
export const PLATES = ['blue', 'pink', 'yellow', 'teal', 'orange', 'violet', 'green', 'key', 'red']
const N = PLATES.length
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a, b, t) => a + (b - a) * t
export const E = {
  lin: (x) => x,
  in2: (x) => x * x, in3: (x) => x ** 3, in5: (x) => x ** 5,
  out3: (x) => 1 - (1 - x) ** 3, out5: (x) => 1 - (1 - x) ** 5,
  io3: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  io5: (x) => (x < 0.5 ? 16 * x ** 5 : 1 - (-2 * x + 2) ** 5 / 2),
  back: (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2,
  snap: (x) => 1 - Math.exp(-7 * x) * Math.cos(9 * x) * (1 - x), // overshoot, then settle
}
/** Progress of t through [a, b], eased. */
export const seg = (t, a, b, e = E.io3) => e(clamp((t - a) / (b - a)))
/** 1 at the hit, then a fast decay; 0 before it. */
export const hit = (t, at, k = 6) => (t < at ? 0 : Math.exp(-(t - at) * k))
/** Repeatable random number from any integers. */
export const rnd = (...s) => {
  let h = 2166136261
  for (const v of s) { h = Math.imul(h ^ Math.round(v * 1000), 16777619); h ^= h >>> 13; h = Math.imul(h, 1540483477); h ^= h >>> 15 }
  return (h >>> 0) / 4294967296
}

const smooth = (seed, x) => { const i = Math.floor(x), f = x - i; return lerp(rnd(seed, i, 5), rnd(seed, i + 1, 5), f * f * (3 - 2 * f)) }
const mul3 = (a, b) => { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r }
const inv3 = (m) => {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = 1 / (a * A + b * B + c * C)
  return [A * D, -(b * i - c * h) * D, (b * f - c * e) * D, B * D, (a * i - c * g) * D, -(a * f - c * d) * D, C * D, -(a * h - b * g) * D, (a * e - b * d) * D]
}
/** 3D pose of a flat sheet -> homography from screen px to sheet px. cam: {yaw,pitch,roll,x,y,z}; sheet: {x,y,z,yaw}. */
export function pose(cam, s = {}, f = 1900) {
  const rot = (yaw = 0, pitch = 0, roll = 0) => {
    const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)]
    return mul3([cr, -sr, 0, sr, cr, 0, 0, 0, 1], mul3([1, 0, 0, 0, cp, -sp, 0, sp, cp], [cy, 0, sy, 0, 1, 0, -sy, 0, cy]))
  }
  const C = rot(cam.yaw, cam.pitch, cam.roll), S = rot(s.yaw, s.pitch, s.roll), R = mul3(C, S)
  const p = [(s.x || 0) - (cam.x || 0), (s.y || 0) - (cam.y || 0), s.z || 0]
  const t = [0, 1, 2].map((i) => C[i * 3] * p[0] + C[i * 3 + 1] * p[1] + C[i * 3 + 2] * p[2])
  t[2] += f + (cam.z || 0)
  const M = [R[0], R[1], t[0], R[3], R[4], t[1], R[6], R[7], t[2]]
  const K = [f, 0, W / 2, 0, f, H / 2, 0, 0, 1]
  return { inv: inv3(mul3(mul3(K, M), [1, 0, -W / 2, 0, 1, -H / 2, 0, 0, 1])), depth: t[2] }
}

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uP0,uP1,uP2,uN;
uniform vec3 uInk[${N}]; uniform mat3 uH[${N}]; uniform vec3 uPaper,uBg; uniform vec2 uJit,uRes;
uniform vec2 uF; uniform vec4 uTex; uniform float uCell,uMottle,uScreen,uClip,uRough; uniform int uSheets; uniform mat3 uS[8];
out vec4 o;
#define F uF
float dots(vec2 p,float a,float cov,float cell){
  float c=cos(a),s=sin(a); vec2 q=mat2(c,-s,s,c)*p/cell*6.28318;
  float v=.5+.25*(cos(q.x)+cos(q.y));
  float w=max(fwidth(v),.02);
  return smoothstep(v-w,v+w,cov*1.04-.02);
}
// Neighbouring points on the sheet, so mip levels stay right at sheet edges.
vec2 PX,PY;
vec2 onPlate(int i,vec2 p){ vec3 h=uH[i]*vec3(p,1.); return h.xy/h.z/F; }
float cover(int i,vec2 p){
  vec3 h=uH[i]*vec3(p,1.); if(h.z<=0.) return 0.; vec2 q=h.xy/h.z, uv=q/F;
  if(uClip>.5&&(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.)) return 0.;
  vec2 t=(q-uTex.yz)/uTex.x;
  vec4 e=texture(uN,q/700.+uTex.w+float(i)*.37);
  uv+=(e.xy-.5)*uRough/F;
  vec2 gx=onPlate(i,PX)-q/F, gy=onPlate(i,PY)-q/F;
  vec4 c=i<3?textureGrad(uP0,uv,gx,gy):i<6?textureGrad(uP1,uv,gx,gy):textureGrad(uP2,uv,gx,gy);
  float v=c[i%3];
  float ang=i==0?.26:i==1?1.31:i==2?0.:i==3?.78:i==4?1.05:.52;
  if(v>.015&&v<.985) v=dots(t,ang,v,uCell);
  vec2 k=t/900.+uTex.w+float(i)*.213; k+=(texture(uN,k*.9).zw-.5)*.05+(texture(uN,k*3.).zw-.5)*.012;
  float big=texture(uN,k*.35).z, mid=texture(uN,k*1.7).w, fine=texture(uN,q/420.+float(i)*.31+uTex.w).x, pin=texture(uN,k*4.1).y;
  v*=clamp(1.-uMottle*(.02+.07*(big-.35)+.08*(mid-.4)+.07*(fine-.3)),0.,1.);
  v*=1.-uMottle*.75*smoothstep(.83,.93,pin*.72+mid*.34);
  return v;
}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y)/uRes*F+uJit;
  vec3 col=uPaper; vec2 q0=p, sx=vec2(F.x/uRes.x,0.); PX=p+sx; PY=p+sx.yx;
  if(uSheets>0){
    bool on=false; float sh=1.;
    for(int i=0;i<uSheets;i++){
      vec3 h=uS[i]*vec3(q0,1.); if(h.z<=0.) continue; vec2 q=h.xy/h.z;
      if(q.x>0.&&q.y>0.&&q.x<F.x&&q.y<F.y){on=true;p=q;vec3 a=uS[i]*vec3(PX,1.),b=uS[i]*vec3(PY,1.);PX=a.xy/a.z;PY=b.xy/b.z;break;}
      vec2 s=q-vec2(46.,46.); if(s.x>0.&&s.y>0.&&s.x<F.x&&s.y<F.y) sh=.62;
    }
    if(!on){ float g=texture(uN,q0/900.).x; o=vec4(pow(uBg*sh*(.97+.06*g),vec3(2.2)),1.); return; }
  }
  float fib=texture(uN,p/640.+uTex.w).x*.6+texture(uN,p/210.+uTex.w).y*.4;
  col*=.985+.03*fib;
  for(int i=0;i<${N};i++){
    float v=cover(i,p); if(v<=0.) continue;
    vec3 m=uScreen>.5?1.-(1.-col)*(1.-uInk[i]):col*uInk[i];
    col=mix(col,m,v);
  }
  o=vec4(pow(col,vec3(2.2)),1.);
}`
const RESOLVE = `#version 300 es
precision highp float; uniform sampler2D uA; uniform vec2 uRes; uniform float uFlip; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uRes; o=vec4(pow(texture(uA,vec2(uv.x,mix(uv.y,1.-uv.y,uFlip))).rgb,vec3(1./2.2)),1.); }`
const VERT = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`

export class Press {
  constructor(width, ss = 1) {
    this.ss = ss; this.c = [0, 1, 2].map(() => new OffscreenCanvas(1, 1).getContext('2d', { alpha: false }))
    const cv = (this.cv = document.createElement('canvas'))
    const gl = (this.gl = cv.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }))
    gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_float_blend')
    const prog = (fs) => {
      const p = gl.createProgram()
      for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o) }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
      const u = {}; return { p, u: (n) => (u[n] ??= gl.getUniformLocation(p, n)) }
    }
    this.print = prog(FRAG); this.resolve = prog(RESOLVE)
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
    this.tex = this.c.map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t })
    // Tileable noise. x: tooth, y: pinholes, z: broad mottle, w: medium mottle.
    const S = 1024, d = new Uint8Array(S * S * 4), oct = (n, seed) => { const g = new Float32Array(n * n); for (let i = 0; i < n * n; i++) g[i] = rnd(i, seed); return (x, y) => { const u = (x / S) * n, v = (y / S) * n, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b), G = (p, q) => g[(q % n) * n + (p % n)]; return lerp(lerp(G(i, j), G(i + 1, j), s), lerp(G(i, j + 1), G(i + 1, j + 1), s), t) } }
    const f = [oct(512, 1), oct(256, 2), oct(256, 3), oct(8, 4), oct(16, 5), oct(48, 6), oct(96, 7)]
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = (y * S + x) * 4; d[k] = 255 * (f[0](x, y) * 0.6 + f[1](x, y) * 0.4); d[k + 1] = 255 * f[2](x, y); d[k + 2] = 255 * (f[3](x, y) * 0.6 + f[4](x, y) * 0.4); d[k + 3] = 255 * (f[5](x, y) * 0.6 + f[6](x, y) * 0.4) }
    this.noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.noise); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    this.acc = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.acc); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.acc, 0)
    this.size(width)
  }
  /** Prints `width` px wide, in the shape of the stage. */
  size(width) {
    const gl = this.gl; this.w = this.cv.width = Math.round(width); this.h = this.cv.height = Math.round((width * H) / W)
    for (const c of this.c) { c.canvas.width = this.w * this.ss; c.canvas.height = this.h * this.ss }
    gl.bindTexture(gl.TEXTURE_2D, this.acc); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, this.w, this.h, 0, gl.RGBA, gl.FLOAT, null);
    this.px = null
  }
  /** Average `samples` sub-frames of draw(ink, t) over the open shutter. */
  frame(draw, t, samples, shutter, read = true) {
    const gl = this.gl
    gl.viewport(0, 0, this.w, this.h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    for (let s = 0; s < samples; s++) {
      const ink = new Ink(this.c, (this.w * this.ss) / W)
      draw(ink, t + (s / samples) * shutter)
      const L = ink.look, P = this.print
      gl.useProgram(P.p)
      this.c.forEach((c, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, this.tex[i]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c.canvas); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, L.clip || L.sheets ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (L.clip || L.sheets) gl.generateMipmap(gl.TEXTURE_2D); gl.uniform1i(P.u('uP' + i), i) })
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.noise); gl.uniform1i(P.u('uN'), 3)
      gl.uniform3fv(P.u('uInk'), PLATES.flatMap((p) => rgb(HEX[L.swap[p] || p])))
      gl.uniformMatrix3fv(P.u('uH'), true, PLATES.flatMap((p) => L.plate[p] || regInv(L.reg[p])))
      gl.uniform3fv(P.u('uPaper'), rgb(HEX[L.paper] || L.paper)); gl.uniform3fv(P.u('uBg'), rgb(HEX[L.bg] || L.bg))
      gl.uniform2f(P.u('uJit'), (((s * 0.7549) % 1) - 0.5) * (W / this.w), (((s * 0.5698) % 1) - 0.5) * (W / this.w)); gl.uniform2f(P.u('uRes'), this.w, this.h); gl.uniform2f(P.u('uF'), W, H)
      gl.uniform4f(P.u('uTex'), ...L.tex); gl.uniform1f(P.u('uCell'), L.cell); gl.uniform1f(P.u('uMottle'), L.mottle); gl.uniform1f(P.u('uScreen'), L.screen ? 1 : 0); gl.uniform1f(P.u('uClip'), L.clip ? 1 : 0); gl.uniform1f(P.u('uRough'), L.rough)
      gl.uniform1i(P.u('uSheets'), L.sheets ? L.sheets.length : 0); if (L.sheets) gl.uniformMatrix3fv(P.u('uS'), true, L.sheets.flat())
      gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, 1 / samples); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(this.resolve.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.acc); gl.uniform1i(this.resolve.u('uA'), 0); gl.uniform2f(this.resolve.u('uRes'), this.w, this.h)
    gl.uniform1f(this.resolve.u('uFlip'), read ? 1 : 0) // pixels are read from the bottom row up
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (!read) return
    this.px ??= new Uint8Array(this.w * this.h * 4)
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, this.px)
    return this.px
  }
}
function regInv(r) {
  if (!r) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const { x = 0, y = 0, r: a = 0, s = 1 } = r, c = Math.cos(a) * s, n = Math.sin(a) * s, X = W / 2, Y = H / 2
  return inv3([c, -n, X + x - c * X + n * Y, n, c, Y + y - n * X - c * Y, 0, 0, 1])
}

/** Drawing surface. Every shape call names its plate(s); `ko` cuts paper out of the plates instead. */
export class Ink {
  constructor(ctxs, k) {
    this.x = ctxs; this.k = k
    this.look = { paper: 'stock', bg: 'green', screen: false, cell: 15, mottle: 1, rough: 1.25, clip: false, tex: [1, 0, 0, 0], reg: {}, plate: {}, swap: {}, sheets: null }
    for (const c of ctxs) { c.reset(); c.fillStyle = '#000'; c.fillRect(0, 0, c.canvas.width, c.canvas.height); c.scale(k, k) }
  }
  each(f) { this.x.forEach(f); return this }
  save() { return this.each((c) => c.save()) }
  restore() { return this.each((c) => c.restore()) }
  move(x, y) { return this.each((c) => c.translate(x, y)) }
  scale(x, y = x) { return this.each((c) => c.scale(x, y)) }
  rot(a) { return this.each((c) => c.rotate(a)) }
  /** Camera: world point (x,y) sits at screen point (sx,sy), zoomed and rolled. The ink texture follows it. */
  cam(x, y, z = 1, a = 0, sx = W / 2, sy = H / 2) { this.move(sx, sy).rot(a).scale(z).move(-x, -y); this.look.tex = [z, sx - x * z, sy - y * z, this.look.tex[3]]; return this }
  clip(path) { return this.each((c) => c.clip(path)) }
  in(f) { this.save(); f(this); this.restore(); return this }
  /** Run f(ctx) with paint set for the plate names given. tint 0..1 prints as halftone. */
  put(plates, tint, f) {
    const names = plates === 'all' ? PLATES : [].concat(plates)
    for (const n of names) {
      const ko = n[0] === '-', i = PLATES.indexOf(ko ? n.slice(1) : n), c = this.x[Math.floor(i / 3)], v = Math.round(255 * (ko ? 1 - tint : tint)), px = ko ? [255, 255, 255] : [0, 0, 0]
      if (i < 0) throw new Error('no plate ' + n)
      px[i % 3] = v; c.globalCompositeOperation = ko ? 'multiply' : 'lighter'; c.fillStyle = c.strokeStyle = `rgb(${px})`; f(c)
    }
    return this
  }
  ko(f, tint = 1) { return this.put(PLATES.map((p) => '-' + p), tint, f) }
  disc(p, x, y, r, tint = 1) { if (r <= 0) return this; return this.put(p, tint, (c) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill() }) }
  ring(p, x, y, r, w, tint = 1) { if (r <= 0) return this; return this.put(p, tint, (c) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.lineWidth = w; c.stroke() }) }
  rect(p, x, y, w, h, tint = 1) { return this.put(p, tint, (c) => c.fillRect(x, y, w, h)) }
  line(p, x1, y1, x2, y2, w, tint = 1) { return this.put(p, tint, (c) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.lineWidth = w; c.stroke() }) }
  text(p, s, x, y, size, o = {}) { return this.put(p, o.tint ?? 1, (c) => { font(c, size, o); c.textAlign = o.align || 'left'; c.fillText(s, x, y) }) }
  width(s, size, o = {}) { const c = this.x[0]; c.save(); font(c, size, o); const w = c.measureText(s).width; c.restore(); return w }
  /** Font size at which s is exactly w px wide. */
  fit(s, w, o = {}) { return (100 * w) / this.width(s, 100, o) }
  /** Letters with kerned x offsets, for per-letter motion. */
  letters(s, size, o = {}) { return [...s].map((ch, i) => ({ ch, i, x: this.width(s.slice(0, i + 1), size, o) - this.width(ch, size, o), w: this.width(ch, size, o) })) }
  /** Roller pass: a flat field whose leading edge is dry and streaked. dir: r l d u. p 0..1 */
  roll(plates, x, y, w, h, p, dir = 'r', seed = 1, tint = 1, dry = 110) {
    if (p <= 0) return this
    const across = dir === 'r' || dir === 'l', len = across ? w : h, wide = across ? h : w, n = Math.ceil(wide / 9), head = p * (len + dry * 1.3)
    const at = (a, b, l, t) => (dir === 'r' ? [x + a, y + b, l, t] : dir === 'l' ? [x + w - a - l, y + b, l, t] : dir === 'd' ? [x + b, y + a, t, l] : [x + b, y + h - a - l, t, l])
    return this.put(plates, tint, (c) => {
      c.beginPath()
      const solid = clamp(head - dry * 1.3, 0, len); if (solid > 0) c.rect(...at(0, 0, solid, wide))
      if (p < 1) for (let i = 0; i < n; i++) {
        const l = clamp(head - dry * (0.1 + 1.15 * (0.25 * rnd(seed, i) + 0.15 * rnd(seed, i >> 2, 2) + 0.6 * smooth(seed, i / 22))), 0, len)
        if (l > solid) c.rect(...at(solid, (i * wide) / n, l - solid, wide / n + 0.6))
      }
      c.fill()
    })
  }
  /** Printer's registration mark. */
  target(p, x, y, r, w = 4, a = 0, arm = 1.7) { const [c, s] = [Math.cos(a) * r * arm, Math.sin(a) * r * arm]; return this.ring(p, x, y, r, w).line(p, x - c, y - s, x + c, y + s, w).line(p, x + s, y - c, x - s, y + c, w) }
}
function font(c, size, { weight = 800, mono, track = mono ? -0.02 : -0.035 } = {}) { c.font = `${weight} ${size}px ${mono ? 'Mono' : 'Sans'}`; c.letterSpacing = `${(track * size).toFixed(2)}px`; c.textBaseline = 'alphabetic' }

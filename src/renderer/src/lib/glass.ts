/**
 * (0.18) KÍNH LỎNG: nền thép đen có một vệt đèn màu nhấn, và các tấm kính khói nằm trên nó, vẽ bằng WebGL2 vào một canvas nằm dưới giao diện. Mép kính
 * bẻ cong hình nền (khúc xạ, tách màu nhẹ), lòng kính mờ và tối để đọc chữ, viền bắt sáng theo hướng con trỏ. Nền đứng yên nên chỉ vẽ lại khi cửa sổ đổi
 * cỡ, khi một tấm kính đổi chỗ, thêm bớt, khi đổi màu nhấn hoặc khi con trỏ đi chuyển; không có gì thay đổi thì không tốn máy. Máy không có WebGL2 thì
 * màn hình dùng kính vẽ bằng CSS (lớp `flat` trên thẻ html, xem styles.css).
 */

/** một tấm kính: bám theo đúng khung (và góc bo) của phần tử trên màn hình */
export interface Slab {
  /** bề ngang phần mép cong, px */
  bevel: number
  /** độ đục của lòng kính 0..1: càng đục càng dễ đọc chữ */
  veil: number
  /** bóng đổ mạnh hay nhẹ 0..1 */
  lift: number
}

const slabs = new Map<HTMLElement, Slab>()
let look: (() => void) | null = null
/** phần tử này là một tấm kính; gọi hàm trả về khi nó rời màn hình */
export function holdGlass(el: HTMLElement, s: Slab): () => void {
  slabs.set(el, s)
  look?.()
  return () => {
    slabs.delete(el)
    look?.()
  }
}

/** vẽ lại, vd khi vừa đổi màu nhấn */
export const relight = (): void => look?.()

const MAX = 8
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D T; uniform vec2 R, S; uniform vec3 C; uniform float P, A; uniform int N;
uniform vec4 B[${MAX}], K[${MAX}];
out vec4 o;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec2 uv(vec2 p){vec2 s=R/P;float k=max(s.x/S.x,s.y/S.y);vec2 z=S*k;return (p-(s-z)*.5)/z;}
// nền: thép đen cộng một vệt đèn chéo màu nhấn. Chỗ nếp thép bắt sáng thì vệt đèn cũng sáng theo; con trỏ đi đâu vệt đèn ngả nhẹ theo đó
vec3 at(vec2 p,float lod){
  vec2 t=uv(p); vec3 s=textureLod(T,t,lod).rgb;
  float x=dot(t-vec2(.505+(A+2.05)*.05,.40),normalize(vec2(1.,-.30)));
  float g=(.55*exp(-x*x/.0011)+.6*exp(-x*x/.0085))*mix(.35,1.,smoothstep(1.05,.0,t.y))+.35*exp(-dot(t-vec2(1.,1.),t-vec2(1.,1.))/.05);
  return s+C*g*(.20+1.9*s.g);
}
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec2 away(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;vec2 g=q.x>0.&&q.y>0.?q:(q.x>q.y?vec2(1.,0.):vec2(0.,1.));return normalize(g+1e-5)*vec2(p.x<0.?-1.:1.,p.y<0.?-1.:1.);}
void main(){
  vec2 p=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/P;
  vec3 c=at(p,0.);
  vec2 L=vec2(cos(A),sin(A));
  vec4 bi=vec4(0.),ki=vec4(0.); float di=1e4;
  // bóng đổ và quầng sáng kính hắt xuống nền; tiện thể tìm xem điểm này nằm trong tấm nào
  for(int i=0;i<${MAX};i++){
    if(i>=N) break;
    vec2 b=B[i].zw*.5,q=p-B[i].xy-b; float r=K[i].x,lift=K[i].w,d=box(q,b,r);
    if(d<di){di=d;bi=B[i];ki=K[i];}
    float far=max(box(q+L*20.*lift,b-7.,r),0.)/25.,s=.55*lift*exp(-far*far*.5)+.35*exp(-max(d,0.)/3.);
    c*=1.-s*.75;
    float x=(d-7.)/4.5;
    c+=exp(-x*x)*pow(max(dot(away(q,b,r),-L),0.),3.)*lift*.05;
  }
  if(di<1.){
    vec2 b=bi.zw*.5,q=p-bi.xy-b; float r=ki.x,bev=ki.y,d=di;
    vec2 g=away(q,b,r);
    float t=clamp(-d/bev,0.,1.),u=1.-t,u4=u*u*u*u,h=pow(1.-u4*.9995,.25),slope=min(u*u*u/pow(max(1.-u4,1e-4),.75),7.);
    vec3 n=normalize(vec3(g*slope*.95,1.)),ray=refract(vec3(0.,0.,-1.),n,.6667);
    vec2 off=ray.xy/max(-ray.z,.2)*(h*bev*1.9+bev*.55);
    // sát mép thì trong, vào lòng thì mờ dần
    float mist=smoothstep(.0,.95,t),rad=mix(2.2,24.,mist),lod=max(0.,log2(rad*S.x/(R.x/P)*.55));
    vec3 k=vec3(0.); float w=0.;
    for(int i=0;i<12;i++){float f=float(i),z=f/11.5,a=f*2.39996,e=exp(-z*1.6);k+=e*at(p+off+rad*sqrt(z)*vec2(cos(a),sin(a)),lod);w+=e;}
    k/=w;
    // tách màu ở mép: đỏ lệch vào, xanh lệch ra
    vec3 mid=at(p+off,1.);
    k.r+=(at(p+off*.9,1.).r-mid.r)*(1.-mist); k.b+=(at(p+off*1.12,1.).b-mid.b)*(1.-mist);
    k*=1.35;
    // lòng kính khói: mép trên sáng như có đèn rọi xuống, tối dần về đáy
    float fall=exp(-(q.y+b.y)/170.);
    k=mix(k,mix(vec3(.052,.052,.060),vec3(.135,.135,.150),fall),mix(.30,ki.z,t*t*(3.-2.*t)));
    float up=max(dot(g,L),0.),dn=max(dot(g,-L),0.),e=-d;
    // viền bắt sáng: một nét mảnh sáng rực ở phía đèn, phía đối diện sáng dịu
    k+=smoothstep(-.2,.7,e)*(1.-smoothstep(1.1,2.3,e))*(.085+.50*up*up+.16*dn*dn*dn);
    k+=exp(-e/5.5)*up*up*.13+exp(-e/8.)*dn*dn*dn*.06;
    c=mix(c,k,smoothstep(.5,-.5,d*P));
  }
  c+=(hash(gl_FragCoord.xy+.5)-.5)/255.*1.5;
  o=vec4(clamp(c,0.,1.),1.);
}`

const VERT = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`

/** màu của vệt đèn: màu nhấn đang dùng. Màu sáng như bạc, chanh thì dịu bớt, chữ nằm trên đó vẫn rõ */
const keyLight = (): number[] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(getComputedStyle(document.documentElement).getPropertyValue('--key').trim())?.[1] ?? 'ffffff'
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const dim = Math.min(1, 0.59 / (0.3 * r + 0.59 * g + 0.11 * b))
  return [r * dim, g * dim, b * dim]
}

/** hướng đèn khi con trỏ ở giữa màn hình: từ phía trên, hơi lệch trái */
const LIGHT = -2.05
const SWING = 0.95

/** vẽ vào một canvas phủ kín cửa sổ. Trả về cách dừng, hoặc null khi máy không vẽ được (lúc đó giao diện dùng kính CSS) */
export function glassScene(canvas: HTMLCanvasElement, wallpaper: string, onLost: () => void): (() => void) | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  if (!gl) return null
  const shader = (type: number, src: string): WebGLShader | null => {
    const s = gl.createShader(type)
    if (!s) return null
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s
    console.warn('[kính]', gl.getShaderInfoLog(s))
    return null
  }
  const [v, f, prog] = [shader(gl.VERTEX_SHADER, VERT), shader(gl.FRAGMENT_SHADER, FRAG), gl.createProgram()]
  if (!v || !f || !prog) return null
  gl.attachShader(prog, v)
  gl.attachShader(prog, f)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  const at = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(prog, n)
  const u = { R: at('R'), S: at('S'), C: at('C'), P: at('P'), A: at('A'), N: at('N'), B: at('B'), K: at('K') }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const a = gl.getAttribLocation(prog, 'a')
  gl.enableVertexAttribArray(a)
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)

  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  // người dùng tắt hiệu ứng trong suốt của Windows thì kính gần như đục hẳn
  const solid = matchMedia('(prefers-reduced-transparency: reduce)')
  let ready = false
  let last = ''
  let frame = 0
  let light = LIGHT
  let want = LIGHT
  let before = 0
  let slow = 0
  /** vệt đèn: mở app thì sáng dần lên từ tối, đổi màu nhấn thì chuyển dần sang màu mới */
  let lamp = [0, 0, 0]
  const draw = (): void => {
    // ảnh nền tải xong thì vẽ ngay, lúc đó có thể đang hẹn sẵn một lần vẽ: bỏ lần hẹn, kẻo mỗi khung hình vẽ hai lượt
    cancelAnimationFrame(frame)
    frame = 0
    if (!ready || gl.isContextLost()) return
    const p = Math.min(window.devicePixelRatio || 1, 2)
    const [w, h] = [Math.max(1, Math.round(innerWidth * p)), Math.max(1, Math.round(innerHeight * p))]
    const [B, K] = [new Float32Array(MAX * 4), new Float32Array(MAX * 4)]
    let n = 0
    for (const [el, s] of slabs) {
      const r = el.getBoundingClientRect()
      if (n === MAX || r.width < 2 || r.height < 2) continue
      B.set([r.left, r.top, r.width, r.height], n * 4)
      K.set([Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, r.height / 2, r.width / 2), Math.min(s.bevel, r.height / 2), solid.matches ? 0.94 : s.veil, s.lift], n * 4)
      n++
    }
    light = Math.abs(want - light) > 0.002 ? light + (want - light) * 0.14 : want
    const key = keyLight()
    const lit = calm.matches || slow > 8 || key.every((v, i) => Math.abs(v - lamp[i]) < 0.004)
    lamp = lit ? key : lamp.map((v, i) => v + (key[i] - v) * 0.08)
    const now = [w, h, light, n, lamp, B, K].join()
    if (now === last) return
    last = now
    const resized = canvas.width !== w || canvas.height !== h
    if (resized) [canvas.width, canvas.height] = [w, h]
    gl.viewport(0, 0, w, h)
    gl.uniform2f(u.R, w, h)
    gl.uniform3fv(u.C, lamp)
    gl.uniform1f(u.P, p)
    gl.uniform1f(u.A, light)
    gl.uniform1i(u.N, n)
    gl.uniform4fv(u.B, B)
    gl.uniform4fv(u.K, K)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    // canvas vừa đổi cỡ thì hình đầu tiên có khi không lên tới màn hình (cả nền biến mất): vẽ thêm một lượt nữa
    if (resized) {
      last = ''
      later()
    }
    if (light === want && lit) before = 0
    else {
      // máy yếu vẽ không kịp thì đèn thôi chạy theo con trỏ, tấm kính vẫn y như cũ
      const t = performance.now()
      if (before) slow = t - before > 45 ? slow + 1 : Math.max(0, slow - 0.5)
      before = t
      if (slow > 8) want = light
      later()
    }
  }
  const later = (): void => {
    if (!frame) frame = requestAnimationFrame(draw)
  }

  const img = new Image()
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
    gl.uniform2f(u.S, img.naturalWidth, img.naturalHeight)
    ready = true
    draw()
  }
  img.onerror = onLost
  img.src = wallpaper

  const move = (e: PointerEvent): void => {
    if (calm.matches || slow > 8) return
    want = LIGHT + (e.clientX / innerWidth - 0.5) * SWING
    if (Math.abs(want - light) > 0.004) later()
  }
  const lost = (e: Event): void => {
    e.preventDefault()
    onLost()
  }
  // cửa sổ thu nhỏ rồi mở lại: hình cũ có khi đã bị bỏ, vẽ lại cho chắc
  const back = (): void => {
    last = ''
    later()
  }
  const eye = new ResizeObserver(later)
  look = () => {
    eye.disconnect()
    for (const el of slabs.keys()) eye.observe(el)
    later()
  }
  look()
  // một tấm bị đẩy sang chỗ khác mà cỡ vẫn thế (vd thanh trên chừa chỗ cho nút Windows): ResizeObserver không thấy, nên trang đổi là soát lại
  const page = new MutationObserver(later)
  page.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  window.addEventListener('resize', later)
  document.addEventListener('visibilitychange', back)
  window.addEventListener('pointermove', move, { passive: true })
  canvas.addEventListener('webglcontextlost', lost)
  return () => {
    look = null
    cancelAnimationFrame(frame)
    eye.disconnect()
    page.disconnect()
    window.removeEventListener('resize', later)
    document.removeEventListener('visibilitychange', back)
    window.removeEventListener('pointermove', move)
    canvas.removeEventListener('webglcontextlost', lost)
  }
}

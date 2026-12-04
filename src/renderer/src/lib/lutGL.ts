/**
 * HSL cho Preview: áp bảng màu 3D (cùng LUT với file .cube khi xuất) lên khung hình bằng WebGL2.
 * Trả về canvas đã đổi màu để compositor vẽ thay cho nguồn gốc.
 */
import { hslKey, hslLut, LUT_SIZE } from '@shared/hsl'
import type { HslAdjust } from '@shared/schema/project'

const MAX_SIDE = 1280

let canvas: HTMLCanvasElement | null = null
let gl: WebGL2RenderingContext | null = null
let prog: WebGLProgram | null = null
let srcTex: WebGLTexture | null = null
let failed = false
const luts = new Map<string, WebGLTexture>()

const VS = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`

const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D src;
uniform sampler3D lut;
uniform float n;
in vec2 uv;
out vec4 o;
void main() {
  vec4 c = texture(src, uv);
  vec3 q = clamp(c.rgb, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n;
  o = vec4(texture(lut, q).rgb * c.a, c.a);
}`

function init(): boolean {
  if (gl) return true
  if (failed) return false
  canvas = document.createElement('canvas')
  // driver card đồ hoạ reset / tiến trình GPU văng (hay gặp trên Windows) → bỏ ngữ cảnh cũ, lần vẽ sau dựng lại từ đầu
  canvas.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault()
    console.warn('[preview] HSL: mất ngữ cảnh WebGL — sẽ dựng lại')
    gl = null
    prog = null
    srcTex = null
    luts.clear()
    canvas = null
  })
  gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false })
  if (!gl) {
    failed = true
    return false
  }
  const sh = (type: number, code: string): WebGLShader => {
    const s = gl!.createShader(type)!
    gl!.shaderSource(s, code)
    gl!.compileShader(s)
    if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? 'shader')
    return s
  }
  try {
    prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS))
    gl.bindAttribLocation(prog, 0, 'p')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link')
  } catch (e) {
    console.warn('HSL preview: WebGL2 lỗi', e)
    failed = true
    gl = null
    return false
  }
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  srcTex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, srcTex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return true
}

function lutTexture(adj: HslAdjust): WebGLTexture {
  const key = hslKey(adj)
  let t = luts.get(key)
  if (t) return t
  const g = gl!
  const f = hslLut(adj, LUT_SIZE)
  const bytes = new Uint8Array(f.length)
  for (let i = 0; i < f.length; i++) bytes[i] = Math.round(Math.min(1, Math.max(0, f[i])) * 255)
  t = g.createTexture()!
  g.bindTexture(g.TEXTURE_3D, t)
  g.pixelStorei(g.UNPACK_ALIGNMENT, 1)
  g.texImage3D(g.TEXTURE_3D, 0, g.RGB8, LUT_SIZE, LUT_SIZE, LUT_SIZE, 0, g.RGB, g.UNSIGNED_BYTE, bytes)
  g.texParameteri(g.TEXTURE_3D, g.TEXTURE_MIN_FILTER, g.LINEAR)
  g.texParameteri(g.TEXTURE_3D, g.TEXTURE_MAG_FILTER, g.LINEAR)
  for (const w of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T, g.TEXTURE_WRAP_R]) g.texParameteri(g.TEXTURE_3D, w, g.CLAMP_TO_EDGE)
  if (luts.size > 24) {
    const first = luts.keys().next().value as string
    g.deleteTexture(luts.get(first)!)
    luts.delete(first)
  }
  luts.set(key, t)
  return t
}

/** Áp HSL lên nguồn (video/ảnh) → canvas mới; null nếu máy không có WebGL2 */
export function hslPass(source: TexImageSource, sw: number, sh: number, adj: HslAdjust): HTMLCanvasElement | null {
  if (!init()) return null
  const g = gl!
  if (g.isContextLost()) return null
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh))
  const w = Math.max(2, Math.round(sw * k))
  const h = Math.max(2, Math.round(sh * k))
  if (canvas!.width !== w || canvas!.height !== h) {
    canvas!.width = w
    canvas!.height = h
  }
  g.viewport(0, 0, w, h)
  g.useProgram(prog)
  const lut = lutTexture(adj)
  g.activeTexture(g.TEXTURE0)
  g.bindTexture(g.TEXTURE_2D, srcTex)
  g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true)
  g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  try {
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source)
  } catch {
    return null
  }
  g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
  g.activeTexture(g.TEXTURE1)
  g.bindTexture(g.TEXTURE_3D, lut)
  g.uniform1i(g.getUniformLocation(prog!, 'src'), 0)
  g.uniform1i(g.getUniformLocation(prog!, 'lut'), 1)
  g.uniform1f(g.getUniformLocation(prog!, 'n'), LUT_SIZE)
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4)
  return canvas
}

// A character grid on a canvas. Lines, braille and meters are drawn rather than typed, so they
// join up whatever font Orca uses, and wide characters keep to two cells.

const FONT = 11

// Colours from btop's default theme, Copyright 2021 Aristocratos, Apache-2.0.
// https://github.com/aristocratos/btop
const COLORS = {
  cpu_box: '#556d59', mem_box: '#6c6c4b', net_box: '#5c588d', proc_box: '#805252',
  cpu: ['#77ca9b', '#cbc06c', '#dc4c4c'],
  download: ['#291f75', '#4f43a3', '#b0a9de'],
  upload: ['#620665', '#7d4180', '#dcafde'],
  process: ['#80d0a3', '#dcd179', '#d45454']
}

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|\ufe0f/u
const segmenter = new Intl.Segmenter()
const letters = (text) => [...segmenter.segment(text)].map((s) => s.segment)
const cell = (letter) => (WIDE.test(letter) ? 2 : 1)

export const width = (text) => letters(text).reduce((sum, l) => sum + cell(l), 0)

export function clip(text, max) {
  if (width(text) <= max) return text
  let out = ''
  let used = 0
  for (const l of letters(text)) {
    if (used + cell(l) > max - 1) break
    out += l
    used += cell(l)
  }
  return `${out}…`
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

function gradient(stops, value) {
  const p = Math.max(0, Math.min(100, value)) / 50
  const [a, b] = p < 1 ? [stops[0], stops[1]] : [stops[1], stops[2]]
  const t = p < 1 ? p : p - 1
  return rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t)
}

// Which sides of the cell a line character reaches.
const LINES = { '─': 'lr', '│': 'ud', '╭': 'dr', '╮': 'dl', '╰': 'ur', '╯': 'ul', '┐': 'dl', '┌': 'dr', '┘': 'ul', '└': 'ur', '├': 'udr' }
const ROUND = '╭╮╰╯'

export class Screen {
  static cellWidth(ctx) {
    ctx.font = `${FONT}px ${getComputedStyle(document.documentElement).getPropertyValue('--orca-font-mono') || 'monospace'}`
    return ctx.measureText('M').width
  }
  static columns(canvas) {
    return Math.floor(document.body.clientWidth / Screen.cellWidth(canvas.getContext('2d')))
  }

  constructor(canvas) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.ch = Math.round(FONT * 1.4)
    this.theme()
  }

  theme() {
    const style = getComputedStyle(document.documentElement)
    const get = (name) => style.getPropertyValue(`--orca-${name}`).trim()
    this.fg = get('foreground')
    this.title = get('foreground')
    this.dim = get('muted-foreground')
    this.faint = get('border')
    this.selected = get('accent')
    // btop's colours are made for a black screen; darker on a light one.
    this.shade = document.documentElement.classList.contains('light') ? 0.7 : 1
  }

  css(c) { return `rgb(${c.map((v) => Math.round(v * this.shade)).join(' ')})` }
  color(name) { return this.css(rgb(COLORS[name])) }
  at(name, value) { return this.css(gradient(COLORS[name], value)) }

  begin(minRows) {
    const { canvas, ctx, ch } = this
    this.cw = Screen.cellWidth(ctx)
    this.cols = Math.floor(document.body.clientWidth / this.cw)
    this.rows = Math.max(minRows, Math.floor(innerHeight / ch))
    const ratio = devicePixelRatio
    const [w, h] = [Math.round(document.body.clientWidth * ratio), Math.round(this.rows * ch * ratio)]
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      canvas.style.width = `${w / ratio}px`
      canvas.style.height = `${h / ratio}px`
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, w, h)
    Screen.cellWidth(ctx) // resizing a canvas resets its font
    ctx.textBaseline = 'middle'
  }

  fill(x, y, w, color) {
    this.ctx.fillStyle = color
    this.ctx.fillRect(x * this.cw, y * this.ch, w * this.cw, this.ch)
  }

  clear(x, y, w) {
    this.ctx.clearRect(x * this.cw, y * this.ch, w * this.cw, this.ch)
  }

  put(x, y, text, color) {
    const { ctx, cw, ch } = this
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    for (const l of letters(text)) {
      const [px, py] = [x * cw, y * ch]
      const code = l.charCodeAt(0)
      if (LINES[l]) this.line(l, px, py)
      else if (l === '■') ctx.fillRect(px + cw * 0.12, py + ch * 0.3, cw * 0.76, ch * 0.42)
      else if (code >= 0x2800 && code < 0x2900) this.dots(code - 0x2800, px, py)
      else if (l !== ' ') ctx.fillText(l, px, py + ch / 2 + 0.5)
      x += cell(l)
    }
  }

  /** One vertical bar per value, 0 to 100, on a track of full height. `slots` bars share the width, each at most two cells wide. */
  bars(x, y, w, h, values, slots, name) {
    const { ctx, cw, ch } = this
    const pitch = Math.min(2 * cw, (w * cw) / slots)
    const [top, full] = [Math.round(y * ch) + 2, h * ch - 4]
    values.forEach((value, i) => {
      const left = Math.round(x * cw + i * pitch)
      const wide = Math.round(x * cw + (i + 1) * pitch) - left - 1
      const high = Math.max(1, Math.round((full * value) / 100))
      ctx.fillStyle = this.faint
      ctx.fillRect(left, top, wide, full)
      ctx.fillStyle = this.at(name, value)
      ctx.fillRect(left, top + full - high, wide, high)
    })
  }

  line(l, px, py) {
    const { ctx, cw, ch } = this
    const [mx, my] = [Math.floor(px + cw / 2) + 0.5, Math.floor(py + ch / 2) + 0.5]
    const ends = { l: [px, my], r: [px + cw, my], u: [mx, py], d: [mx, py + ch] }
    ctx.beginPath()
    if (ROUND.includes(l)) {
      const [a, b] = [...LINES[l]].map((s) => ends[s])
      ctx.moveTo(...a)
      ctx.quadraticCurveTo(mx, my, ...b)
    } else for (const side of LINES[l]) { ctx.moveTo(mx, my); ctx.lineTo(...ends[side]) }
    ctx.stroke()
  }

  dots(bits, px, py) {
    const { ctx, cw, ch } = this
    const size = Math.min(cw / 2, ch / 4) * 0.62
    const order = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]]
    order.forEach(([c, r], i) => {
      if (bits & (1 << i)) ctx.fillRect(px + (c + 0.5) * (cw / 2) - size / 2, py + (r + 0.5) * (ch / 4) - size / 2, size, size)
    })
  }
}

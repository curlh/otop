import { Screen, width, clip } from './screen.js'

const canvas = document.getElementById('screen')
const screen = new Screen(canvas)
const SORTS = ['cpu', 'memory', 'name']
let data = null
let sort = 0
let selected = 0
let top = 0
let view = { y: 0, rows: 0, list: [] }

const size = (n) => {
  let i = 0
  while (n >= 1000 && i < 4) { n /= 1024; i += 1 }
  return `${n < 9.95 && i ? n.toFixed(1) : Math.round(n)}${'BKMGT'[i]}`
}
const percent = (n) => (n == null ? '-' : n < 99.95 ? n.toFixed(1) : String(Math.round(n)))
const tail = (list, n) => [...Array(Math.max(0, n - list.length)).fill(null), ...list.slice(-n)]

function box(y, h, color, title, right = '', bottom = []) {
  const w = screen.cols
  const c = screen.color(color)
  screen.put(0, y, `╭${'─'.repeat(w - 2)}╮`, c)
  for (let i = 1; i < h - 1; i += 1) { screen.put(0, y + i, '│', c); screen.put(w - 1, y + i, '│', c) }
  screen.put(0, y + h - 1, `╰${'─'.repeat(w - 2)}╯`, c)
  const label = (x, row, text, ends, style) => {
    screen.clear(x, row, width(text) + 2)
    screen.put(x, row, ends[0] + ' '.repeat(width(text)) + ends[1], c)
    screen.put(x + 1, row, text, style)
  }
  label(2, y, title, '┐┌', screen.title)
  const room = w - 8 - width(title)
  if (right && room > 6) { const t = clip(right, room); label(w - 4 - width(t), y, t, '┐┌', screen.fg) }
  if (bottom[0]) label(2, y + h - 1, bottom[0], '┘└', screen.fg)
  if (bottom[1]) label(w - 4 - width(bottom[1]), y + h - 1, bottom[1], '┘└', screen.fg)
}

const load = (value) => screen.at('cpu', value)

function meter(x, y, w, value, color) {
  const on = Math.round((w * value) / 100)
  for (let i = 0; i < w; i += 1) screen.put(x + i, y, '■', i < on ? color((100 * (i + 1)) / w) : screen.faint)
}

/** Braille area graph, two samples per cell, coloured by height or `byValue`. `down` hangs it from the top. */
function graph(x, y, w, h, list, max, name, { down = false, byValue = false } = {}) {
  const values = tail(list, w * 2)
  for (let row = 0; row < h; row += 1) {
    const level = down ? row : h - 1 - row
    for (let i = 0; i < w; i += 1) {
      let bits = 0
      for (let side = 0; side < 2; side += 1) {
        const v = values[i * 2 + side]
        if (v == null) continue
        const dots = Math.max(1, Math.round((Math.min(1, v / max) * h * 4))) - level * 4
        for (let d = 0; d < Math.min(4, dots); d += 1) bits |= DOTS[side][down ? d : 3 - d]
      }
      if (!bits) continue
      const height = h > 1 && !byValue ? (level + 1) / h : Math.max(values[i * 2] ?? 0, values[i * 2 + 1] ?? 0) / max
      screen.put(x + i, y + row, String.fromCharCode(0x2800 + bits), screen.at(name, 100 * height))
    }
  }
}
const DOTS = [[1, 2, 4, 64], [8, 16, 32, 128]]

function drawCpu(y, h) {
  const { cols } = screen
  const inner = cols - 4
  const model = data.model.replace(/\((R|TM)\)|CPU|Processor|\d+-Core|@.*/gi, '').replace(/\s+/g, ' ').trim()
  const minutes = Math.floor(data.uptime / 60)
  const up = `up ${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}:${String(minutes % 60).padStart(2, '0')}`
  // Windows has no load average; Node gives zeros there.
  const average = data.load.some(Boolean) ? `load ${data.load.map((n) => n.toFixed(1)).join(' ')}` : ''
  box(y, h, 'cpu_box', 'cpu', model, [up, average])
  graph(2, y + 1, inner, 4, data.history.cpu, 100, 'cpu')
  screen.put(2, y + 5, 'CPU', screen.title)
  meter(6, y + 5, inner - 9, data.cpu, load)
  screen.put(cols - 6, y + 5, `${Math.round(data.cpu)}%`.padStart(4), screen.at('cpu', data.cpu))
  const strips = (h - 7) / 2
  const perStrip = Math.ceil(data.cores.length / strips)
  for (let i = 0; i < strips; i += 1) {
    screen.bars(2, y + 6 + i * 2, inner, 2, data.cores.slice(i * perStrip, (i + 1) * perStrip), perStrip, 'cpu')
  }
  return y + h
}

function drawMemory(y) {
  const { cols, fg, dim } = screen
  const { total, available } = data.memory
  box(y, 6, 'mem_box', 'mem', `total ${size(total)}`)
  const line = (row, label, bytes, color) => {
    const p = (100 * bytes) / total
    screen.put(2, row, label, fg)
    meter(12, row, cols - 25, p, color)
    screen.put(cols - 12, row, `${Math.round(p)}%`.padStart(4), color(p))
    screen.put(cols - 7, row, size(bytes).padStart(5), fg)
  }
  line(y + 1, 'Used', total - available, load)
  line(y + 2, 'Available', available, () => dim)
  graph(2, y + 3, cols - 4, 2, data.history.mem, 100, 'cpu', { byValue: true })
  return y + 6
}

function drawNet(y) {
  const { cols, fg, dim } = screen
  const inner = cols - 4
  box(y, 8, 'net_box', 'net', data.net.name)
  const half = (textRow, graphRow, mark, rate, total, list, name, down) => {
    const peak = Math.max(1024, ...tail(list, inner * 2))
    screen.put(2, textRow, mark, screen.at(name, 100))
    screen.put(4, textRow, `${size(rate)}/s`, fg)
    screen.put(13, textRow, `top ${size(peak)}/s`, dim)
    screen.put(cols - 2 - 11, textRow, `total ${size(total).padStart(5)}`, dim)
    graph(2, graphRow, inner, 2, list, peak, name, { down })
  }
  half(y + 1, y + 2, '▼', data.net.down, data.net.rx, data.history.rx, 'download', false)
  half(y + 6, y + 4, '▲', data.net.up, data.net.tx, data.history.tx, 'upload', true)
  return y + 8
}

function drawGpu(y) {
  const { cols, fg, dim } = screen
  const h = data.gpus.length * 2 + 2
  box(y, h, 'cpu_box', 'gpu')
  data.gpus.forEach((g, i) => {
    const row = y + 1 + i * 2
    const right = `${g.temp}°C ${String(Math.round(g.power)).padStart(3)}W ${size(g.used).padStart(5)}/${size(g.total)}`
    screen.put(2, row, clip(`${i} ${g.name}`, cols - 5 - width(right)), fg)
    screen.put(cols - 2 - width(right), row, right, dim)
    graph(2, row + 1, cols - 9, 1, data.history.gpu[i], 100, 'cpu')
    screen.put(cols - 6, row + 1, `${Math.round(g.util)}%`.padStart(4), screen.at('cpu', g.util))
  })
  return y + h
}

function drawProcesses(y, h) {
  const { cols, fg, dim } = screen
  const key = SORTS[sort]
  const order = (a, b) => (key === 'name' ? a.name.localeCompare(b.name) : (b[key] ?? -1) - (a[key] ?? -1))
  const list = []
  for (const group of [...data.groups].sort(order)) {
    list.push({ row: group, lead: '' })
    const children = [...group.children].sort(order)
    children.forEach((row, i) => list.push({ row, lead: i < children.length - 1 ? '├─ ' : '└─ ' }))
  }
  const rows = h - 3
  selected = Math.max(0, Math.min(selected, list.length - 1))
  top = Math.max(0, Math.min(top, list.length - rows))
  view = { y: y + 2, rows, list }
  box(y, h, 'proc_box', 'proc', `← ${key} →`, ['↑ select ↓', `${selected + 1}/${list.length}`])
  const spark = cols >= 40 ? 6 : 0
  const nameWidth = cols - 4 - 13 - spark
  screen.put(2, y + 1, 'Name', screen.title)
  screen.put(cols - 13, y + 1, ' Cpu%', screen.title)
  screen.put(cols - 7, y + 1, '  Mem', screen.title)
  list.slice(top, top + rows).forEach(({ row, lead }, i) => {
    const line = y + 2 + i
    if (top + i === selected) screen.fill(1, line, cols - 2, screen.selected)
    screen.put(2, line, lead, screen.faint)
    screen.put(2 + width(lead), line, clip(row.name, nameWidth - width(lead)), lead ? fg : screen.title)
    if (spark) graph(cols - 13 - spark, line, 5, 1, row.spark, Math.max(100, ...row.spark), 'process')
    screen.put(cols - 13, line, percent(row.cpu).padStart(5), row.cpu > 0.05 ? screen.at('process', Math.min(100, row.cpu)) : dim)
    screen.put(cols - 7, line, size(row.memory).padStart(5), lead ? dim : fg)
  })
}

function draw() {
  if (!data) return
  const fixed = 6 + 8 + (data.gpus.length ? data.gpus.length * 2 + 2 : 0)
  // Core bars are two lines high and at least 5 px wide, which is 1.3 per column.
  const cpu = 7 + 2 * Math.ceil(data.cores.length / (1.3 * (Screen.columns(canvas) - 4)))
  screen.begin(cpu + fixed + 12)
  let y = drawCpu(0, cpu)
  y = drawMemory(y)
  y = drawNet(y)
  if (data.gpus.length) y = drawGpu(y)
  drawProcesses(y, screen.rows - y)
}

function select(index) {
  selected = Math.max(0, Math.min(index, view.list.length - 1))
  top = Math.max(selected - view.rows + 1, Math.min(top, selected))
  draw()
}

const KEYS = {
  ArrowUp: () => select(selected - 1),
  ArrowDown: () => select(selected + 1),
  PageUp: () => select(selected - view.rows),
  PageDown: () => select(selected + view.rows),
  Home: () => select(0),
  End: () => select(view.list.length - 1),
  ArrowLeft: () => { sort = (sort + 2) % 3; draw() },
  ArrowRight: () => { sort = (sort + 1) % 3; draw() }
}
addEventListener('keydown', (event) => {
  if (!KEYS[event.key]) return
  event.preventDefault()
  KEYS[event.key]()
})
const rowAt = (event) => {
  const line = Math.floor(event.offsetY / screen.ch) - view.y
  return line >= 0 && line < view.rows ? top + line : -1
}
canvas.addEventListener('click', (event) => {
  const line = Math.floor(event.offsetY / screen.ch)
  const col = Math.floor(event.offsetX / screen.cw)
  if (line === view.y - 1) { sort = col >= screen.cols - 7 ? 1 : col >= screen.cols - 13 ? 0 : 2; draw() }
  else if (view.list[rowAt(event)]) select(rowAt(event))
})
canvas.addEventListener('mousemove', (event) => { canvas.title = view.list[rowAt(event)]?.row.name ?? '' })
canvas.addEventListener('wheel', (event) => {
  if (view.list.length <= view.rows || rowAt(event) < 0) return
  event.preventDefault()
  top += Math.sign(event.deltaY) * 3
  draw()
}, { passive: false })
// Drawing at once can bring up the scrollbar, which resizes the body again inside the same
// notification and logs a ResizeObserver loop error.
new ResizeObserver(() => requestAnimationFrame(draw)).observe(document.body)
orca.on('theme', () => { screen.theme(); draw() })

async function loop() {
  let wait = 1000
  try {
    if (document.hidden) return
    const started = performance.now()
    data = await orca.plugin.request('tick')
    draw()
    // Where a reading is slow (PowerShell on Windows) it is taken less often.
    wait = Math.max(data.step, data.took * 5) - (performance.now() - started)
  } finally {
    setTimeout(loop, wait)
  }
}
canvas.focus()
void loop()

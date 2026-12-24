// Machine readings that Node's os module does not give: network counters, processes on macOS and the GPU.
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export const run = async (file, args) =>
  (await exec(file, args, { windowsHide: true, maxBuffer: 16 << 20, timeout: 15000 })).stdout

/** Byte counters of the busiest interface, as btop picks one: { name, rx, tx }. */
export async function network() {
  if (process.platform === 'win32') {
    // `netstat -e` is translated, but its first row of two numbers is always received and sent bytes.
    const row = /\s(\d+)\s+(\d+)\s*$/m.exec(await run('netstat', ['-e']))
    return { name: 'all', rx: +row[1], tx: +row[2] }
  }
  const all = []
  if (process.platform === 'linux') {
    for (const line of (await readFile('/proc/net/dev', 'utf8')).split('\n').slice(2)) {
      const [name, rest] = line.split(':')
      if (!rest) continue
      const f = rest.trim().split(/\s+/)
      all.push({ name: name.trim(), rx: +f[0], tx: +f[8] })
    }
  } else {
    for (const line of (await run('netstat', ['-ibn'])).split('\n')) {
      if (!line.includes('<Link#')) continue
      // Counted from the end: the address column is empty for some interfaces.
      const f = line.trim().split(/\s+/)
      all.push({ name: f[0], rx: +f.at(-5), tx: +f.at(-2) })
    }
  }
  return all
    .filter((i) => !/^lo\d*$/.test(i.name))
    .reduce((a, b) => (b.rx + b.tx > a.rx + a.tx ? b : a), { name: '-', rx: 0, tx: 0 })
}

/** Every process on macOS, in the form of linuxProcesses. */
export async function macProcesses() {
  const procs = new Map()
  for (const line of (await run('ps', ['-axo', 'pid=,ppid=,rss=,time=,comm='])).split('\n')) {
    const f = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.,]+)\s+(.*)/.exec(line)
    if (!f) continue
    const own = f[4].replace(',', '.').split(':').reduce((sum, part) => sum * 60 + +part, 0)
    const name = f[5].split('/').pop()
    procs.set(+f[1], { pid: +f[1], ppid: +f[2], start: name, name, own, memory: f[3] * 1024 })
  }
  return procs
}

const FIELDS = 'index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw'
let smi = null
let missing = false
const latest = new Map()

/** One nvidia-smi stays open while the panel asks: starting it anew costs more than its readings. */
export function gpus(intervalMs) {
  if (!smi && !missing) {
    smi = spawn('nvidia-smi', [`--query-gpu=${FIELDS}`, '--format=csv,noheader,nounits', '-lms', String(intervalMs)], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    })
    let rest = ''
    smi.stdout.setEncoding('utf8').on('data', (chunk) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()
      for (const line of lines) {
        const f = line.split(',').map((s) => s.trim())
        const [index, , util, used, total, temp, power] = f.map(Number)
        latest.set(index, { name: f[1].replace(/NVIDIA |GeForce /g, ''), util, used: used * 2 ** 20, total: total * 2 ** 20, temp, power })
      }
    })
    smi.on('error', () => { missing = true })
  }
  return [...latest.values()]
}

export function stopGpus() {
  smi?.kill()
  smi = null
  latest.clear()
}

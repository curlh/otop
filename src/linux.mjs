// Live CPU per chat, terminal and Orca process on Linux, from /proc.
//
// Orca's own numbers come from `ps`, whose %CPU on Linux is the average over a process's whole
// life: a chat open since morning reads near zero while it compiles.
import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs'

const TICKS = 100 // USER_HZ, 100 on every Linux architecture Orca ships for

const read = (file) => {
  try {
    return readFileSync(file, 'latin1')
  } catch {
    return '' // the process has exited, or belongs to another user
  }
}

// Read for every process of the machine each time, at half the cost of readFileSync.
const buffer = Buffer.alloc(1024)
const readStat = (pid) => {
  let file
  try {
    file = openSync(`/proc/${pid}/stat`)
    return buffer.latin1Slice(0, readSync(file, buffer))
  } catch {
    return ''
  } finally {
    if (file !== undefined) closeSync(file)
  }
}

/** Processes that do not change identity: `pid:start time` -> { chat, cmd }. */
let known = new Map()

/**
 * CPU seconds used so far per owner: a chat id, a terminal's session id, or one of `main`,
 * `renderer`, `browser`, `other`, `plugins`, `self`. Also the resident memory of Orca's own ones.
 */
export function cpuSeconds({ chats, terminals, mainPid, selfPid }) {
  const procs = new Map()
  const seen = new Map()
  for (const pid of readdirSync('/proc')) {
    if (!(pid > '0' && pid < ':')) continue
    const stat = readStat(pid)
    if (!stat) continue
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const key = `${pid}:${f[19]}`
    const id = known.get(key) ?? {}
    seen.set(key, id)
    procs.set(+pid, { pid: +pid, ppid: +f[1], own: +f[11] + +f[12], waited: +f[13] + +f[14], id })
  }
  known = seen

  const chatOf = (p) =>
    (p.id.chat ??= /(?:^|\0)ORCA_AGENT_SESSION_ID=([^\0]+)/.exec(read(`/proc/${p.pid}/environ`))?.[1] ?? '')
  const cmdOf = (p) => (p.id.cmd ??= read(`/proc/${p.pid}/cmdline`))

  const ownerOf = (p) => {
    if (!p) return null
    if (p.owner !== undefined) return p.owner
    p.owner = null
    const parent = ownerOf(procs.get(p.ppid))
    if (p.pid === selfPid) p.owner = 'self'
    else if (p.pid === mainPid) p.owner = 'main'
    else if (terminals.has(p.pid)) p.owner = terminals.get(p.pid)
    else if (parent && !APP.has(parent)) p.owner = parent
    else if (chats.has(chatOf(p))) p.owner = chatOf(p)
    else if (parent) {
      const cmd = cmdOf(p)
      p.owner = cmd.includes('plugin-host-entry') ? 'plugins'
        : cmd.includes('--orca-browser-tab') ? 'browser'
        : cmd.includes('--type=renderer') ? 'renderer'
        : 'other'
    }
    return p.owner
  }

  const seconds = new Map()
  const memory = new Map()
  for (const p of procs.values()) {
    const owner = ownerOf(p)
    if (!owner) continue
    // Exited children count through their parent, so short commands are not missed. Not for Orca's
    // own processes: they reap chats, whose whole past would land on Orca in one step.
    const ticks = p.own + (APP.has(owner) ? 0 : p.waited)
    seconds.set(owner, (seconds.get(owner) ?? 0) + ticks / TICKS)
    if (APP.has(owner) || owner === 'self' || owner === 'plugins') {
      const kb = +(/^VmRSS:\s*(\d+)/m.exec(read(`/proc/${p.pid}/status`))?.[1] ?? 0)
      memory.set(owner, (memory.get(owner) ?? 0) + kb * 1024)
    }
  }
  return { seconds, memory }
}

const APP = new Set(['main', 'renderer', 'browser', 'other'])

import os from 'node:os'
import path from 'node:path'
import { cpuSeconds } from './linux.mjs'
import { gpus, network, run, stopGpus } from './system.mjs'

const STEP = 1000 // ms between samples
const KEEP = 400 // samples of history
const GAP = 15000 // no request for this long: the panel was hidden

const linux = process.platform === 'linux'
const cliName = { linux: 'orca-ide', win32: 'orca.exe' }[process.platform] ?? 'orca'
// ORCA_APP_RESOURCES_PATH exists only when Orca starts plugins with its Bun runtime; under Electron
// it was undefined, every sample failed and the panel stayed blank.
const cli = async (...args) =>
  JSON.parse(await run(path.join(process.env.ORCA_APP_RESOURCES_PATH ?? process.resourcesPath, 'bin', cliName), [...args, '--json'])).result

export function createSampler({ mainPid }) {
  let previous = null
  let answer = null
  let pending = null
  let idle = null
  let titles = new Map()
  let sparks = new Map()
  const history = { cpu: [], mem: [], rx: [], tx: [], gpu: [] }

  const push = (list, value, times) => {
    for (let i = 0; i < times; i += 1) list.push(value)
    list.splice(0, list.length - KEEP)
  }

  async function read() {
    const [orca, net] = await Promise.all([cli('diagnostics', 'memory'), network()])
    const spaces = [...orca.worktrees, ...(orca.teammates ?? [])]
    const sessions = spaces.flatMap((w) => w.sessions)
    if (sessions.some((s) => !titles.has(s.sessionId))) {
      const { terminals } = await cli('terminal', 'list')
      titles = new Map(sessions.map((s) => [s.sessionId, `terminal ${s.pid}`]))
      for (const t of terminals) if (t.title) titles.set(t.ptyId, t.title)
    }
    const used = linux
      ? cpuSeconds({
          chats: new Set(spaces.flatMap((w) => w.chats ?? []).map((c) => c.agentSessionId)),
          terminals: new Map(sessions.map((s) => [s.pid, s.sessionId])),
          mainPid,
          selfPid: process.pid
        })
      : null
    const self = process.cpuUsage()
    return { at: performance.now(), orca, spaces, net, used, self: (self.user + self.system) / 1e6, cores: os.cpus() }
  }

  async function sample() {
    const started = performance.now()
    const hidden = previous ? started - previous.at : 0
    if (!previous || hidden > GAP) {
      previous = await read()
      gpus(STEP)
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    const reading = performance.now()
    const now = await read()
    const seconds = (now.at - previous.at) / 1000
    const cores = now.cores.map((core, i) => {
      const before = previous.cores[i]?.times ?? core.times
      const total = Object.keys(core.times).reduce((sum, k) => sum + core.times[k] - before[k], 0)
      return total > 0 ? 100 * (1 - (core.times.idle - before.idle) / total) : 0
    })
    const cpu = cores.reduce((a, b) => a + b, 0) / cores.length
    const { totalMemory: total, availableMemory: available } = now.orca.host
    const rate = (k) => (now.net.name === previous.net.name ? Math.max(0, now.net[k] - previous.net[k]) / seconds : 0)
    const [down, up] = [rate('rx'), rate('tx')]
    const cards = gpus(STEP)

    if (hidden > GAP) {
      const missed = Math.min(KEEP, Math.round(hidden / STEP))
      for (const list of [history.cpu, history.mem, history.rx, history.tx, ...history.gpu]) push(list, null, missed)
    }
    const times = Math.max(1, Math.round((seconds * 1000) / STEP))
    push(history.cpu, cpu, times)
    push(history.mem, (100 * (total - available)) / total, times)
    push(history.rx, down, times)
    push(history.tx, up, times)
    cards.forEach((card, i) => push((history.gpu[i] ??= []), card.util, times))

    const groups = processes(now, seconds)
    const alive = new Map()
    for (const row of groups.flatMap((g) => [g, ...g.children])) {
      row.spark = [...(sparks.get(row.id) ?? []), row.cpu].slice(-10)
      alive.set(row.id, row.spark)
    }
    sparks = alive
    previous = now
    answer = {
      model: now.cores[0].model, load: os.loadavg(), uptime: os.uptime(),
      cpu, cores, memory: { total, available },
      net: { ...now.net, down, up },
      gpus: cards, groups, history, step: STEP, took: now.at - reading
    }
    return answer
  }

  /** CPU here is always percent of one core, as in top. */
  function processes(now, seconds) {
    const live = (owner, reported) => {
      if (!linux) return reported
      const before = previous.used.seconds.get(owner)
      const after = now.used.seconds.get(owner)
      if (after === undefined) return 0
      return before === undefined ? null : (100 * Math.max(0, after - before)) / seconds
    }
    const row = (id, name, cpu, memory) => ({ id, name, cpu, memory })
    const group = (id, name, children) => ({
      id, name, children,
      cpu: children.reduce((sum, c) => sum + (c.cpu ?? 0), 0),
      memory: children.reduce((sum, c) => sum + c.memory, 0)
    })

    // Electron reports percent of the whole machine, while `ps` reports percent of one core.
    // Orca's `other` adds the two up, so off Linux it has no CPU number.
    const { app, browserProcesses: browser } = now.orca
    const whole = now.orca.host.cpuCoreCount
    const memory = (owner, reported) => now.used?.memory.get(owner) ?? reported
    const own = [
      row('main', 'main', live('main', app.main.cpu * whole), memory('main', app.main.memory)),
      row('renderer', 'renderer', live('renderer', app.renderer.cpu * whole), memory('renderer', app.renderer.memory)),
      row('other', 'other', live('other', null), memory('other', app.other.memory)),
      row('self', 'otop', live('self', (100 * (now.self - previous.self)) / seconds), memory('self', process.memoryUsage().rss))
    ]
    if (browser) own.push(row('browser', 'browser tabs', live('browser', browser.cpu * whole), memory('browser', browser.memory)))
    if (now.used?.seconds.has('plugins')) own.push(row('plugins', 'other plugins', live('plugins'), memory('plugins')))

    return [
      group('orca', 'Orca', own),
      ...now.spaces.map((w) => {
        const name = w.repoName && w.repoName !== w.worktreeName ? `${w.repoName}/${w.worktreeName}` : w.worktreeName ?? w.name
        return group(w.worktreeId ?? w.teammateId, name, [
          ...(w.chats ?? []).map((c) => row(c.agentSessionId, c.name || c.agent, live(c.agentSessionId, c.cpu), c.memory)),
          ...w.sessions.map((s) => row(s.sessionId, titles.get(s.sessionId), live(s.sessionId, s.cpu), s.memory))
        ])
      })
    ]
  }

  return {
    /** Sampling happens only here, when a visible panel asks. */
    tick() {
      clearTimeout(idle)
      idle = setTimeout(stopGpus, GAP)
      if (answer && performance.now() - previous.at < STEP / 2) return answer
      return (pending ??= sample().finally(() => { pending = null }))
    },
    stop() {
      clearTimeout(idle)
      stopGpus()
    }
  }
}

let sampler = null

export default function activate(orca) {
  sampler = createSampler({ mainPid: process.ppid })
  orca.panels.handle('tick', () => sampler.tick())
}

export function deactivate() {
  sampler?.stop()
}

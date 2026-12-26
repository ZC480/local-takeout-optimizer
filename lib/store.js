import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DEFAULT_TIMEOUT_MS, fetchCoupons, isValidCouponCode, isValidHttpsUrl } from './coupons.js'
import { normalizeCustomRules, normalizePaymentPerk } from './rules.js'

export const BACKGROUND_MS = 30 * 60 * 1000
export const FRESH_MS = 10 * 60 * 1000
export const MAX_STALE_MS = 24 * 60 * 60 * 1000
export const FORCE_MIN_INTERVAL_MS = 5 * 1000
export const OPT_TTL_MS = 30 * 60 * 1000
export const NOTIFY_MIN_INTERVAL_MS = 260 // Strictly <= 4 Hz (limits.dataHz = 4)

export function defaultProfile() {
  return {
    memberships: {
      meituanShenhuiyuan: false,
      elemeChihuoka: false,
      jdPlus: false,
    },
    paymentPerks: [],
    preferences: {
      allowPinhaofan: true,
      allowPickup: false,
      allowAddonForThreshold: true,
      maxAddonBudget: 5,
      includeInstallId: true,
      enableAutoProbe: false,
    },
  }
}

export function normalizeProfile(raw, base = defaultProfile()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return structuredClone(base)
  const out = structuredClone(base)

  if (raw.memberships && typeof raw.memberships === 'object') {
    if (typeof raw.memberships.meituanShenhuiyuan === 'boolean') {
      out.memberships.meituanShenhuiyuan = raw.memberships.meituanShenhuiyuan
    }
    if (typeof raw.memberships.elemeChihuoka === 'boolean') {
      out.memberships.elemeChihuoka = raw.memberships.elemeChihuoka
    }
    if (typeof raw.memberships.jdPlus === 'boolean') {
      out.memberships.jdPlus = raw.memberships.jdPlus
    }
  }

  if (Array.isArray(raw.paymentPerks)) {
    out.paymentPerks = raw.paymentPerks.map(normalizePaymentPerk).filter(Boolean).slice(0, 20)
  }

  if (raw.preferences && typeof raw.preferences === 'object') {
    const p = raw.preferences
    if (typeof p.allowPinhaofan === 'boolean') out.preferences.allowPinhaofan = p.allowPinhaofan
    if (typeof p.allowPickup === 'boolean') out.preferences.allowPickup = p.allowPickup
    if (typeof p.allowAddonForThreshold === 'boolean') {
      out.preferences.allowAddonForThreshold = p.allowAddonForThreshold
    }
    if (typeof p.maxAddonBudget === 'number' && Number.isFinite(p.maxAddonBudget) && p.maxAddonBudget >= 0 && p.maxAddonBudget <= 50) {
      out.preferences.maxAddonBudget = Math.round(p.maxAddonBudget * 100) / 100
    }
    if (typeof p.includeInstallId === 'boolean') out.preferences.includeInstallId = p.includeInstallId
    if (typeof p.enableAutoProbe === 'boolean') out.preferences.enableAutoProbe = p.enableAutoProbe
  }

  return out
}

function validateCachedCouponsData(data) {
  if (!data || typeof data !== 'object') return null
  if (!Array.isArray(data.coupons) || !Array.isArray(data.links)) return null
  const coupons = data.coupons.filter(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof c.platform === 'string' &&
      typeof c.title === 'string' &&
      isValidCouponCode(c.code) &&
      typeof c.key === 'string',
  )
  const links = data.links.filter(
    (l) =>
      l &&
      typeof l === 'object' &&
      typeof l.title === 'string' &&
      isValidHttpsUrl(l.url) &&
      typeof l.key === 'string',
  )
  const more =
    data.more && typeof data.more === 'object' && typeof data.more.title === 'string'
      ? data.more
      : null
  return { coupons, links, more }
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) {
    const err = new Error('等待已取消')
    err.code = 'ABORTED'
    return Promise.reject(err)
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const err = new Error('等待已取消')
      err.code = 'ABORTED'
      reject(err)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function atomicWriteJson(filePath, payload, seqRef) {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  try {
    await chmod(dir, 0o700)
  } catch {
    // Best-effort on Windows / non-POSIX filesystems
  }
  seqRef.n += 1
  const tmpPath = `${filePath}.${process.pid}.${seqRef.n}.tmp`
  const json = JSON.stringify(payload, null, 2)
  try {
    await writeFile(tmpPath, json, { encoding: 'utf8', mode: 0o600 })
    try {
      await chmod(tmpPath, 0o600)
    } catch {
      // Best-effort
    }
    await rename(tmpPath, filePath)
  } catch (error) {
    try {
      await rm(tmpPath, { force: true })
    } catch {
      // Ignore cleanup failure
    }
    throw error
  }
}

export function resolveDshHome(override) {
  if (typeof override === 'string' && override.trim()) return override.trim()
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()) {
    return process.env.DSH_HOME.trim()
  }
  return join(homedir(), '.dsh')
}

export function createStore({
  dshHome,
  pluginName = 'local-takeout-optimizer',
  fetchImpl = globalThis.fetch,
  nowFn = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  freshMs = FRESH_MS,
  maxStaleMs = MAX_STALE_MS,
  forceMinIntervalMs = FORCE_MIN_INTERVAL_MS,
  optTtlMs = OPT_TTL_MS,
  notifyMinIntervalMs = NOTIFY_MIN_INTERVAL_MS,
} = {}) {
  const root = resolveDshHome(dshHome)
  const cachePath = join(root, 'cache', pluginName, 'cache.json')
  const profilePath = join(root, 'data', pluginName, 'profile.json')
  const customRulesPath = join(root, 'data', pluginName, 'custom-rules.json')

  const state = {
    installId: randomBytes(16).toString('hex'),
    fetchedAt: 0,
    data: null,
    error: '',
    loading: false,
    lastAttemptAt: 0,
    lastOptimization: null,
    profile: defaultProfile(),
    customRules: { brands: [], paymentPerks: [] },
  }

  let inFlight = null
  let backgroundTimer = null
  let disposed = false
  const listeners = new Set()
  const writeSeq = { n: 0 }
  let writeChain = Promise.resolve()

  // Coalesced notification scheduler (respects bridge dataHz <= 4)
  let lastNotifyAt = 0
  let notifyTimer = null

  function emitNow() {
    if (disposed) return
    lastNotifyAt = nowFn()
    for (const fn of [...listeners]) {
      try {
        fn()
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  function scheduleNotify() {
    if (disposed || listeners.size === 0) return
    const elapsed = nowFn() - lastNotifyAt
    if (elapsed >= notifyMinIntervalMs) {
      if (notifyTimer) {
        clearTimeout(notifyTimer)
        notifyTimer = null
      }
      emitNow()
      return
    }
    if (!notifyTimer) {
      notifyTimer = setTimeout(() => {
        notifyTimer = null
        emitNow()
      }, Math.max(10, notifyMinIntervalMs - elapsed))
      notifyTimer.unref?.()
    }
  }

  function enqueueWrite(fn) {
    writeChain = writeChain.then(fn, fn).catch(() => {})
    return writeChain
  }

  function persistCache() {
    const snapshot = {
      schema: 1,
      installId: state.installId,
      fetchedAt: state.fetchedAt,
      data: state.data,
      lastOptimization: state.lastOptimization,
    }
    return enqueueWrite(() => atomicWriteJson(cachePath, snapshot, writeSeq))
  }

  function persistProfile() {
    const snapshot = structuredClone(state.profile)
    return enqueueWrite(() => atomicWriteJson(profilePath, snapshot, writeSeq))
  }

  async function loadFromDisk() {
    // 1. Load cache
    try {
      const rawText = await readFile(cachePath, 'utf8')
      const parsed = JSON.parse(rawText)
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.installId === 'string' && /^[a-f0-9]{16,64}$/i.test(parsed.installId)) {
          state.installId = parsed.installId
        }
        const fetchedAt = typeof parsed.fetchedAt === 'number' && Number.isFinite(parsed.fetchedAt) ? parsed.fetchedAt : 0
        const validData = validateCachedCouponsData(parsed.data)
        if (validData && fetchedAt > 0 && nowFn() - fetchedAt <= maxStaleMs) {
          state.fetchedAt = fetchedAt
          state.data = validData
        }
        if (
          parsed.lastOptimization &&
          typeof parsed.lastOptimization === 'object' &&
          typeof parsed.lastOptimization.evaluatedAt === 'number' &&
          nowFn() - parsed.lastOptimization.evaluatedAt <= optTtlMs
        ) {
          state.lastOptimization = parsed.lastOptimization
        }
      }
    } catch {
      // Missing or corrupted cache: start clean without blocking plugin load
    }

    // 2. Load profile
    try {
      const rawProfile = JSON.parse(await readFile(profilePath, 'utf8'))
      state.profile = normalizeProfile(rawProfile)
    } catch {
      state.profile = defaultProfile()
    }

    // 3. Load optional custom rules
    try {
      const rawRules = JSON.parse(await readFile(customRulesPath, 'utf8'))
      state.customRules = normalizeCustomRules(rawRules)
    } catch {
      state.customRules = { brands: [], paymentPerks: [] }
    }

    scheduleNotify()
  }

  const ready = loadFromDisk()

  function getActiveCouponsData() {
    if (!state.data || state.fetchedAt <= 0) return null
    if (nowFn() - state.fetchedAt > maxStaleMs) return null
    return state.data
  }

  function getActiveOptimization() {
    if (!state.lastOptimization) return null
    if (nowFn() - state.lastOptimization.evaluatedAt > optTtlMs) return null
    return state.lastOptimization
  }

  function getSnapshot() {
    const data = getActiveCouponsData()
    return {
      installId: state.installId,
      fetchedAt: data ? state.fetchedAt : 0,
      data,
      error: state.error,
      loading: state.loading,
      lastOptimization: getActiveOptimization(),
      profile: structuredClone(state.profile),
      customRules: state.customRules,
    }
  }

  async function runSharedFetch() {
    state.loading = true
    state.lastAttemptAt = nowFn()
    scheduleNotify()
    try {
      const next = await fetchCoupons({
        installId: state.installId,
        includeInstallId: state.profile.preferences.includeInstallId !== false,
        timeoutMs,
        fetchImpl,
      })
      state.data = next
      state.fetchedAt = nowFn()
      state.error = ''
      await persistCache()
      return getSnapshot()
    } catch (error) {
      state.error = error?.message || '获取优惠券失败'
      throw error
    } finally {
      state.loading = false
      inFlight = null
      scheduleNotify()
    }
  }

  async function ensureFresh({ force = false, maxAgeMs = freshMs, signal } = {}) {
    await raceWithSignal(ready, signal)
    if (disposed) return getSnapshot()

    const now = nowFn()
    const activeData = getActiveCouponsData()
    const isFresh = activeData !== null && now - state.fetchedAt <= maxAgeMs

    if (!force && isFresh) {
      return getSnapshot()
    }

    if (inFlight) {
      return raceWithSignal(inFlight, signal)
    }

    if (force && state.lastAttemptAt > 0 && now - state.lastAttemptAt < forceMinIntervalMs) {
      return getSnapshot()
    }

    inFlight = runSharedFetch()
    // Prevent unhandled rejection when caller aborts before shared promise settles
    inFlight.catch(() => {})
    return raceWithSignal(inFlight, signal)
  }

  async function setLastOptimization(panelSummary) {
    await ready
    state.lastOptimization = panelSummary
    await persistCache()
    scheduleNotify()
  }

  async function updateProfile(patch) {
    await ready
    state.profile = normalizeProfile(patch, state.profile)
    await persistProfile()
    scheduleNotify()
    return structuredClone(state.profile)
  }

  async function reloadCustomRules() {
    try {
      const rawRules = JSON.parse(await readFile(customRulesPath, 'utf8'))
      state.customRules = normalizeCustomRules(rawRules)
    } catch {
      state.customRules = { brands: [], paymentPerks: [] }
    }
    return state.customRules
  }

  function subscribe(fn) {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }

  function startBackgroundLoop(intervalMs = BACKGROUND_MS) {
    stopBackgroundLoop()
    if (disposed) return
    backgroundTimer = setInterval(() => {
      void ensureFresh({ force: false, maxAgeMs: freshMs }).catch(() => {})
    }, intervalMs)
    backgroundTimer.unref?.()
  }

  function stopBackgroundLoop() {
    if (backgroundTimer) {
      clearInterval(backgroundTimer)
      backgroundTimer = null
    }
  }

  function dispose() {
    disposed = true
    stopBackgroundLoop()
    if (notifyTimer) {
      clearTimeout(notifyTimer)
      notifyTimer = null
    }
    listeners.clear()
  }

  return {
    ready,
    paths: { cachePath, profilePath, customRulesPath },
    getSnapshot,
    getActiveCouponsData,
    getActiveOptimization,
    ensureFresh,
    setLastOptimization,
    updateProfile,
    reloadCustomRules,
    subscribe,
    startBackgroundLoop,
    stopBackgroundLoop,
    dispose,
  }
}

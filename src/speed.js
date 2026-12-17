import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const SPEED_UNITS = {
  'B/s': 1, 'byte/s': 1, 'bytes/s': 1,
  'KiB/s': 1024, 'MiB/s': 1024 * 1024, 'GiB/s': 1024 * 1024 * 1024,
  'kB/s': 1000, 'KB/s': 1000, 'MB/s': 1000 * 1000, 'GB/s': 1000 * 1000 * 1000,
}

/**
 * Parse a transfer rate from Git or package-manager progress output.
 * Matches fragments such as `123.45 KiB/s`, `1.2 MiB/s`, or `456 bytes/s`.
 * @param {string} text
 * @returns {number | null} bytes per second, or null when no rate is present
 */
export function parseSpeedFromText(text) {
  if (typeof text !== 'string' || text === '') return null
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(bytes?\/s|B\/s|[KMG]i?B\/s|[KMG]B\/s)/g)]
  if (matches.length === 0) return null
  const last = matches[matches.length - 1]
  const value = Number(last[1])
  const unit = last[2]
  const scale = SPEED_UNITS[unit]
  if (!Number.isFinite(value) || value <= 0 || scale === undefined) return null
  return Math.round(value * scale)
}

/** Format a byte-per-second rate for display. */
export function formatSpeed(bytesPerSecond) {
  if (typeof bytesPerSecond !== 'number' || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  if (bytesPerSecond < 1024) return `${Math.round(bytesPerSecond)} B/s`
  const units = ['KiB/s', 'MiB/s', 'GiB/s']
  let value = bytesPerSecond / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(1)} ${units[index]}`
}

/** Recursively total the bytes of regular files under a directory. */
async function directoryBytes(dir) {
  let total = 0
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      total += await directoryBytes(full)
    } else if (entry.isFile()) {
      try {
        total += (await stat(full)).size
      } catch {
        // The file may be replaced while pnpm writes it.
      }
    }
  }
  return total
}

/** Resolve the pnpm content-addressable store directory from a profile. */
export async function resolvePnpmStoreDir(profileDir) {
  if (typeof profileDir !== 'string' || profileDir === '') return null
  try {
    const raw = await readFile(path.join(profileDir, 'node_modules', '.modules.yaml'), 'utf8')
    const parsed = JSON.parse(raw)
    return typeof parsed.storeDir === 'string' && parsed.storeDir !== '' ? parsed.storeDir : null
  } catch {
    return null
  }
}

/**
 * Estimate the write/download rate of a pnpm store while an install runs.
 * The store grows as packages are downloaded and unpacked, so the sampled rate is an
 * upper-bound estimate of the actual network rate.
 *
 * @param {{ dir: string, intervalMs?: number, onSpeed?: (bytesPerSecond: number) => void }} options
 */
export function createStoreSpeedMonitor(options) {
  const intervalMs = Number.isInteger(options.intervalMs) && options.intervalMs >= 100 ? options.intervalMs : 750
  let timer = null
  let stopped = false
  let lastBytes = 0
  let lastAt = 0
  const tick = async () => {
    if (stopped) return
    const bytes = await directoryBytes(options.dir)
    const now = Date.now()
    if (lastAt > 0 && now > lastAt) {
      const delta = bytes - lastBytes
      if (delta > 0) {
        const rate = Math.round((delta / (now - lastAt)) * 1000)
        if (rate > 0) options.onSpeed?.(rate)
      }
    }
    lastBytes = bytes
    lastAt = now
  }
  return {
    start() {
      if (timer !== null) return
      directoryBytes(options.dir).then(bytes => {
        lastBytes = bytes
        lastAt = Date.now()
        if (stopped) return
        timer = setInterval(() => { void tick() }, intervalMs)
        if (typeof timer.unref === 'function') timer.unref()
      }).catch(() => {})
    },
    stop() {
      stopped = true
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    },
  }
}

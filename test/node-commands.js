import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

function resolveOnWindows(command) {
  if (path.isAbsolute(command)) return command
  const extensions = path.extname(command) === '' ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : ['']
  for (const directory of (process.env.PATH || '').split(';')) {
    const candidateDir = directory.replace(/^"|"$/g, '')
    if (candidateDir === '') continue
    for (const extension of extensions) {
      const candidate = path.join(candidateDir, command + extension)
      if (existsSync(candidate)) return candidate
    }
  }
  return command
}

/**
 * Test-only implementation of the same command-runner shape as the Host subprocess wrapper.
 * It avoids importing Host code into local tests while exercising real Git and pnpm processes.
 */
export function createNodeCommands() {
  return {
    run(request) {
      return new Promise((resolve, reject) => {
        let executable = request.argv[0]
        let args = request.argv.slice(1)
        if (process.platform === 'win32') {
          executable = resolveOnWindows(executable)
          if (/\.(?:cmd|bat)$/i.test(executable)) {
            args = ['/d', '/s', '/c', 'call', executable, ...args]
            executable = process.env.ComSpec || 'cmd.exe'
          }
        }
        const child = spawn(executable, args, {
          cwd: request.cwd,
          env: { ...process.env, ...(request.env ?? {}) },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
        let stdout = ''
        let stderr = ''
        let timedOut = false
        let aborted = false
        let settled = false
        const cap = text => text.length > 262144 ? text.slice(-262144) : text
        const timer = setTimeout(() => {
          timedOut = true
          child.kill()
        }, request.timeoutMs ?? 120000)
        const onAbort = () => {
          aborted = true
          child.kill()
        }
        request.signal?.addEventListener('abort', onAbort, { once: true })
        if (request.signal?.aborted) onAbort()
        child.stdout.on('data', chunk => { stdout = cap(stdout + chunk.toString('utf8')) })
        child.stderr.on('data', chunk => { stderr = cap(stderr + chunk.toString('utf8')) })
        child.on('error', error => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          request.signal?.removeEventListener('abort', onAbort)
          reject(error)
        })
        child.on('close', (exitCode, signal) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          request.signal?.removeEventListener('abort', onAbort)
          resolve({ exitCode, signal, stdout, stderr, timedOut, aborted, truncated: false })
        })
      })
    },
  }
}

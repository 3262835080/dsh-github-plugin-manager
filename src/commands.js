import { ERROR_CODES, PluginError } from './errors.js'

const OUTPUT_CAP_BYTES = 256 * 1024
const GRACE_MS = 2000

function capTail(text, incoming) {
  const combined = text + incoming
  if (Buffer.byteLength(combined, 'utf8') <= OUTPUT_CAP_BYTES) return { text: combined, truncated: false }
  let trimmed = combined
  while (Buffer.byteLength(trimmed, 'utf8') > OUTPUT_CAP_BYTES) {
    trimmed = trimmed.slice(Math.max(1, Math.floor(trimmed.length / 8)))
  }
  return { text: trimmed, truncated: true }
}

/**
 * Wrap the Host subprocess service with a single, shell-free argv runner.
 * No command string is constructed and no shell is used.
 *
 * @param {any} subprocess - Host ctx.subprocess service.
 */
export function createHostCommands(subprocess) {
  return {
    /**
     * @param {{
     *   argv: readonly string[],
     *   cwd: string,
     *   timeoutMs?: number,
     *   signal?: AbortSignal,
     *   env?: Readonly<Record<string, string>>,
     *   onOutput?: (text: string, stream: 'stdout'|'stderr') => void,
     * }} request
     */
    async run(request) {
      const timeoutSignal = AbortSignal.timeout(request.timeoutMs ?? 120000)
      const signal = request.signal === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, request.signal])
      let executable
      let argv
      try {
        executable = await subprocess.resolveExecutable(request.argv[0], request.env, signal)
        argv = [executable, ...request.argv.slice(1)]
        if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(executable)) {
          // Host subprocess spawn takes a fully resolved executable; Node cannot launch a
          // .cmd/.bat directly on Windows. Use the system command processor in its
          // documented batch-file form, with the path as a separate argv entry.
          const commandProcessor = await subprocess.resolveExecutable(process.env.ComSpec || 'cmd.exe', undefined, signal)
          argv = [commandProcessor, '/d', '/s', '/c', 'call', executable, ...request.argv.slice(1)]
        }
      } catch (error) {
        throw new PluginError(
          ERROR_CODES.STAGING_FAILED,
          `Could not resolve ${request.argv[0] ?? 'command'}: ${error instanceof Error ? error.message : String(error)}`,
          { executable: request.argv[0] ?? null },
          { cause: error },
        )
      }
      const streaming = typeof request.onOutput === 'function'
      let handle
      try {
        handle = subprocess.spawn({
          argv,
          cwd: request.cwd,
          stdio: {
            stdin: 'ignore',
            stdout: streaming ? 'pipe' : { maxBytes: OUTPUT_CAP_BYTES },
            stderr: streaming ? 'pipe' : { maxBytes: OUTPUT_CAP_BYTES },
          },
          graceMs: GRACE_MS,
          signal,
          ...(request.env === undefined || Object.keys(request.env).length === 0 ? {} : { env: request.env }),
        })
      } catch (error) {
        throw new PluginError(
          ERROR_CODES.STAGING_FAILED,
          `Could not start ${request.argv[0] ?? 'command'}: ${error instanceof Error ? error.message : String(error)}`,
          { executable: request.argv[0] ?? null },
          { cause: error },
        )
      }
      let streamedStdout = ''
      let streamedStderr = ''
      let truncated = false
      const pumps = []
      if (streaming) {
        const pump = (stream, streamName) => {
          if (!stream || typeof stream.on !== 'function') return
          stream.on('data', chunk => {
            const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
            try {
              request.onOutput(text, streamName)
            } catch {
              // A progress observer must never break the command runner.
            }
            if (streamName === 'stdout') {
              const capped = capTail(streamedStdout, text)
              streamedStdout = capped.text
              truncated = truncated || capped.truncated
            } else {
              const capped = capTail(streamedStderr, text)
              streamedStderr = capped.text
              truncated = truncated || capped.truncated
            }
          })
          pumps.push(new Promise(resolve => {
            stream.once?.('end', resolve)
            stream.once?.('close', resolve)
            stream.once?.('error', resolve)
          }))
        }
        pump(handle.stdout, 'stdout')
        pump(handle.stderr, 'stderr')
      }
      let outcome
      try {
        outcome = await handle.done
      } catch (error) {
        if (!timeoutSignal.aborted && request.signal?.aborted !== true) {
          throw new PluginError(
            ERROR_CODES.STAGING_FAILED,
            `Command ${request.argv[0] ?? ''} failed before exit: ${error instanceof Error ? error.message : String(error)}`,
            { executable: request.argv[0] ?? null },
            { cause: error },
          )
        }
        outcome = { exitCode: null, signal: null }
      }
      try {
        await handle.waitForExit()
      } catch {
        // The result below still records timeout/abort; provider diagnostics are not guessed.
      }
      if (streaming && pumps.length > 0) {
        await Promise.race([
          Promise.all(pumps),
          new Promise(resolve => setTimeout(resolve, 1000)),
        ])
      }
      const stdout = streaming
        ? { text: streamedStdout, lossy: truncated }
        : handle.collected?.stdout?.readFrom(0) ?? { text: '', lossy: false }
      const stderr = streaming
        ? { text: streamedStderr, lossy: truncated }
        : handle.collected?.stderr?.readFrom(0) ?? { text: '', lossy: false }
      const timedOut = timeoutSignal.aborted
      const aborted = request.signal?.aborted === true
      return {
        exitCode: outcome.exitCode,
        signal: outcome.signal ?? null,
        stdout: stdout.text,
        stderr: stderr.text,
        timedOut,
        aborted,
        truncated: stdout.lossy === true || stderr.lossy === true,
      }
    },
  }
}

import spawn from 'cross-spawn';
import { sanitizeLog } from './util.js';

export class ProcessError extends Error {
  constructor(command, code, output = '') {
    const tail = output.trim().split(/\r?\n/).slice(-12).join('\n');
    super(`${command} exited with code ${code}.${tail ? `\n${tail}` : ''}`);
    this.name = 'ProcessError';
    this.exitCode = code;
    this.output = output;
  }
}

function stopChild(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    killer.on('error', () => child.kill('SIGTERM'));
  } else {
    child.kill('SIGTERM');
  }
}

export function runProcess(command, args = [], options = {}) {
  const {
    cwd,
    env,
    signal,
    onOutput,
    onSpawn,
    timeout = 0,
    maxBuffer = 8 * 1024 * 1024,
  } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was cancelled.', 'AbortError'));
      return;
    }

    let output = '';
    let settled = false;
    const child = spawn(command, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      shell: false,
      windowsHide: true,
    });

    const append = (chunk) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-maxBuffer);
      onOutput?.(sanitizeLog(text));
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      callback(value);
    };
    const abort = () => {
      stopChild(child);
      finish(reject, new DOMException('The operation was cancelled.', 'AbortError'));
    };
    const timer = timeout > 0
      ? setTimeout(() => {
          stopChild(child);
          finish(reject, new ProcessError(command, 'TIMEOUT', output));
        }, timeout)
      : null;

    signal?.addEventListener('abort', abort, { once: true });
    child.on('spawn', () => onSpawn?.(child));
    child.on('error', (error) => {
      if (error.code === 'ENOENT') {
        finish(reject, new Error(`Command not found: ${command}`));
      } else {
        finish(reject, error);
      }
    });
    child.on('close', (code, closeSignal) => {
      if (code === 0) {
        finish(resolve, { code, output });
      } else {
        finish(reject, new ProcessError(command, code ?? closeSignal ?? 'UNKNOWN', output));
      }
    });
  });
}

export async function capture(command, args = [], options = {}) {
  const result = await runProcess(command, args, {
    ...options,
    timeout: options.timeout ?? 10_000,
    maxBuffer: options.maxBuffer ?? 1024 * 1024,
  });
  return result.output.trim();
}

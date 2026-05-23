import { spawn } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE_DIR } from './config.js';

async function checkSox(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = spawn('sox', ['--version']);
    probe.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`sox exited with ${code}`)),
    );
    probe.once('error', () =>
      reject(new Error('sox is not installed. Install with: brew install sox')),
    );
  });
}

/**
 * Read one keypress from the terminal. Resolves to the key pressed
 * ('enter', 'space', 'q', etc.) or rejects on Ctrl+C so callers can
 * propagate the abort. Always restores stdin to its prior state.
 *
 * Raw mode is used instead of readline because pnpm's filter wrapper
 * can swallow readline's 'line' events — raw mode bypasses that path
 * and reads bytes directly from the TTY.
 */
function waitForKeypress(): Promise<void> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      reject(
        new Error(
          'stdin is not a TTY — voice recording needs an interactive terminal. ' +
            'Try running `tsx tracker/src/cli.ts` directly, or use --text "...".',
        ),
      );
      return;
    }

    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(wasRaw);
      stdin.pause();
    };

    const onData = (buf: Buffer) => {
      // Ctrl+C in raw mode arrives as 0x03 — translate to a clean abort.
      if (buf.length === 1 && buf[0] === 0x03) {
        cleanup();
        reject(new Error('Recording cancelled.'));
        return;
      }
      cleanup();
      resolve();
    };

    stdin.on('data', onData);
  });
}

/**
 * Record audio from the system default input device into a 16kHz mono WAV
 * (whisper.cpp's preferred format). Stops when the user presses any key.
 * Returns the absolute path to the recorded clip.
 */
export async function recordMeal(): Promise<string> {
  await checkSox();
  await mkdir(CACHE_DIR, { recursive: true });
  const wavPath = join(CACHE_DIR, `clip-${Date.now()}.wav`);

  console.log('🎤 Speak your meal. Press any key to stop (Ctrl+C to cancel)...');

  const rec = spawn(
    'sox',
    ['-d', '-r', '16000', '-c', '1', '-b', '16', wavPath],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let stderr = '';
  rec.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const recExited = new Promise<number | null>((resolve) =>
    rec.once('close', (code) => resolve(code)),
  );

  try {
    await waitForKeypress();
  } catch (err) {
    rec.kill('SIGINT');
    await recExited;
    throw err;
  }

  rec.kill('SIGINT');
  const code = await recExited;

  // sox returns 0 on SIGINT-then-flush; non-zero or missing file means trouble.
  const wavStat = await stat(wavPath).catch(() => null);
  if (code !== 0 || !wavStat || wavStat.size < 1024) {
    const detail = stderr.trim() || `(no stderr; exit ${code}; size ${wavStat?.size ?? 'missing'})`;
    throw new Error(`Recording failed.\n  ${detail}`);
  }

  return wavPath;
}

import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import readline from 'node:readline';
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
 * Record audio from the system default input device into a 16kHz mono WAV
 * (whisper.cpp's preferred format). Stops when the user presses Enter.
 * Returns the absolute path to the recorded clip.
 */
export async function recordMeal(): Promise<string> {
  await checkSox();
  await mkdir(CACHE_DIR, { recursive: true });
  const wavPath = join(CACHE_DIR, `clip-${Date.now()}.wav`);

  console.log('🎤 Speak your meal. Press Enter to stop...');

  const rec = spawn(
    'sox',
    ['-d', '-r', '16000', '-c', '1', '-b', '16', wavPath],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  // Wait for Enter, then send SIGINT to sox so it flushes the WAV cleanly.
  await new Promise<void>((resolve) => {
    const rl = readline.createInterface({ input: process.stdin });
    rl.once('line', () => {
      rl.close();
      resolve();
    });
  });

  rec.kill('SIGINT');
  await new Promise<void>((resolve) => rec.once('close', () => resolve()));

  return wavPath;
}

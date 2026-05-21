import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { WHISPER_BIN, WHISPER_MODEL } from './config.js';

/**
 * Run whisper.cpp locally on a WAV file and return the transcript.
 * Requires `scripts/setup-whisper.sh` to have been run.
 */
export async function transcribe(wavPath: string): Promise<string> {
  try {
    await access(WHISPER_BIN);
    await access(WHISPER_MODEL);
  } catch {
    throw new Error(
      'whisper.cpp not built. Run: bash scripts/setup-whisper.sh',
    );
  }

  const outputBase = wavPath.replace(/\.wav$/, '');

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(
      WHISPER_BIN,
      [
        '-m', WHISPER_MODEL,
        '-f', wavPath,
        '-otxt',
        '-of', outputBase,
        '-nt', // no timestamps
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    proc.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`whisper-cli exited with ${code}`)),
    );
    proc.once('error', reject);
  });

  const text = await readFile(`${outputBase}.txt`, 'utf8');
  return text.trim();
}

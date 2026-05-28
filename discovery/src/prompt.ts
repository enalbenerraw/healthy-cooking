import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

export async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/**
 * Open $EDITOR on a JSON tempfile pre-populated with `data`, return the
 * parsed result. Used for the `edit` branch of normalize's confirmation —
 * lets the user hand-fix a misclassified row before it lands on disk.
 */
export async function editJson<T>(data: T): Promise<T> {
  const editor = process.env.EDITOR || 'vi';
  const dir = await mkdtemp(join(tmpdir(), 'normalize-'));
  const path = join(dir, 'proposal.json');
  await writeFile(path, JSON.stringify(data, null, 2));

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(editor, [path], { stdio: 'inherit' });
    proc.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${editor} exited with code ${code}`)),
    );
    proc.once('error', reject);
  });

  const raw = await readFile(path, 'utf8');
  await rm(dir, { recursive: true, force: true });

  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new Error(
      `Edited file is not valid JSON — discarding edits.\n${(err as Error).message}`,
    );
  }
}

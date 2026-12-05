// Run every logged meal through the tracker's real pipeline twice: once with
// Claude Haiku (today's path) and once with Apple's on-device model swapped in
// for both the meal parse and the USDA pick. Writes one JSON file for
// score.py. Meal data stays outside this repo: pass the CSV and output paths.
//
//   cd tracker && pnpm exec tsx ../ios/Spikes/ParseBench/run.mts \
//     ../../healthy-cooking-data/log-backup/2026-W49.csv \
//     ../../healthy-cooking-data/spikes/parsebench/results.json
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ParsedMeal } from '@healthy-cooking/shared';
import { lookupFood } from '../../../tracker/src/fdc.ts';
import { SYSTEM as SELECT_SYSTEM, type SelectFn } from '../../../tracker/src/fdc-select.ts';
import { prepareLog, type LogDeps } from '../../../tracker/src/log-core.ts';
import { SYSTEM as PARSE_SYSTEM, recipeMenu } from '../../../tracker/src/parse.ts';
import type { RecipeRef } from '../../../tracker/src/recipe.ts';

const [csvPath, outPath] = process.argv.slice(2);
if (!csvPath || !outPath) throw new Error('usage: run.mts <log.csv> <results.json>');

// --- Ground truth: the rows you confirmed, grouped into meals ---------------

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(cell), (cell = '');
    else if (c === '\n') row.push(cell), rows.push(row), (row = []), (cell = '');
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i] ?? ''])));
}

const meals = new Map<string, { transcript: string; rows: Record<string, string>[] }>();
for (const r of parseCsv(readFileSync(csvPath, 'utf8'))) {
  if (!r.raw_transcript?.trim() || r.raw_transcript.startsWith('[recipe:')) continue;
  const key = `${r.timestamp}\u0000${r.raw_transcript}`;
  if (!meals.has(key)) meals.set(key, { transcript: r.raw_transcript, rows: [] });
  meals.get(key)!.rows.push(r);
}

// --- Apple's on-device model, via the Swift server --------------------------

const here = dirname(fileURLToPath(import.meta.url));
const server = spawn(join(here, '.build/release/ParseBench'), [], { stdio: ['pipe', 'pipe', 'inherit'] });
const pending = new Map<number, (reply: any) => void>();
createInterface({ input: server.stdout! }).on('line', (line) => {
  const reply = JSON.parse(line);
  pending.get(reply.id)?.(reply);
  pending.delete(reply.id);
});
let nextId = 1;
const appleMs: { op: string; ms: number }[] = [];
function ask(op: string, system: string, prompt: string, ids?: string[]): Promise<any> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, (reply) => {
      appleMs.push({ op, ms: reply.ms });
      reply.ok ? resolve(reply.result) : reject(new Error(`apple ${op}: ${reply.error}`));
    });
    server.stdin!.write(JSON.stringify({ id, op, system, prompt, ids }) + '\n');
  });
}

// Same user message as tracker/src/parse.ts parseMeal.
async function appleParse(transcript: string, recipes: RecipeRef[]): Promise<ParsedMeal> {
  return ask('parse', PARSE_SYSTEM, `Parse this meal description:\n\n"${transcript}"${recipeMenu(recipes)}`);
}

// Same user message and answer handling as tracker/src/fdc-select.ts haikuSelect.
const appleSelect: SelectFn = async (query, candidates) => {
  const list = candidates.map((c) => `- ${c.fdcId}: ${c.description}`).join('\n');
  const ids = candidates.map((c) => String(c.fdcId));
  const r = await ask('select', SELECT_SYSTEM, `Food said: "${query}"\n\nUSDA candidates:\n${list}`, ids);
  if (r.fdc_id !== 'none') return { fdcId: Number(r.fdc_id), usdaName: null };
  return { fdcId: null, usdaName: (r.usda_name ?? '').trim() || null };
};

// Variant 2 instructions, written for a ~3B model: short, no example foods.
const PARSE_SYSTEM_V2 = `Extract the foods a person said they ate, for a food log.

Rules:
- One item per food named in the description. Never add a food that is not in the description, even a common side.
- Keep every describing word in the name: type, variety, and cooking method ("muenster cheese", "sourdough bread", "steamed cauliflower"). Leave quantity and unit words out of the name.
- Grains, rice, pasta, oats, beans, lentils, meat, poultry, and fish are eaten cooked: start their name with "cooked" unless a cooking method or "raw" was said.
- Spell out shorthand: "mayo" is "mayonnaise", "PB" is "peanut butter".
- grams_per_unit is the weight of ONE unit. Typical: slice of bread 30 to 40, egg 50, cup of cooked grains 160, cup of leafy greens 30, cup of liquid 240, tbsp 14, tsp 5.`;

async function appleParseV2(transcript: string, recipes: RecipeRef[]): Promise<ParsedMeal> {
  return ask('parse2', PARSE_SYSTEM_V2, `Meal description:\n\n"${transcript}"${recipeMenu(recipes)}`);
}

const appleLookup = (q: string) => lookupFood(q, { select: appleSelect, useCache: false });
const allModels: Record<string, LogDeps> = {
  claude: { lookup: (q) => lookupFood(q, { useCache: false }) },
  apple: { parse: appleParse, lookup: appleLookup },
  apple2: { parse: appleParseV2, lookup: appleLookup },
};
const models = Object.fromEntries(
  (process.env.MODELS ?? 'claude,apple').split(',').map((m) => [m, allModels[m]!]),
);

// --- Run ---------------------------------------------------------------------

const results = [];
let n = 0;
const limit = Number(process.env.LIMIT ?? Infinity);
for (const meal of meals.values()) {
  if (n >= limit) break;
  n++;
  const entry: Record<string, unknown> = { transcript: meal.transcript, truth: meal.rows };
  for (const [name, deps] of Object.entries(models)) {
    const start = Date.now();
    try {
      const prepared = await prepareLog({ kind: 'text', transcript: meal.transcript }, deps);
      entry[name] = { ms: Date.now() - start, rows: prepared.rows, parsed: prepared.parsed };
    } catch (err) {
      entry[name] = { ms: Date.now() - start, error: err instanceof Error ? err.message : String(err) };
    }
  }
  results.push(entry);
  process.stderr.write(`meal ${n}/${meals.size}\n`);
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ meals: results, appleMs }, null, 2));
server.stdin!.end();
process.stderr.write(`wrote ${outPath}\n`);

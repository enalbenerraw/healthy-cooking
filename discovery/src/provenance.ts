import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { fetchUrl } from './fetch.js';
import { htmlToText } from './prose.js';
import { requireEnv } from './secrets.js';

// Adapt-on-save provenance linter: when a discovery-derived recipe is
// published, confirm its write-up prose is the owner's own words, not a
// near-copy of the source. Two tiers — a free placeholder/emptiness check,
// then a live re-fetch + Haiku wording-similarity judgment (discovery's own
// HTML cache is a generic 7-day-TTL HTTP cache, not tied to a recipe's
// publish lifecycle, so by the time `published: true` gets flipped the
// cached copy has almost certainly expired; re-fetching is the only way
// back to "what did the source actually say").

const __dirname = dirname(fileURLToPath(import.meta.url));
const RECIPES_DIR = resolve(__dirname, '..', '..', 'content', 'recipes');
const ADAPTED_DIR = join(RECIPES_DIR, 'adapted');
const FOUND_DIR = join(RECIPES_DIR, 'found');

// Below this many characters of checkable prose, there's nothing to have
// plausibly written yet — flag as empty rather than spending a fetch+LLM
// call confirming the obvious.
const MIN_PROSE_CHARS = 20;

const NOTES_HEADING_RE = /^##\s+Notes\s*$/m;

/**
 * Pull the prose that should be the recipe owner's own words out of a
 * discovery-derived recipe body. 'adapted' bodies dump the source's
 * ingredient lines verbatim by design (`## Ingredients (as imported)`) —
 * only text after `## Notes` is checkable; returns null if that heading is
 * missing rather than guessing (the alternative is including verbatim
 * source content in what gets judged). 'found' bodies are prose-only; every
 * HTML comment (generated or user-added) is instructional scaffolding, not
 * content, and is stripped.
 */
export function extractCheckableProse(
  subtype: 'adapted' | 'found',
  body: string,
): string | null {
  if (subtype === 'adapted') {
    const m = body.match(NOTES_HEADING_RE);
    if (!m || m.index === undefined) return null;
    return body.slice(m.index + m[0].length).trim();
  }
  return body.replace(/<!--[\s\S]*?-->/g, '').trim();
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

const ADAPTED_PLACEHOLDER = 'add your adaptation notes here';
const FOUND_PLACEHOLDER = 'write a few lines here about why you make it';

/** True if the generator's unedited scaffold text is still present. */
export function looksUnedited(subtype: 'adapted' | 'found', checkable: string): boolean {
  const norm = normalizeWhitespace(checkable);
  return norm.includes(subtype === 'adapted' ? ADAPTED_PLACEHOLDER : FOUND_PLACEHOLDER);
}

export interface ProvenanceCandidate {
  slug: string;
  subtype: 'adapted' | 'found';
  path: string;
  sourceUrl: string;
  /** Drafts may still be unwritten; they only fail if they carry copied prose. */
  published: boolean;
}

// Subset of recipe frontmatter this check actually consumes — deliberately
// lenient (no .strict()) since the full recipe schema lives in and evolves
// independently of site/src/content.config.ts.
const RecipeFrontmatterSchema = z.object({
  published: z.boolean().default(false),
  source: z.object({ url: z.string().optional() }).optional(),
});

async function listDir(
  dir: string,
  subtype: 'adapted' | 'found',
): Promise<ProvenanceCandidate[]> {
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const out: ProvenanceCandidate[] = [];
  for (const file of files) {
    if (!file.endsWith('.md')) continue;
    const path = join(dir, file);
    const raw = await readFile(path, 'utf8');
    const match = raw.match(/^---\n([\s\S]*?)\n---/);
    if (!match) continue;
    const parsed = RecipeFrontmatterSchema.safeParse(parseYaml(match[1]!));
    if (!parsed.success) continue;
    const url = parsed.data.source?.url;
    if (!url) continue;
    out.push({
      slug: file.replace(/\.md$/, ''),
      subtype,
      path,
      sourceUrl: url,
      published: parsed.data.published,
    });
  }
  return out;
}

/**
 * Source-backed discovery recipes (adapted + found), drafts included: the
 * repo is public, so every committed file is published whatever its
 * `published` flag says. Original recipes have no `source` field and are
 * excluded by construction.
 * `opts.slugs` restricts to specific files (the pre-push hook's exact,
 * git-diff-scoped set) — `undefined` means everything, but `[]` means
 * *nothing* (a real, meaningful scope: "the diff touched zero recipe
 * files," not "no restriction was given"). Callers that want "everything"
 * must omit `slugs` entirely, not pass an empty array. `opts.dirs`
 * overrides the two source directories — test-only, mirrors
 * `WriteNormalizedOptions.outDir` in normalize.ts.
 */
export async function listSourced(opts: {
  slugs?: string[];
  dirs?: { adapted: string; found: string };
} = {}): Promise<ProvenanceCandidate[]> {
  const { adapted, found } = opts.dirs ?? { adapted: ADAPTED_DIR, found: FOUND_DIR };
  const all = [...(await listDir(adapted, 'adapted')), ...(await listDir(found, 'found'))];
  if (opts.slugs === undefined) return all;
  const wanted = new Set(opts.slugs);
  return all.filter((c) => wanted.has(c.slug));
}

export type ProvenanceJudge = (
  sourceText: string,
  recipeProse: string,
) => Promise<{ too_similar: boolean; reason: string }>;

export type SourceFetcher = (url: string) => Promise<{ status: number; body: string }>;

export type Verdict =
  | { kind: 'clean' }
  | { kind: 'flagged'; reason: string }
  | { kind: 'unverifiable'; reason: string };

const ProvenanceVerdictSchema = z.object({
  too_similar: z
    .boolean()
    .describe(
      "True if the write-up's WORDING/PHRASING substantially reproduces the source " +
        'text — near-verbatim sentences or lightly reworded (synonym-swapped) prose ' +
        "that follows the source's sentence structure closely. False when ideas, " +
        'steps, or facts overlap (inherent to describing the same dish) but the ' +
        "language is the recipe owner's own. Shared factual content (ingredient " +
        'names, standard cooking verbs, the dish name itself) is never by itself ' +
        'grounds for true.',
    ),
  reason: z
    .string()
    .min(1)
    .describe(
      'One or two sentences explaining the verdict. If true, quote or closely ' +
        'paraphrase the specific overlapping phrase(s) as evidence.',
    ),
});

const SYSTEM_PROMPT = `You judge whether a home cook's recipe write-up copies the wording of its source page too closely, for a recipe-discovery tool that credits and links sources but never reproduces their prose.

Rules:
- Flag (too_similar=true) ONLY when the write-up's wording substantially reproduces the source's own phrasing — near-verbatim sentences, or lightly reworded prose that closely follows the source's sentence structure.
- Do NOT flag shared facts, ingredients, or steps that are simply inherent to describing the same dish — that overlap is expected, not a violation. Different phrasing, structure, or personal commentary covering similar ground is fine, even if the topic overlaps heavily.
- If flagging, quote or closely paraphrase the specific overlapping phrase(s) in your reason.`;

let client: Anthropic | undefined;
function getClient(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  return client;
}

const defaultJudge: ProvenanceJudge = async (sourceText, recipeProse) => {
  const res = await getClient().messages.parse({
    model: 'claude-haiku-4-5',
    max_tokens: 512,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Source page text:\n${sourceText}\n\n---\n\nRecipe write-up to judge:\n${recipeProse}`,
      },
    ],
    output_config: { format: zodOutputFormat(ProvenanceVerdictSchema) },
  });
  const parsed = res.parsed_output as z.infer<typeof ProvenanceVerdictSchema> | null;
  if (!parsed) throw new Error('Model returned no parsed verdict.');
  return parsed;
};

const defaultFetch: SourceFetcher = async (url) => {
  const res = await fetchUrl(url);
  return { status: res.status, body: res.body };
};

/**
 * Check one candidate. Never throws — network/API failures resolve to
 * 'unverifiable' so one broken source URL can't fail an entire run.
 */
export async function checkOne(
  candidate: ProvenanceCandidate,
  opts: { fetch?: SourceFetcher; judge?: ProvenanceJudge } = {},
): Promise<Verdict> {
  const fetchFn = opts.fetch ?? defaultFetch;
  const judge = opts.judge ?? defaultJudge;

  const raw = await readFile(candidate.path, 'utf8');
  const bodyMatch = raw.match(/^---\n[\s\S]*?\n---\n?([\s\S]*)$/);
  const body = bodyMatch?.[1] ?? '';

  const checkable = extractCheckableProse(candidate.subtype, body);
  if (checkable === null) {
    return {
      kind: 'unverifiable',
      reason:
        candidate.subtype === 'adapted'
          ? "Could not find the '## Notes' section to check."
          : 'Could not parse the body to check.',
    };
  }

  // A draft with nothing written yet copies nothing; only a published recipe
  // must carry a write-up of its own.
  const unwritten =
    checkable.length < MIN_PROSE_CHARS || looksUnedited(candidate.subtype, checkable);
  if (unwritten && !candidate.published) return { kind: 'clean' };

  if (checkable.length < MIN_PROSE_CHARS) {
    return {
      kind: 'flagged',
      reason: 'The write-up is empty or too short to be original content — nothing has been written yet.',
    };
  }

  if (looksUnedited(candidate.subtype, checkable)) {
    return {
      kind: 'flagged',
      reason: 'The generated placeholder text is still present — write your own notes before publishing.',
    };
  }

  let sourceHtml: string;
  try {
    const res = await fetchFn(candidate.sourceUrl);
    sourceHtml = res.body;
  } catch (err) {
    return {
      kind: 'unverifiable',
      reason: `Could not fetch the source (${err instanceof Error ? err.message : String(err)}).`,
    };
  }

  const sourceText = htmlToText(sourceHtml);
  if (!sourceText) {
    return { kind: 'unverifiable', reason: 'Source page had no extractable text.' };
  }

  try {
    const verdict = await judge(sourceText, checkable);
    return verdict.too_similar ? { kind: 'flagged', reason: verdict.reason } : { kind: 'clean' };
  } catch (err) {
    return {
      kind: 'unverifiable',
      reason: `Provenance judgment failed (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

export interface RunResult {
  clean: string[];
  flagged: { slug: string; reason: string }[];
  unverifiable: { slug: string; reason: string }[];
}

export async function runProvenanceCheck(scope: {
  slugs?: string[];
  all?: boolean;
} = {}): Promise<RunResult> {
  const candidates = scope.all
    ? await listSourced()
    : await listSourced({ slugs: scope.slugs });

  const result: RunResult = { clean: [], flagged: [], unverifiable: [] };
  for (const candidate of candidates) {
    const verdict = await checkOne(candidate);
    if (verdict.kind === 'clean') result.clean.push(candidate.slug);
    else if (verdict.kind === 'flagged') result.flagged.push({ slug: candidate.slug, reason: verdict.reason });
    else result.unverifiable.push({ slug: candidate.slug, reason: verdict.reason });
  }
  return result;
}

/** Pure text formatter for the CLI — problems first, then a clean summary. */
export function formatRunResult(result: RunResult): string {
  const lines: string[] = [];
  for (const f of result.flagged) lines.push(`✗ ${f.slug}: ${f.reason}`);
  for (const u of result.unverifiable) lines.push(`⚠ ${u.slug}: unable to verify — ${u.reason}`);
  if (result.flagged.length === 0 && result.unverifiable.length === 0) {
    lines.push(
      result.clean.length > 0
        ? `✓ Provenance check passed for ${result.clean.length} recipe(s): ${result.clean.join(', ')}`
        : '✓ Nothing to check.',
    );
  } else if (result.clean.length > 0) {
    lines.push(`✓ Clean: ${result.clean.join(', ')}`);
  }
  return lines.join('\n');
}

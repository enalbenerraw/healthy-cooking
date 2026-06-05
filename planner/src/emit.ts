import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import type { DailyTargets } from '@healthy-cooking/shared';
import { REPO_ROOT } from 'tracker/config';
import type { FocusSession, MenuDay } from './types.js';

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/** Local-midnight date for the Monday on or after `today`. */
export function upcomingMonday(today: Date): Date {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dow = d.getDay(); // 0 Sun … 6 Sat
  const offset = (1 - dow + 7) % 7; // 0 if already Monday
  d.setDate(d.getDate() + offset);
  return d;
}

/** Day labels (Monday, Tuesday, …) for `count` days starting at a Monday. */
export function weekdayLabels(count: number): string[] {
  return Array.from({ length: count }, (_, i) => WEEKDAYS[i % 7]!);
}

function ymd(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** ISO-8601 week label, e.g. "2026-w24", for a date (used in the filename). */
export function isoWeekLabel(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = (d.getUTCDay() + 6) % 7; // Mon=0
  d.setUTCDate(d.getUTCDate() - day + 3); // Thursday of this ISO week
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const fd = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - fd + 3);
  const week = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return `${d.getUTCFullYear()}-w${String(week).padStart(2, '0')}`;
}

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** Natural join: "a, b, and c" with an Oxford comma (prose), or "a, b & c"
 * without one (`oxford: false`, for titles). */
function joinNatural(items: string[], conj: string, oxford = true): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} ${conj} ${items[1]}`;
  const head = items.slice(0, -1).join(', ');
  const last = items[items.length - 1];
  return oxford ? `${head}, ${conj} ${last}` : `${head} ${conj} ${last}`;
}

function slugify(focus: string[], explicit?: string): string {
  if (explicit) return explicit;
  return focus
    .slice(0, 3)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface BuildMenuArgs {
  focus: FocusSession;
  targets: DailyTargets;
  days: MenuDay[];
  /** Monday the week starts on (local midnight). */
  weekStart: Date;
  /** Date the menu was drafted. */
  today: Date;
  /** Optional filename-slug override. */
  slug?: string;
}

export interface RenderedMenu {
  filename: string;
  content: string;
}

/**
 * Build a schema-valid menu markdown file (frontmatter + body) from a planned
 * week. Pure — all dates are injected so it's deterministic and testable.
 * Always `published: false`: a draft for the user to review, fill any TODO
 * slots, and publish explicitly.
 */
export function buildMenu(args: BuildMenuArgs): RenderedMenu {
  const { focus, targets, days, weekStart, today } = args;

  const focusTitle = joinNatural(focus.focus_ingredients.map(titleCase), '&', false);
  const monthDay = `${MONTHS[weekStart.getMonth()]} ${weekStart.getDate()}`;
  const title = `Week of ${monthDay} — ${focusTitle}`;

  const summary =
    `A week of meals built around ${joinNatural(focus.focus_ingredients, 'and')}, ` +
    `balanced against daily targets of ${targets.kcal} kcal, ` +
    `${targets.protein_g} g protein, and ${targets.fiber_g} g fiber.`;

  // Field order here is the order it renders in the file — keep it readable.
  const frontmatter = {
    title,
    type: 'menu',
    published: false,
    date: ymd(today),
    week_start: ymd(weekStart),
    focus_ingredients: focus.focus_ingredients,
    tags: [] as string[],
    summary,
    targets,
    days,
  };

  const yaml = stringifyYaml(frontmatter, { lineWidth: 0 }).trimEnd();
  const content = `---\n${yaml}\n---\n${buildBody(focus)}`;
  const filename = `${isoWeekLabel(weekStart)}-${slugify(focus.focus_ingredients, args.slug)}.md`;
  return { filename, content };
}

function buildBody(focus: FocusSession): string {
  const focusList = joinNatural(focus.focus_ingredients, 'and');
  return [
    '',
    `A week built around ${focusList}. Each day plans three meals and two snack`,
    'windows against the daily targets above. Per-serving nutrition comes from',
    'USDA FoodData Central; discovered dishes link to their source, and any',
    '**TODO** slots still need a recipe before this week is ready to cook.',
    '',
    '_Draft — review the meals, fill any TODO slots, then set `published: true`._',
    '',
  ].join('\n');
}

/** Write a rendered menu into content/menus/, refusing to overwrite an
 * existing file (re-run with a different `--slug`, or delete the old draft).
 * Returns the path written. `outDir` is overridable for testing. */
export async function writeMenu(rendered: RenderedMenu, outDir?: string): Promise<string> {
  const dir = outDir ?? join(REPO_ROOT, 'content', 'menus');
  const path = join(dir, rendered.filename);
  try {
    await readFile(path, 'utf8');
    throw new Error(
      `Refusing to overwrite existing menu: ${path}\n` +
        `  Delete it or re-run with a different --slug.`,
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await writeFile(path, rendered.content, 'utf8');
  return path;
}

import type { DiscoveryQuery, RecipeCandidate } from '@healthy-cooking/shared';

// Per CLAUDE.md "Protein preferences": chicken/seafood focus; exclude beef
// and pork. Any candidate whose ingredient list trips one of these words
// is dropped regardless of --proteins. Synonyms cover the common cured /
// processed forms so a Bolognese flagged as "Italian sausage" still drops.
const EXCLUDED_PROTEINS = [
  'beef',
  'steak',
  'brisket',
  'veal',
  'pork',
  'bacon',
  'ham',
  'sausage',
  'pancetta',
  'prosciutto',
  'chorizo',
  'lard',
];

// Proteins we'll surface as "protein detected" for the +5 score boost.
// Eggs intentionally omitted — they're more often a binder than a meal's
// protein, and treating them as such would over-credit pancake-like recipes.
const ALLOWED_PROTEINS = [
  // Poultry
  'chicken',
  'turkey',
  'duck',
  // Fish
  'fish',
  'salmon',
  'tuna',
  'cod',
  'tilapia',
  'trout',
  'mackerel',
  'sardine',
  'anchovy',
  'halibut',
  // Shellfish
  'shrimp',
  'prawn',
  'crab',
  'lobster',
  'scallop',
  'mussel',
  'clam',
  'oyster',
  'squid',
  'calamari',
  // Plant-based
  'tofu',
  'tempeh',
  'seitan',
  'edamame',
  // Legumes
  'lentil',
  'chickpea',
  'bean',
];

const MAIN_CATEGORY_RE = /\b(main|dinner|entr[eé]e|supper|lunch)\b/i;
const SIDE_CATEGORY_RE = /\b(side|salad|appetizer|starter|sauce|dressing|dip|snack)\b/i;

export type DishTypeMatch = 'matches' | 'mismatch' | 'unknown';

export interface RankedCandidate {
  candidate: RecipeCandidate;
  score: number;
  /** Fraction in [0,1] of the query's ingredients found in the recipe. */
  coverage: number;
  matchedIngredients: string[];
  proteinsDetected: string[];
  dishTypeMatch: DishTypeMatch;
}

export interface DroppedCandidate {
  candidate: RecipeCandidate;
  reasons: string[];
}

export interface RankingResult {
  kept: RankedCandidate[];
  dropped: DroppedCandidate[];
}

/** Whole-word match with optional -s / -es pluralization suffix.
 * Word boundary on both sides means "ham" doesn't false-positive in
 * "hamster" or "graham"; the suffix allows "lentil" to match "lentils". */
function wordMatch(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}(?:s|es)?\\b`, 'i').test(haystack);
}

/** Return which of `words` appear in `ingredients` as whole-word matches.
 * Exported for testing. */
export function detectWords(ingredients: string[], words: readonly string[]): string[] {
  const haystack = ingredients.join(' ').toLowerCase();
  const out: string[] = [];
  for (const w of words) {
    if (wordMatch(haystack, w.toLowerCase())) out.push(w);
  }
  return out;
}

/** Coverage = matched / total of the query's ingredient list. */
export function ingredientCoverage(
  candidate: RecipeCandidate,
  queryIngredients: string[],
): { coverage: number; matched: string[] } {
  if (queryIngredients.length === 0) return { coverage: 0, matched: [] };
  const matched = detectWords(candidate.ingredients, queryIngredients);
  return { coverage: matched.length / queryIngredients.length, matched };
}

export function classifyDishType(
  category: string | null,
  want: 'main' | 'side',
): DishTypeMatch {
  if (!category) return 'unknown';
  const isMain = MAIN_CATEGORY_RE.test(category);
  const isSide = SIDE_CATEGORY_RE.test(category);
  if (!isMain && !isSide) return 'unknown';
  if (want === 'main') return isMain ? 'matches' : 'mismatch';
  return isSide ? 'matches' : 'mismatch';
}

export interface RankOptions {
  /** Drop candidates scoring below this floor. Only applied when the query
   * carries ingredients — with no ingredients there's no coverage signal, so
   * every score is bonus-only (≤15) and a floor would drop everything. Unset
   * (or 0) means no floor. */
  minScore?: number;
}

export function rankCandidates(
  candidates: RecipeCandidate[],
  query: DiscoveryQuery,
  opts: RankOptions = {},
): RankingResult {
  const kept: RankedCandidate[] = [];
  const dropped: DroppedCandidate[] = [];

  const requestedProteins = (query.proteins ?? []).map((p) => p.toLowerCase());
  // The floor is a coverage-relevance threshold; only meaningful when the
  // query has ingredients to measure coverage against.
  const floor =
    opts.minScore && query.ingredients.length > 0 ? opts.minScore : 0;

  for (const c of candidates) {
    const reasons: string[] = [];

    const excludedFound = detectWords(c.ingredients, EXCLUDED_PROTEINS);
    if (excludedFound.length > 0) {
      reasons.push(`excluded protein: ${excludedFound.join(', ')}`);
    }

    const proteinsDetected = detectWords(c.ingredients, ALLOWED_PROTEINS);

    if (requestedProteins.length > 0) {
      const overlap = proteinsDetected.filter((p) => requestedProteins.includes(p));
      if (overlap.length === 0) {
        reasons.push(
          `no requested protein (wanted ${requestedProteins.join('/')}; ` +
            `detected ${proteinsDetected.join(', ') || 'none'})`,
        );
      }
    }

    const dishTypeMatch = query.dishType
      ? classifyDishType(c.category, query.dishType)
      : 'unknown';

    if (query.dishType && dishTypeMatch === 'mismatch') {
      reasons.push(
        `dish-type mismatch (wanted ${query.dishType}; category "${c.category}")`,
      );
    }

    if (reasons.length > 0) {
      dropped.push({ candidate: c, reasons });
      continue;
    }

    const { coverage, matched } = ingredientCoverage(c, query.ingredients);
    let score = coverage * 100;
    if (dishTypeMatch === 'matches') score += 10;
    if (proteinsDetected.length > 0) score += 5;

    if (floor > 0 && score < floor) {
      dropped.push({
        candidate: c,
        reasons: [`score ${Math.round(score)} below floor ${floor}`],
      });
      continue;
    }

    kept.push({
      candidate: c,
      score,
      coverage,
      matchedIngredients: matched,
      proteinsDetected,
      dishTypeMatch,
    });
  }

  kept.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Tie-break: alphabetical title for stable ordering.
    return a.candidate.title.localeCompare(b.candidate.title);
  });

  return { kept, dropped };
}

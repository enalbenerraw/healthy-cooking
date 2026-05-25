import type { RecipeCandidate } from '@healthy-cooking/shared';
import { parseHTML } from 'linkedom';

// schema.org/Recipe extractor. Reads every <script type="application/ld+json">,
// walks each parsed block for Recipe nodes (handling arrays, @graph wrappers,
// and @type-as-array), and projects them to RecipeCandidate. Editorial prose
// is intentionally not extracted — only facts (ingredients, title, source,
// attribution).

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

function isObject(v: JsonValue | undefined): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asTypeList(t: JsonValue | undefined): string[] {
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  return [];
}

function isRecipeNode(node: JsonValue | undefined): node is JsonObject {
  if (!isObject(node)) return false;
  return asTypeList(node['@type']).some((t) => t === 'Recipe' || t.endsWith('/Recipe'));
}

/** Walk a JSON-LD value yielding every Recipe object found, depth-first.
 * Handles bare objects, arrays, @graph containers, and nested mainEntity
 * patterns (Article → mainEntity → Recipe). */
function* walkRecipes(value: JsonValue): Generator<JsonObject> {
  if (Array.isArray(value)) {
    for (const item of value) yield* walkRecipes(item);
    return;
  }
  if (!isObject(value)) return;
  if (isRecipeNode(value)) yield value;
  for (const key of Object.keys(value)) {
    // Recurse into known container keys plus anything that's an object/array.
    // Skip @type/@context (terminal metadata) to avoid pointless recursion.
    if (key === '@type' || key === '@context') continue;
    yield* walkRecipes(value[key]);
  }
}

function firstString(v: JsonValue | undefined): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (Array.isArray(v)) {
    for (const item of v) {
      const r = firstString(item);
      if (r) return r;
    }
  }
  if (isObject(v)) {
    const named = firstString(v.name);
    if (named) return named;
    const url = firstString(v.url);
    if (url) return url;
  }
  return null;
}

function stringList(v: JsonValue | undefined): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) {
    return v
      .map((item) => (typeof item === 'string' ? item : firstString(item)))
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim());
  }
  return [];
}

function joinedString(v: JsonValue | undefined): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (Array.isArray(v)) {
    const parts = stringList(v);
    return parts.length > 0 ? parts.join(', ') : null;
  }
  if (isObject(v)) return firstString(v);
  return null;
}

function project(node: JsonObject, sourceUrl: string): RecipeCandidate {
  const sourceHost = new URL(sourceUrl).hostname.replace(/^www\./, '');
  const url = firstString(node.url) ?? firstString(node.mainEntityOfPage) ?? sourceUrl;
  // recipeIngredient is the modern field; `ingredients` is the legacy alias.
  const ingredients =
    stringList(node.recipeIngredient).length > 0
      ? stringList(node.recipeIngredient)
      : stringList(node.ingredients);

  return {
    url,
    sourceHost,
    title: firstString(node.name) ?? '(untitled)',
    author: firstString(node.author),
    ingredients,
    category: joinedString(node.recipeCategory),
    cuisine: joinedString(node.recipeCuisine),
    recipeYield: joinedString(node.recipeYield),
    description: firstString(node.description),
    image: firstString(node.image),
    datePublished: firstString(node.datePublished),
    license: firstString(node.license),
  };
}

/** Extract every schema.org/Recipe from a page's JSON-LD blocks.
 * `sourceUrl` is the page URL — used as the candidate's URL when the
 * Recipe node doesn't carry its own. */
export function extractRecipes(html: string, sourceUrl: string): RecipeCandidate[] {
  const { document } = parseHTML(html);
  const blocks = document.querySelectorAll('script[type="application/ld+json"]');
  const recipes: RecipeCandidate[] = [];
  for (const block of blocks) {
    const raw = block.textContent;
    if (!raw) continue;
    let parsed: JsonValue;
    try {
      parsed = JSON.parse(raw) as JsonValue;
    } catch {
      // One malformed block shouldn't sink the page. Skip it.
      continue;
    }
    for (const node of walkRecipes(parsed)) {
      recipes.push(project(node, sourceUrl));
    }
  }
  return recipes;
}

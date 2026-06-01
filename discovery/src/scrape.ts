import type { RecipeCandidate } from '@healthy-cooking/shared';
import { parseHTML } from 'linkedom';

// schema.org/Recipe *microdata* extractor — the structured-data sibling of
// extract.ts (which reads JSON-LD). This is the fallback for "Article-only
// JSON-LD" sites (e.g. loveandlemons, brianlagerstrom) that mark recipes up
// with itemscope/itemprop attributes instead of a Recipe JSON-LD block.
//
// Facts only: ingredients, title, and attribution — never editorial prose
// or instructions. A recipe with no ingredient list is skipped, mirroring
// the JSON-LD path's facts-or-nothing posture.

const RECIPE_ITEMTYPE = /schema\.org\/Recipe\/?$/i;

/** Structural view of the linkedom elements we touch. Avoids depending on
 * linkedom's exported DOM types while keeping tsc strict-happy. */
interface MdEl {
  tagName: string;
  parentElement: MdEl | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  textContent: string | null;
  querySelectorAll(selector: string): Iterable<MdEl>;
}

function text(el: MdEl): string | null {
  const t = el.textContent?.trim();
  return t ? t : null;
}

/** Tokenized itemprop names for `el` (the attribute is space-separated). */
function props(el: MdEl): string[] {
  return (el.getAttribute('itemprop') ?? '').split(/\s+/).filter(Boolean);
}

/** Extract a microdata property's value following the schema.org rules:
 * meta→content, a/link/area→href, img/source→src, time→datetime, data→value;
 * everything else falls back to trimmed text content. */
function propValue(el: MdEl): string | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'meta') return el.getAttribute('content')?.trim() || null;
  if (tag === 'a' || tag === 'link' || tag === 'area') {
    return el.getAttribute('href')?.trim() || text(el);
  }
  if (tag === 'img' || tag === 'source') return el.getAttribute('src')?.trim() || null;
  if (tag === 'time') return el.getAttribute('datetime')?.trim() || text(el);
  if (tag === 'data') return el.getAttribute('value')?.trim() || text(el);
  return text(el);
}

/** Nearest ancestor (exclusive of `start`) that opens an itemscope, stopping
 * at `root`. Returns null if none before root. Used to decide which scope
 * owns a property element — a property belongs to its nearest itemscope
 * ancestor, so this distinguishes the Recipe's own props from those inside a
 * nested item (e.g. an author Person). */
function nearestScope(start: MdEl | null, root: MdEl): MdEl | null {
  let cur = start;
  while (cur && cur !== root.parentElement) {
    if (cur.hasAttribute('itemscope')) return cur;
    if (cur === root) return root;
    cur = cur.parentElement;
  }
  return null;
}

/** Property elements directly owned by `recipeEl` (not by a nested item),
 * matching one of `names`, in document order. */
function ownedProps(propEls: MdEl[], recipeEl: MdEl, ...names: string[]): MdEl[] {
  const want = new Set(names);
  return propEls.filter(
    (el) =>
      props(el).some((p) => want.has(p)) && nearestScope(el.parentElement, recipeEl) === recipeEl,
  );
}

function firstOwnedValue(propEls: MdEl[], recipeEl: MdEl, ...names: string[]): string | null {
  for (const el of ownedProps(propEls, recipeEl, ...names)) {
    const v = propValue(el);
    if (v) return v;
  }
  return null;
}

/** Resolve an author property element to a string: prefer a nested `name`
 * item, else the element's own text/value. */
function authorString(propEls: MdEl[], recipeEl: MdEl): string | null {
  const authorEl = ownedProps(propEls, recipeEl, 'author')[0];
  if (!authorEl) return null;
  // A nested Person uses itemprop=name for the actual name.
  for (const child of Array.from(authorEl.querySelectorAll('[itemprop]'))) {
    if (props(child).includes('name')) {
      const v = propValue(child);
      if (v) return v;
    }
  }
  return propValue(authorEl);
}

function project(recipeEl: MdEl, sourceUrl: string): RecipeCandidate | null {
  const propEls = Array.from(recipeEl.querySelectorAll('[itemprop]'));

  // recipeIngredient is the modern itemprop; `ingredients` is the legacy alias.
  const ingredients = ownedProps(propEls, recipeEl, 'recipeIngredient', 'ingredients')
    .map((el) => propValue(el))
    .filter((s): s is string => typeof s === 'string' && s.length > 0);

  // Facts-or-nothing: a Recipe scope with no ingredient list isn't useful.
  if (ingredients.length === 0) return null;

  return {
    url: firstOwnedValue(propEls, recipeEl, 'url', 'mainEntityOfPage') ?? sourceUrl,
    sourceHost: new URL(sourceUrl).hostname.replace(/^www\./, ''),
    title: firstOwnedValue(propEls, recipeEl, 'name') ?? '(untitled)',
    author: authorString(propEls, recipeEl),
    ingredients,
    category: firstOwnedValue(propEls, recipeEl, 'recipeCategory'),
    cuisine: firstOwnedValue(propEls, recipeEl, 'recipeCuisine'),
    recipeYield: firstOwnedValue(propEls, recipeEl, 'recipeYield'),
    description: firstOwnedValue(propEls, recipeEl, 'description'),
    image: firstOwnedValue(propEls, recipeEl, 'image'),
    datePublished: firstOwnedValue(propEls, recipeEl, 'datePublished'),
    license: firstOwnedValue(propEls, recipeEl, 'license'),
  };
}

/** Extract every schema.org/Recipe expressed as HTML microdata.
 * `sourceUrl` is the page URL — used as the candidate's URL when the Recipe
 * item doesn't carry its own, and for the sourceHost. */
export function scrapeRecipes(html: string, sourceUrl: string): RecipeCandidate[] {
  const { document } = parseHTML(html);
  const scopes = Array.from(
    document.querySelectorAll('[itemscope][itemtype]'),
  ) as unknown as MdEl[];
  const recipes: RecipeCandidate[] = [];
  for (const el of scopes) {
    const itemtype = el.getAttribute('itemtype') ?? '';
    if (!RECIPE_ITEMTYPE.test(itemtype)) continue;
    const candidate = project(el, sourceUrl);
    if (candidate) recipes.push(candidate);
  }
  return recipes;
}

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { requireEnv } from 'tracker/config';
import { recordMeal } from 'tracker/record';
import { transcribe } from 'tracker/transcribe';
import type { FocusSession } from './types.js';

// Descriptions are load-bearing — they're sent to Claude as the JSON schema and
// are the model's main signal for what to pull out of a free-form session.
const FocusSchema = z.object({
  focus_ingredients: z
    .array(z.string())
    .describe(
      'The key ingredients the speaker wants the week built around, lowercase ' +
        'singular common form (e.g. "salmon", "lentil", "kale", "tofu"). At least one.',
    ),
  proteins: z
    .array(z.string())
    .describe(
      'Which of the focus ingredients are protein sources (chicken, turkey, ' +
        'fish/seafood, tofu, tempeh, lentils, beans, chickpeas). Empty if none. ' +
        'Used to bias recipe discovery — never include beef or pork.',
    ),
  dish_type: z
    .enum(['main', 'side'])
    .nullable()
    .describe('Dish-type bias if the speaker implied one (e.g. "weeknight dinners" → main). Null if unclear.'),
  notes: z
    .string()
    .nullable()
    .describe('Any other constraints in the speaker\'s words ("mostly weeknight dinners", "no dairy"). Null if none.'),
});

const SYSTEM = `You distill a cook's spoken or typed weekly-menu focus session into structure.

The speaker names the key ingredients they want to cook around for the coming week, and may add constraints (dish types, dietary notes, how many dinners, etc.).

Rules:
- Pull out every key ingredient they named as a focus, in lowercase singular common form.
- Mark which focus ingredients are proteins. This cook eats chicken, seafood, and plant proteins (tofu, tempeh, legumes); never suggest beef or pork, so never list them as proteins.
- Capture other constraints verbatim-in-spirit in notes; use null if there are none.
- Do not invent ingredients or constraints the speaker didn't say.`;

let client: Anthropic | undefined;

function getClient(): Anthropic {
  // Pass apiKey explicitly so requireEnv()'s Keychain fallback is honored —
  // `new Anthropic()` with no arg auto-reads process.env and misses it.
  if (!client) client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  return client;
}

/** Parse a focus transcript into a structured session via Claude Haiku. */
export async function parseFocus(transcript: string): Promise<FocusSession> {
  const response = await getClient().messages.parse({
    model: 'claude-haiku-4-5',
    max_tokens: 1024,
    system: SYSTEM,
    messages: [{ role: 'user', content: `Parse this weekly-menu focus session:\n\n"${transcript}"` }],
    output_config: { format: zodOutputFormat(FocusSchema) },
  });

  if (!response.parsed_output) {
    throw new Error(
      `Could not parse focus session (stop_reason=${response.stop_reason}). Transcript: "${transcript}"`,
    );
  }
  const parsed = response.parsed_output as FocusSession;
  if (parsed.focus_ingredients.length === 0) {
    throw new Error(
      `No focus ingredients found in: "${transcript}"\n` +
        `  Name at least one ingredient to build the week around.`,
    );
  }
  return parsed;
}

/** Gather the week's focus — from `--text`, or by recording + transcribing
 * voice (reusing the tracker's whisper.cpp stack) — then parse it. */
export async function gatherFocus(opts: { text?: string }): Promise<FocusSession> {
  let transcript: string;
  if (opts.text && opts.text.trim()) {
    transcript = opts.text.trim();
  } else {
    const wavPath = await recordMeal();
    console.log('🎯 Transcribing...');
    transcript = await transcribe(wavPath);
    console.log(`   "${transcript}"`);
  }
  return parseFocus(transcript);
}

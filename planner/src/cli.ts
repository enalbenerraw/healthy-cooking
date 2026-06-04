import { profile } from './targets.config.js';
import { ACTIVITY_FACTORS, computeTargets } from './targets.js';

/** Print the daily targets derived from the profile, showing the work so the
 * numbers are auditable (per the repo's "never invent nutrition" posture). */
function printTargets(): void {
  const b = computeTargets(profile);
  const t = b.targets;
  const factor = ACTIVITY_FACTORS[profile.activity];

  const lines = [
    `Profile: ${profile.sex}, age ${profile.age}, ${profile.heightIn} in, ${profile.weightLb} lb`,
    `         activity: ${profile.activity} (×${factor}) · goal: ${profile.goal}`,
    ``,
    `  BMR (Mifflin–St Jeor):   ${b.bmr} kcal/day`,
    `  Maintenance (TDEE):      ${b.tdee} kcal/day`,
    `  Deficit${b.explicitTarget ? ' (implied)' : '        '}:        −${b.deficitKcal} kcal/day  (≈${b.weeklyLossLb} lb/week)`,
    ``,
    `Daily targets${b.explicitTarget ? ' (kcal set explicitly)' : ''}:`,
    `  ${t.kcal} kcal`,
    `  ${t.protein_g} g protein   (floor; spread across 3 meals + 2 snacks)`,
    `  ${t.carbs_g} g carbs`,
    `  ${t.fat_g} g fat`,
    `  ${t.fiber_g} g fiber`,
    ``,
    `These are the values to copy into a menu's \`targets:\` block until the`,
    `full \`pnpm menu\` planner is wired (see docs/menus.md).`,
  ];
  console.log(lines.join('\n'));
}

const command = process.argv[2] ?? 'targets';

switch (command) {
  case 'targets':
    printTargets();
    break;
  default:
    console.error(`Unknown command: ${command}\nUsage: pnpm menu:targets`);
    process.exit(1);
}

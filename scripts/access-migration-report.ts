// Shows who gets free access and who gets 7 days when the paid model starts (see src/server/services/access-launch.ts).
// Usage: npx tsx scripts/access-migration-report.ts [--launch 2031-01-15] [--apply]
// Without --apply nothing is written. It uses DATABASE_URL from the environment: check which database that is before --apply.
import { planLaunch } from "../src/server/services/access-launch";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const launch = arg("launch") ? new Date(`${arg("launch")}T00:00:00Z`) : new Date();
  if (Number.isNaN(launch.getTime())) throw new Error("--launch must be a date like 2031-01-15");
  const host = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? "").host;
    } catch {
      return "unknown";
    }
  })();
  console.log(`Database: ${host}\nLaunch day: ${launch.toISOString().slice(0, 10)}\nMode: ${apply ? "APPLY" : "dry run (nothing is written)"}\n`);
  const { rows } = await planLaunch(launch, apply);
  const label: Record<string, string> = { free_owner_invite: "FREE for good (owner's link)", free_admin: "FREE (marked by hand before)", trial: "7 DAYS from launch", exempt: "not in the model", already: "already has access" };
  for (const k of Object.keys(label)) {
    const list = rows.filter((r) => r.kind === k);
    console.log(`== ${label[k]}: ${list.length}`);
    if (k !== "already") for (const r of list) console.log(`   ${r.email}  (${r.reason})`);
  }
  console.log(`\nTotal: ${rows.length}. ${apply ? "Written." : "Nothing written; add --apply to write."}`);
  console.log(apply ? "The notice (bell and e-mail) to the people who got 7 days was queued; the e-mails go out with the next delivery run." : "With --apply the people who get 7 days are also sent a notice (bell and e-mail).");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => process.exit());

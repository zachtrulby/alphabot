/**
 * Operator-only live-beta gate.
 *   node apps/worker/dist/cli/live-beta.js enable you@example.com
 *   node apps/worker/dist/cli/live-beta.js disable you@example.com
 *   node apps/worker/dist/cli/live-beta.js list
 * In Docker: docker compose -f infra/docker-compose.yml exec worker node apps/worker/dist/cli/live-beta.js list
 */
import { PrismaClient } from "@alphabot/db";

const prisma = new PrismaClient();

async function main() {
  const [cmd, email] = process.argv.slice(2);
  if (cmd === "list") {
    const rows = await prisma.workspace.findMany({ where: { liveTradingEnabled: true }, include: { user: true } });
    for (const w of rows) console.log(`${w.user.email}\tworkspace=${w.id}\tmode=${w.botMode}`);
    if (rows.length === 0) console.log("No workspaces have live trading enabled.");
    return;
  }
  if ((cmd !== "enable" && cmd !== "disable") || !email) {
    console.error("usage: live-beta.js enable|disable <email> | list");
    process.exitCode = 2;
    return;
  }
  const user = await prisma.user.findUnique({ where: { email }, include: { workspace: true } });
  if (!user?.workspace) {
    console.error(`No user/workspace for ${email}`);
    process.exitCode = 1;
    return;
  }
  const enabled = cmd === "enable";
  await prisma.workspace.update({
    where: { id: user.workspace.id },
    data: enabled ? { liveTradingEnabled: true } : { liveTradingEnabled: false, botMode: "paper" },
  });
  await prisma.auditEvent.create({
    data: { userId: user.id, action: enabled ? "live_beta_enabled" : "live_beta_disabled", metaJson: { by: "operator-cli" } },
  });
  console.log(`${enabled ? "Enabled" : "Disabled"} live trading for ${email}${enabled ? "" : " (mode reset to paper)"}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

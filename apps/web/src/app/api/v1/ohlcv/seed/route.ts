import { auth } from "@/auth";
import { getWorkspaceForUser } from "@/lib/workspace";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 soft-deprecated — prefer Campus / Floor / broker connections APIs. */

/**
 * Retired: this endpoint used to write synthetic bars into OhlcvBar (and overwrote existing rows).
 * Charts and backtests now use real market history, so it refuses and writes nothing.
 */
export async function POST() {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  await getWorkspaceForUser(session.user.id);
  return v1DeprecatedJson(
    {
      error: "Synthetic OHLCV seeding is disabled. Charts and backtests use real market-data history.",
      code: "SYNTHETIC_SEED_DISABLED",
    },
    { status: 410 },
  );
}

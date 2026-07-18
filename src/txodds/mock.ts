import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Loads the hand-written mock fixture. The fixture is NOT a real TxODDS
 * payload — it exists only so the adapter pipeline can be exercised
 * end-to-end before official docs/credentials arrive.
 */
export function loadMockMatchUpdate(): { raw: unknown; rawJson: string } {
  const here = dirname(fileURLToPath(import.meta.url));
  const fixturePath = join(here, "..", "..", "fixtures", "mock-match-update.json");
  const rawJson = readFileSync(fixturePath, "utf8");
  return { raw: JSON.parse(rawJson), rawJson };
}

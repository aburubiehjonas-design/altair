import { mergeConfig } from "vitest/config";
import base from "./vitest.config.mts";

/** Essais d'intégration avec un restaurant fantôme à côté : `scripts/essais-restaurant-fantome.sh`. */
export default mergeConfig(base, { test: { setupFiles: ["tests/aides/restaurant-fantome.ts"] } });

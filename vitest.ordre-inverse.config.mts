import { mergeConfig } from "vitest/config";
import base from "./vitest.config.mts";

/** Toute la suite d'intégration, lectures sans ORDER BY rendues à l'envers : `scripts/essais-ordre-inverse.sh`. */
export default mergeConfig(base, {
  test: { setupFiles: ["tests/aides/ordre-inverse.ts"], env: { ALTAIR_ORDRE_INVERSE: "1" } },
});

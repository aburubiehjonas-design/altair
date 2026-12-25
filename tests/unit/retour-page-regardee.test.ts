import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Audit 360°, chantier 11, tour 47 (C11-088) : l'en-tête et le menu ne sont pas redessinés par un lien. La page de retour
 * reçue du serveur est donc la première ouverte ; elle se relit dans l'adresse au moment du choix.
 */
describe("changer de restaurant garde la page regardée", () => {
  for (const f of ["restaurant-switcher", "org-switcher-select"])
    it(f, () => {
      const src = readFileSync(`src/components/shell/${f}.tsx`, "utf8");
      expect(src).toContain('<input ref={retour} type="hidden" name="back" defaultValue={back} />');
      const lu = src.indexOf("retour.current.value = window.location.pathname");
      expect(lu).toBeGreaterThan(-1);
      expect(src.indexOf("form.current?.requestSubmit()")).toBeGreaterThan(lu);
    });
});

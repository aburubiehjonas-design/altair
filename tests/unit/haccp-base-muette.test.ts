import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFUS_DROIT } from "@/lib/web/refus-acces";
import { serveurEnPanne } from "@/lib/web/coupure-reseau";

const erreur = (digest?: string) => Object.assign(new Error("x"), digest === undefined ? {} : { digest });
const lire = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

describe("base de données muette pendant une saisie HACCP (tour 218)", () => {
  it("reconnaît une vraie panne, jamais une redirection ni un refus d'accès", () => {
    expect(serveurEnPanne(erreur("1965397442"))).toBe(true);
    expect(serveurEnPanne(erreur("1965397442@E394"))).toBe(true);
    expect(serveurEnPanne(erreur("NEXT_REDIRECT;push;/login;307;"))).toBe(false);
    expect(serveurEnPanne(erreur("NEXT_HTTP_ERROR_FALLBACK;404"))).toBe(false);
    expect(serveurEnPanne(erreur(REFUS_DROIT))).toBe(false);
    expect(serveurEnPanne(erreur())).toBe(false);
    expect(serveurEnPanne(null)).toBe(false);
  });

  it("huile, refroidissement et liste de contrôle gardent alors la saisie sur l'appareil", () => {
    for (const f of ["huiles/oil-form.tsx", "refroidissement/cooling-forms.tsx", "checklists/fill-form.tsx"])
      expect(lire(f), f).toMatch(/serveurEnPanne\(e\)\) return keep\(/);
  });
});

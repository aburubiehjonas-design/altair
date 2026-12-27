import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CALME_MS,
  MISE_A_JOUR_MS,
  doitMettreAJour,
  rouverteParRetour,
  ecranVivant,
  type EtatEcran,
} from "@/lib/haccp/ecran-a-jour";

const T = 10_000_000;
const etat = (e: Partial<EtatEcran> = {}): EtatEcran => ({
  path: "/haccp",
  visible: true,
  enLigne: true,
  occupe: false,
  dernierGeste: 0,
  derniereMiseAJour: T - MISE_A_JOUR_MS,
  ...e,
});

/** Appli HACCP, tour 14 : l'écran de cuisine laissé ouvert dit ce qui est à faire maintenant. */
describe("écran HACCP laissé ouvert", () => {
  it("se met à jour toutes les 5 minutes, pas avant", () => {
    expect(doitMettreAJour(etat(), T)).toBe(true);
    expect(doitMettreAJour(etat({ derniereMiseAJour: T - MISE_A_JOUR_MS + 1 }), T)).toBe(false);
  });
  it("jamais pendant une saisie, hors réseau, ou écran éteint", () => {
    for (const e of [{ occupe: true }, { enLigne: false }, { visible: false }])
      expect(doitMettreAJour(etat(e), T)).toBe(false);
  });
  it("attend une minute sans geste, sauf quand l'écran vient d'être rallumé", () => {
    const touche = { dernierGeste: T - CALME_MS + 1 };
    expect(doitMettreAJour(etat(touche), T)).toBe(false);
    expect(doitMettreAJour(etat({ ...touche, retour: true }), T)).toBe(true);
  });
  it("rouverte par « retour », la page se relit tout de suite ; un vieux retour ne compte plus (C08-231)", () => {
    const aLinstant = { derniereMiseAJour: T, dernierGeste: T };
    expect(doitMettreAJour(etat(aLinstant), T)).toBe(false);
    expect(doitMettreAJour(etat({ ...aLinstant, gardee: true }), T)).toBe(true);
    expect(doitMettreAJour(etat({ ...aLinstant, gardee: true, occupe: true }), T)).toBe(false);
    expect(doitMettreAJour(etat({ ...aLinstant, gardee: true, enLigne: false }), T)).toBe(false);
    expect(rouverteParRetour(T - 200, T)).toBe(true);
    expect(rouverteParRetour(T - 60_000, T)).toBe(false);
    expect(rouverteParRetour(-Infinity, T)).toBe(false);
  });
  it("les historiques et les réglages ne bougent pas", () => {
    // L'accueil aussi : resté affiché au bureau, il montrait encore à midi les tâches de 9 h.
    for (const p of ["/", "/haccp/releves"]) expect(ecranVivant(p), p).toBe(true);
    expect(readFileSync("src/app/(app)/packs-home.tsx", "utf8")).toContain("<EcranAJour />");
    for (const p of ["/recherche", "/haccp/historique", "/haccp/parametres", "/haccp/receptions/nouvelle"])
      expect(ecranVivant(p), p).toBe(false);
  });
  it("la mise à jour automatique est annoncée au serveur avant de partir", () => {
    const src = readFileSync("src/components/haccp/ecran-a-jour.tsx", "utf8");
    expect(src.indexOf("VEILLE_COOKIE}=1")).toBeGreaterThan(0);
    expect(src.indexOf("VEILLE_COOKIE}=1")).toBeLessThan(src.indexOf("router.refresh()"));
    expect(readFileSync("src/lib/auth/session.ts", "utf8")).toContain(
      "loadTabletSession(token, op, undefined, undefined, !veille)",
    );
  });
});

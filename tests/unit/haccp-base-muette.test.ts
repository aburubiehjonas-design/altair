import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFUS_DROIT } from "@/lib/web/refus-acces";
import { MESSAGE_MUET, gesteSansCoupure, messageBouton, sansCoupure, serveurEnPanne } from "@/lib/web/coupure-reseau";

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

  it("un bouton seul ne prétend pas avoir gardé une saisie", () => {
    expect(messageBouton(MESSAGE_MUET)).toMatch(/^ALTAIR n'a pas répondu : vérifiez si c'est déjà fait/);
    expect(messageBouton("Déjà noté.")).toBe("Déjà noté.");
  });

  it("huile, refroidissement et liste de contrôle gardent alors la saisie sur l'appareil", () => {
    for (const f of ["huiles/oil-form.tsx", "refroidissement/cooling-forms.tsx", "checklists/fill-form.tsx"])
      expect(lire(f), f).toMatch(/serveurEnPanne\(e\)\) return keep\(/);
  });

  it("un formulaire reste à l'écran avec un message (rafale de photos bloquée, tour 222), une redirection passe", async () => {
    type S = { status: string; message: string | null };
    const vide: S = { status: "idle", message: null };
    const rate = (d: string) => sansCoupure<S>(() => Promise.reject(erreur(d)))(vide, new FormData());
    expect(await rate("1965397442")).toEqual({ status: "error", message: MESSAGE_MUET });
    await expect(rate("NEXT_REDIRECT;push;/login;307;")).rejects.toThrow();
    await expect(rate(REFUS_DROIT)).rejects.toThrow();
    const geste = await gesteSansCoupure<{ ok: boolean; message?: string }>(Promise.reject(erreur("12")));
    expect(geste.ok).toBe(false);
    expect(geste.message).toBe(
      "ALTAIR n'a pas répondu : vérifiez si c'est déjà fait. Sinon, réessayez dans une minute.",
    );
  });
});

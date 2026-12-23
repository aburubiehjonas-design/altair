import { describe, expect, it } from "vitest";
import { z } from "zod";
import { attendue } from "@/lib/log";
import { DomainError, NotFoundError } from "@/lib/errors";
import { addDays } from "@/lib/team/planning";

/**
 * Tour 7 du chantier sécurité (v0.883) : après les envois fabriqués du robot, le journal gardait 189 lignes « error »
 * qui n'étaient pas des pannes (refus, saisies refusées, redirections attrapées). Elles passent en avertissement, sans
 * alerte Sentry ; une vraie panne reste une erreur.
 */
describe("Journal : erreurs attendues et vraies pannes", () => {
  it("refus métier, saisie refusée, identifiant mal formé, redirection de Next : attendus", () => {
    expect(attendue(new DomainError("Accès refusé."))).toBe(true);
    expect(attendue(new NotFoundError("Produit introuvable."))).toBe(true);
    expect(attendue(z.string().uuid().safeParse("x").error)).toBe(true);
    expect(attendue(new Error("Failed query", { cause: Object.assign(new Error("uuid"), { code: "22P02" }) }))).toBe(
      true,
    );
    expect(attendue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }))).toBe(
      true,
    );
  });
  it("refus venu d'une copie de la classe (autre morceau compilé) : reconnu par son code", () => {
    expect(attendue(Object.assign(new Error("Accès refusé à cet établissement."), { code: "refus" }))).toBe(true);
    expect(attendue(Object.assign(new Error("Produit introuvable."), { code: "introuvable" }))).toBe(true);
    expect(attendue(Object.assign(new Error("connect"), { code: "ECONNREFUSED" }))).toBe(false);
  });
  it("une vraie panne reste une erreur", () => {
    expect(attendue(new Error("connect ECONNREFUSED"))).toBe(false);
    expect(attendue(new TypeError("x is not a function"))).toBe(false);
    expect(attendue("texte")).toBe(false);
  });
  it("date abîmée : refus lisible au lieu de « Invalid time value »", () => {
    expect(addDays("2026-12-23", 1)).toBe("2026-12-24");
    expect(() => addDays("[object Object]", 1)).toThrow(DomainError);
  });
});

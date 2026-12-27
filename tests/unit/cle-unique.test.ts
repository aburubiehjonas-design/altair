import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isDuplicate } from "@/lib/errors";

// Audit 360°, chantier 03 (C03-336) : « existe déjà » ne se dit que sur le refus d'une clé unique, reconnu à son code.
describe("fiche déjà présente", () => {
  const pg = (code: string, constraint?: string) => Object.assign(new Error("refus"), { code, constraint });
  const wrapped = (cause: Error) => new Error("Failed query: insert …\nparams: duplicate key,23505", { cause });

  it("reconnaît le refus, même enveloppé, et la clé demandée", () => {
    expect(isDuplicate(pg("23505"))).toBe(true);
    expect(isDuplicate(wrapped(pg("23505", "a_uq")))).toBe(true);
    expect(isDuplicate(wrapped(pg("23505", "a_uq")), "a_uq")).toBe(true);
    expect(isDuplicate(wrapped(pg("23505", "b_uq")), "a_uq")).toBe(false);
  });

  it("une autre panne dont le texte ressemble à un doublon n'en est pas un", () => {
    expect(isDuplicate(wrapped(pg("23503")))).toBe(false);
    expect(isDuplicate(wrapped(new Error("connexion coupée")))).toBe(false);
    expect(isDuplicate(null)).toBe(false);
  });

  it("aucun service des achats ne cherche « duplicate key » dans le texte d'une erreur", () => {
    const lus = globSync("src/lib/services/purchasing/*.ts").filter((f) =>
      /duplicate key|_uq[^"]*\/\.test/.test(readFileSync(f, "utf8")),
    );
    expect(lus).toEqual([]);
  });
});

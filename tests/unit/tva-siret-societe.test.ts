import { describe, expect, it } from "vitest";
import { siretHorsSiren, vatError, vatHorsSiren } from "@/lib/structure/identifiers";

/** Audit 360°, chantier 07 : C07-108 (clé de TVA) et C07-109 (SIRET d'une autre société). */
describe("numéro de TVA", () => {
  it.each(["", null, undefined, "FR44732829320", "FR 27 552 032 534", "BE0123456789", "FRK7552032534"])(
    "accepte %s",
    (v) => expect(vatError(v)).toBeNull(),
  );
  it.each(["FR45732829320", "FR44732829321", "FRK7552032535"])("refuse la clé de %s", (v) =>
    expect(vatError(v)).toMatch(/clé de contrôle/),
  );
  it.each(["FR4473282932", "FR447328293200", "FR44ABC829320"])("refuse la forme de %s", (v) =>
    expect(vatError(v)).toMatch(/9 chiffres du SIREN/),
  );
  it("signale un autre SIREN, sauf numéro étranger ou SIREN absent", () => {
    expect(vatHorsSiren("FR44732829320", "552032534")).toBe(true);
    expect(vatHorsSiren("FR27552032534", "552032534")).toBe(false);
    expect(vatHorsSiren("BE0123456789", "552032534")).toBe(false);
    expect(vatHorsSiren("FR44732829320", null)).toBe(false);
  });
});

it("un SIRET commence par le SIREN de sa société", () => {
  expect(siretHorsSiren("55203253400646", "552032534")).toBe(false);
  expect(siretHorsSiren("73282932000074", "552032534")).toBe(true);
  expect(siretHorsSiren(null, "552032534")).toBe(false);
  expect(siretHorsSiren("73282932000074", null)).toBe(false);
});

import { describe, expect, it } from "vitest";
import { sansJumeaux, type ImportedRow } from "@/lib/imports/haccp-history";

const row = (item: string, time: string | null = null): ImportedRow => ({
  kind: "nettoyage",
  day: "2026-11-07",
  time,
  item,
  detail: "",
  value: "",
  conform: null,
  action: null,
  comment: null,
  by: null,
});
const other = (item: string, time = "") => ({ kind: "nettoyage", day: "2026-11-07", time, item });

describe("C01-182 : même registre importé en Excel puis en PDF", () => {
  it("l'autre format a tout : rien de nouveau, même si le texte diffère", () => {
    expect(sansJumeaux([row("Plans de tra-"), row("Sols")], [other("Plans de travail"), other("Sol")]).size).toBe(0);
  });
  it("l'autre format n'avait qu'une ligne ce jour-là : les autres sont gardées", () => {
    const rows = [row("Plans de travail"), row("Sols"), row("Hotte")];
    expect([...sansJumeaux(rows, [other("SOLS")])].map((r) => r.item)).toEqual(["Plans de travail", "Hotte"]);
  });
  it("deux frigos relevés à la même minute, un seul déjà connu", () => {
    const rows = [row("Frigo bar", "08:00"), row("Chambre froide", "08:00")];
    expect([...sansJumeaux(rows, [other("Frigo bar", "08:00")])].map((r) => r.item)).toEqual(["Chambre froide"]);
  });
});

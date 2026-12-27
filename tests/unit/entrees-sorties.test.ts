/** Entrées et sorties d'un salarié dans le mois : chaque venue d'un extra compte (C12-227), un stage n'est pas un emploi (C12-228). */
import { describe, expect, it } from "vitest";
import { lesJours } from "@/lib/format/pluriel";
import { movesBetween } from "@/lib/team/embauches";

let n = 0;
const contract = (kind: string, startDate: string, endDate: string | null, amendsId: string | null = null) => ({
  id: `c${++n}`,
  amendsId,
  kind,
  position: "Serveur",
  startDate,
  endDate,
});
const december = (own: ReturnType<typeof contract>[]) => movesBetween(own, "2026-12-01", "2026-12-31");

describe("entrées et sorties du mois", () => {
  it("extra venu trois fois : trois entrées et trois sorties, dans l'ordre", () => {
    const days = ["2026-12-20", "2026-12-05", "2026-12-12"];
    expect(december(days.map((d) => contract("extra", d, d)))).toEqual({
      entries: ["2026-12-05", "2026-12-12", "2026-12-20"],
      exits: ["2026-12-05", "2026-12-12", "2026-12-20"],
    });
  });
  it("deux contrats le même jour : une seule date", () => {
    const own = [contract("extra", "2026-12-05", "2026-12-05"), contract("extra", "2026-12-05", "2026-12-05")];
    expect(december(own)).toEqual({ entries: ["2026-12-05"], exits: ["2026-12-05"] });
  });
  it("CDD suivi d'un CDI dès le lendemain : ni sortie ni entrée ; avenant : rien", () => {
    const cdd = contract("cdd", "2026-06-01", "2026-12-10");
    const cdi = contract("cdi", "2026-12-11", null);
    expect(december([cdd, cdi, contract("cdi", "2026-12-20", null, cdi.id)])).toEqual({ entries: [], exits: [] });
  });
  it("stagiaire embauché en CDI le lendemain : une entrée à déclarer", () => {
    const own = [contract("stage", "2026-09-01", "2026-12-10"), contract("cdi", "2026-12-11", null)];
    expect(december(own)).toEqual({ entries: ["2026-12-11"], exits: [] });
  });
  it("jours écrits", () => {
    expect(lesJours(["05/12"])).toBe("le 05/12");
    expect(lesJours(["05/12", "12/12", "20/12"])).toBe("les 05/12, 12/12 et 20/12");
  });
});

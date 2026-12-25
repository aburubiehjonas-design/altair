import { describe, expect, it } from "vitest";
import { CATEGORIES, TOPIC_GROUPS } from "@/lib/notify/catalog";

/** Audit 360°, chantier 18, tour 3 : un sujet sans groupe disparaîtrait de « Mes notifications ». */
describe("sujets de notification rangés par domaine", () => {
  const ranges = TOPIC_GROUPS.flatMap((g) => g.codes);
  it("chaque sujet montré est dans un groupe, une seule fois", () => {
    const montres = CATEGORIES.filter((c) => !c.retired).map((c) => c.code);
    expect(montres.filter((c) => !ranges.includes(c))).toEqual([]);
    expect(new Set(ranges).size).toBe(ranges.length);
  });
  it("aucun groupe ne nomme un sujet qui n'existe pas", () => {
    expect(ranges.filter((c) => !CATEGORIES.some((x) => x.code === c))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { mergeSituations, situationKey, type Situation } from "@/lib/automations/rules";

const s = (title: string, href: string, extra: Partial<Situation> = {}): Situation => ({
  kind: "masse_salariale",
  severity: "warning",
  title,
  detail: `détail ${title}`,
  href,
  ...extra,
});

describe("situations des automatisations", () => {
  it("la même situation garde sa clé quand sa période avance d'un jour (C19-191)", () => {
    const jour = (to: string) => situationKey(s("Bistrot", `/finance/resultat?e=1&from=2026-12-01&to=${to}`));
    expect(jour("2026-12-14")).toBe(jour("2026-12-15"));
    expect(jour("2026-12-14")).toBe("masse_salariale|/finance/resultat?e=1");
    expect(situationKey(s("x", "/a?from=2026-12-01&to=2026-12-02"))).toBe("masse_salariale|/a");
  });

  it("deux restaurants, deux produits ou une clé d'occurrence restent distincts", () => {
    expect(situationKey(s("a", "/r?e=1&to=2026-12-14"))).not.toBe(situationKey(s("b", "/r?e=2&to=2026-12-14")));
    expect(situationKey(s("a", "/hausses#hausse-1"))).not.toBe(situationKey(s("b", "/hausses#hausse-2")));
    expect(situationKey(s("a", "/r?e=1", { occurrenceKey: "fc|1|2026-12" }))).toBe("fc|1|2026-12");
  });

  it("plusieurs situations d'une même page : une seule, la plus grave en titre, les autres nommées (C19-192)", () => {
    const seule = s("Seule", "/p?e=2");
    const [reunie, autre, ...reste] = mergeSituations([
      s("Riz", "/p?e=1"),
      s("Four en panne", "/p?e=1", { severity: "danger" }),
      s("Lait", "/p?e=1"),
      s("Sel", "/p?e=1"),
      s("Thé", "/p?e=1"),
      seule,
    ]);
    expect(reunie).toMatchObject({
      title: "Four en panne",
      severity: "danger",
      detail: "Aussi : Riz ; Lait ; Sel ; et 1 de plus · détail Four en panne",
    });
    expect(autre).toBe(seule);
    expect(reste).toEqual([]);
  });
});

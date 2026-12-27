import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { VersionsDesParametres } from "@/components/finance/payroll-versions";
import { CaseFranco, CaseRythme } from "@/app/(app)/fournisseurs/planning-conditions";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/fournisseurs/actions", () => ({}));
vi.mock("@/components/ui/phone-cards.css", () => ({}));
vi.mock("@/components/ui/action-form", () => ({ ActionForm: () => null }));
vi.mock("@/app/(app)/finance/masse-salariale/actions", () => ({}));

describe("versions des paramètres de paie (C12-163)", () => {
  type V = Parameters<typeof VersionsDesParametres>[0]["versions"][number];
  const version = (effectiveFrom: string, plus: Partial<V> = {}) =>
    ({
      id: effectiveFrom,
      effectiveFrom,
      employerChargePct: null,
      laborAlertPct: null,
      minProductivityHt: null,
      mealValue: null,
      clearedObjectives: [],
      sourceNote: null,
      author: "Ana",
      ...plus,
    }) as V;
  const cases = (versions: V[], champ: string) =>
    [
      ...renderToStaticMarkup(
        <VersionsDesParametres est={{ name: "Test" }} versions={versions} canEdit={false} />,
      ).matchAll(new RegExp(`data-label="${champ}"[^>]*>(.*?)</td>`, "g")),
    ].map((m) => m[1]!.replace(/<[^>]+>/g, ""));

  it("la première version ne renvoie pas à une version précédente qui n'existe pas", () => {
    const l = [version("2026-11-01"), version("2026-01-01", { mealValue: "3.75" })];
    expect(cases(l, "Repas")[0]).toBe("Version précédente");
    expect(cases(l, "Charges patronales")).toEqual(["Non renseigné", "Non renseigné"]);
    expect(cases(l, "Productivité min.")).toEqual(["Non renseigné", "Non renseigné"]);
  });
  it("une valeur retirée entre-temps n'est plus reprise", () => {
    const l = [
      version("2026-11-01"),
      version("2026-06-01", { clearedObjectives: ["minProductivityHt"] }),
      version("2026-01-01", { minProductivityHt: "60.00" }),
    ];
    expect(cases(l, "Productivité min.")).toEqual(["Non renseigné", "Retirée", "60,00 €/h"]);
  });
});

describe("planning des fournisseurs", () => {
  type L = Parameters<typeof CaseFranco>[0]["l"];
  const ligne = (plus: Partial<L>) =>
    ({
      supplierName: "Test",
      canEdit: true,
      franco: "12",
      unit: "eur",
      lead: 1,
      error: null,
      termsError: null,
      saved: null,
      ...plus,
    }) as L;
  it("lit la vraie unité du franco (C12-161)", () => {
    expect(renderToStaticMarkup(<CaseFranco l={ligne({ unit: "bouteille" })} />)).toContain("en bouteilles");
    expect(renderToStaticMarkup(<CaseFranco l={ligne({ unit: "bouteille" })} />)).not.toContain('en euros HT"');
    expect(renderToStaticMarkup(<CaseFranco l={ligne({})} />)).toContain('de Test en euros HT"');
  });
  it("écrit la raison d'un jour refusé, sans survol (C12-162)", () => {
    const html = renderToStaticMarkup(<CaseRythme l={ligne({ error: "Pas de connexion." })} />);
    expect(html).toMatch(/role="alert"[^>]*>Pas de connexion\.</);
  });
});

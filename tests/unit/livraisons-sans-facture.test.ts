import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { computeOperatingResult } from "@/lib/finance/operating-result";
import { findUninvoicedWarning, uninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { lirePage } from "../lire-page";

const d = (supplier: string, date: string, amountHt = "10.00", establishmentId = "e1", unpriced = 0) => ({
  orderId: `${supplier}-${date}`,
  establishmentId,
  supplier,
  date,
  amountHt,
  unpriced,
});
const f = (supplier: string, date: string, establishmentId = "e1") => ({ supplier, date, establishmentId });

describe("Avertissement des livraisons sans facture (C19-217)", () => {
  it("rien à dire sans livraison, ou quand une facture proche du fournisseur existe", () => {
    expect(uninvoicedWarning([], [], [])).toBeNull();
    expect(uninvoicedWarning([d("Metro", "2026-11-10")], [f("METRO FRANCE SAS", "2026-11-30")], [])).toBeNull();
  });
  it("une facture d'un autre restaurant, d'un autre fournisseur ou trop loin ne couvre rien", () => {
    const l = [d("Metro", "2026-11-10")];
    for (const x of [f("Metro", "2026-11-12", "e2"), f("Pomona", "2026-11-12"), f("Metro", "2026-12-20")])
      expect(uninvoicedWarning(l, [x], [])).toContain("1 livraison reçue sans facture (10,00 € HT : Metro)");
  });
  it("bornes exactes, livraison par livraison : 5 jours avant, 35 jours après, tous restaurants mêlés (C10-057)", () => {
    const facture = [f("Metro France", "2026-11-10"), f("Metro", "2026-11-10", "e2"), f("Pomona", "2026-11-10")];
    const seul = (l: ReturnType<typeof d>) => uninvoicedWarning([l], facture, []) !== null;
    // Facture du 10/11 : couvre du 06/10 (35 jours après la livraison) au 15/11 (5 jours avant).
    expect(["2026-10-05", "2026-10-06", "2026-11-15", "2026-11-16"].map((j) => seul(d("Metro", j)))).toEqual([
      true,
      false,
      false,
      true,
    ]);
    const lot = [
      d("Metro", "2026-10-05", "1.00"),
      d("Metro", "2026-10-06", "2.00"),
      d("Metro", "2026-11-16", "4.00", "e2"),
      d("Metro", "2026-11-15", "8.00", "e2"),
      d("Pomona", "2026-11-12", "16.00", "e2"),
      d("Pomona", "2026-11-12", "32.00"),
    ];
    expect(uninvoicedWarning(lot, facture, [])).toContain("3 livraisons reçues sans facture (21,00 € HT");
  });
  it("une charge d'achats saisie ce jour-là écarte la livraison, pas un loyer", () => {
    const c = { establishmentId: "e1", periodStart: "2026-11-01", periodEnd: "2026-11-30" };
    expect(uninvoicedWarning([d("Metro", "2026-11-10")], [], [{ ...c, category: "food" }])).toBeNull();
    expect(uninvoicedWarning([d("Metro", "2026-11-10")], [], [{ ...c, category: "rent" }])).not.toBeNull();
  });
  it("total exact et trois fournisseurs nommés au plus", () => {
    const w = uninvoicedWarning(
      ["Alpha", "Bravo", "Charlie", "Delta"].map((s) => d(s, "2026-11-10", "0.10")),
      [],
      [],
    );
    expect(w).toContain("4 livraisons reçues sans facture (0,40 € HT : Alpha, Bravo, Charlie et 1 autre)");
    expect(w).toContain("elles ne sont pas comptées");
  });
  it("prix encore inconnu : la livraison est signalée, jamais « 0,00 € » (C03-340)", () => {
    const inconnue = d("Metro", "2026-11-10", "0.00", "e1", 2);
    const seule = uninvoicedWarning([inconnue], [], [])!;
    expect(seule).toContain("1 livraison reçue sans facture (montant à confirmer : Metro)");
    expect(findUninvoicedWarning([seule])).toBe(seule);
    expect(uninvoicedWarning([inconnue, d("Pomona", "2026-11-10")], [], [])).toContain(
      "(10,00 € HT hors 2 prix à confirmer : Metro, Pomona)",
    );
  });
});

describe("Avertissement montré en clair (C19-218)", () => {
  const one = uninvoicedWarning([d("Metro", "2026-11-10")], [], [])!;
  const many = uninvoicedWarning([d("Metro", "2026-11-10"), d("Pomona", "2026-11-11")], [], [])!;
  it("retrouvé parmi les autres avertissements du chiffre, au singulier comme au pluriel", () => {
    expect(findUninvoicedWarning(["Estimation de gestion.", one])).toBe(one);
    expect(findUninvoicedWarning([many])).toBe(many);
    expect(findUninvoicedWarning(["Estimation de gestion.", "2 factures sans fournisseur"])).toBeNull();
  });
  it("encadré avec le montant et le lien des factures, rien sans livraison à signaler", () => {
    const html = renderToStaticMarkup(createElement(UninvoicedAlert, { warnings: ["Autre.", one] }));
    expect(html).toContain("10,00 € HT : Metro");
    expect(html).toContain('href="/finance/factures"');
    expect(renderToStaticMarkup(createElement(UninvoicedAlert, { warnings: ["Autre."] }))).toBe("");
  });
  it.each(["resultat", "mon-argent", "benefice"])("la page %s l'affiche hors du détail replié", (page) => {
    expect(lirePage(`src/app/(app)/finance/${page}/page.tsx`)).toContain("<UninvoicedAlert warnings=");
  });
  it("les postes sans charge sont nommés en français, jamais par leur code", () => {
    const r = computeOperatingResult({
      period: { from: "2026-11-01", to: "2026-11-30" },
      establishmentIds: ["e1"],
      sales: [],
      expenses: [],
    } as unknown as Parameters<typeof computeOperatingResult>[0]);
    const text = JSON.stringify(r);
    expect(text).toContain("achats boissons, salaires et cotisations, loyer et charges locatives");
    expect(text).not.toMatch(/(sans charge saisie|manquantes) : [^"]*(beverage|payroll|energy)/);
  });
});

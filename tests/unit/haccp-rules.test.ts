import { describe, expect, it } from "vitest";
import { formatRange, formatTemperature, freshness, isConform, parseTemperature } from "@/lib/haccp/rules";
import { receptionLineCheck } from "@/lib/services/haccp/haccp-livraisons";

describe("températures HACCP", () => {
  it("lit les saisies courantes", () => {
    expect(parseTemperature("3,5")).toBe("3.5");
    expect(parseTemperature("−18")).toBe("-18.0");
    expect(parseTemperature(" -20.25 ")).toBe("-20.3");
    expect(parseTemperature("+4°C")).toBe("4.0");
    expect(() => parseTemperature("abc")).toThrow(/illisible/);
    expect(() => parseTemperature("500")).toThrow(/hors limites/);
  });
  it("conformité aux bornes incluses", () => {
    expect(isConform("4.0", "0", "4")).toBe(true);
    expect(isConform("4.1", "0", "4")).toBe(false);
    expect(isConform("-0.5", "0", "4")).toBe(false);
    expect(isConform("-17.5", null, "-18")).toBe(false);
    expect(isConform("65", "63", null)).toBe(true);
  });
  it("affichage", () => {
    expect(formatTemperature("-18.0")).toBe("−18 °C");
    expect(formatTemperature("3.5")).toBe("3,5 °C");
    expect(formatRange("0.0", "4.0")).toBe("0 à 4 °C");
    expect(formatRange(null, "-18.0")).toBe("≤ −18 °C");
    expect(formatRange("63.0", null)).toBe("≥ 63 °C");
  });
  it("fraîcheur : vert < 2 j, orange < 4 j, rouge au-delà", () => {
    const now = new Date("2026-11-28T12:00:00Z");
    expect(freshness(null, now)).toBe("missing");
    expect(freshness(new Date("2026-11-27T12:00:01Z"), now)).toBe("ok");
    expect(freshness(new Date("2026-11-25T12:00:01Z"), now)).toBe("late");
    expect(freshness(new Date("2026-11-24T11:00:00Z"), now)).toBe("overdue");
  });
  it("réception : seuils par catégorie et DLC", () => {
    expect(
      receptionLineCheck(
        { category: "viande_hachee", temperature: "2.0", dlc: null, packagingOk: true, labelOk: true },
        "2026-11-28",
      ).conform,
    ).toBe(true);
    expect(
      receptionLineCheck(
        { category: "viande_hachee", temperature: "2.1", dlc: null, packagingOk: true, labelOk: true },
        "2026-11-28",
      ).problems,
    ).toEqual(["température trop élevée"]);
    expect(
      receptionLineCheck(
        { category: "surgele", temperature: "-15.0", dlc: null, packagingOk: true, labelOk: true },
        "2026-11-28",
      ).conform,
    ).toBe(false);
    expect(
      receptionLineCheck(
        { category: "ambiant", temperature: null, dlc: "2026-11-27", packagingOk: false, labelOk: true },
        "2026-11-28",
      ).problems,
    ).toEqual(["DLC dépassée", "emballage abîmé"]);
    expect(
      receptionLineCheck(
        { category: "laitier", temperature: null, dlc: "2026-11-28", packagingOk: true, labelOk: true },
        "2026-11-28",
      ).problems,
    ).toEqual(["température manquante"]);
  });
});

import { checklistDue, cleaningDue, oilConform, parsePercent } from "@/lib/haccp/rules";
describe("nettoyage et huiles", () => {
  it("échéance selon la fréquence", () => {
    expect(cleaningDue("jour", null, "2026-11-28")).toBe(true);
    expect(cleaningDue("jour", "2026-11-28", "2026-11-28")).toBe(false);
    expect(cleaningDue("jour", "2026-11-27", "2026-11-28")).toBe(true);
    expect(cleaningDue("semaine", "2026-11-22", "2026-11-28")).toBe(false);
    expect(cleaningDue("semaine", "2026-11-21", "2026-11-28")).toBe(true);
    expect(cleaningDue("mois", "2026-10-30", "2026-11-28")).toBe(false);
  });
  it("huile : 25 % de composés polaires et 180 °C au plus", () => {
    expect(parsePercent("24,5 %")).toBe("24.5");
    expect(() => parsePercent("120")).toThrow();
    expect(oilConform("180.0", "25.0").conform).toBe(true);
    expect(oilConform("181.0", null).problems).toEqual(["température au-dessus de 180 °C"]);
    expect(oilConform(null, "25.1").conform).toBe(false);
  });
});

describe("températures produit (arrêté du 21 décembre 2009)", () => {
  it("refroidissement : sous 10 °C en 2 h au plus", async () => {
    const { productTempCheck } = await import("@/lib/haccp/rules");
    expect(productTempCheck("refroidissement", "65", "9.9", 120).conform).toBe(true);
    expect(productTempCheck("refroidissement", "65", "10", 60).problems).toEqual(["pas descendu sous 10 °C"]);
    expect(productTempCheck("refroidissement", "65", "4", 121).problems).toEqual(["plus de 2 h de refroidissement"]);
  });
  it("remise en température et contrôles à cœur", async () => {
    const { productTempCheck } = await import("@/lib/haccp/rules");
    expect(productTempCheck("remise_en_temperature", "3", "63", 60).conform).toBe(true);
    expect(productTempCheck("remise_en_temperature", "3", "62.9", 61).problems).toHaveLength(2);
    expect(productTempCheck("coeur_chaud", "63", null, null).conform).toBe(true);
    expect(productTempCheck("coeur_chaud", "62.5", null, null).conform).toBe(false);
    expect(productTempCheck("coeur_froid", "3", null, null).conform).toBe(true);
    expect(productTempCheck("coeur_froid", "3.1", null, null).conform).toBe(false);
  });
});

describe("tableau PDF", () => {
  it("rend un tableau sur plusieurs pages avec en-tête répété", async () => {
    const { renderPdf } = await import("@/lib/documents/pdf");
    const { PDFDocument } = await import("pdf-lib");
    const rows = Array.from({ length: 120 }, (_, i) => [
      `28/11/2026 ${i}`,
      "Chambre froide positive",
      "−2,5 °C",
      "≤ 4 °C",
      "Conforme",
    ]);
    const bytes = await renderPdf(
      [
        { kind: "title", text: "Dossier" },
        {
          kind: "table",
          columns: [
            { label: "Date", width: 2 },
            { label: "Équipement", width: 3 },
            { label: "T°", width: 1, align: "right" },
            { label: "Plage", width: 1 },
            { label: "Résultat", width: 2 },
          ],
          rows,
        },
      ],
      { title: "t", author: "a" },
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});

describe("liste de contrôle : heure limite", () => {
  it("faite, à faire, en retard", () => {
    expect(checklistDue("10:00", true, "12:00")).toBe("faite");
    expect(checklistDue("10:00", false, "09:59")).toBe("a_faire");
    expect(checklistDue("10:00", false, "10:00")).toBe("en_retard");
    expect(checklistDue(null, false, "23:59")).toBe("a_faire");
  });
});

/** v0.801 : annuaire et fiches de poste, règles pures (téléphones, rapprochements, modèles). */
import { telHref } from "@/lib/contact";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  CONTACT_TRADES,
  addressGaps,
  companyKey,
  formatPhone,
  tradeFromApe,
  tradeOf,
  tradeOnChoice,
} from "@/lib/administratif/directory";
import { emergencyPdf } from "@/lib/administratif/emergency-pdf";
import {
  SHEET_SECTIONS,
  SHEET_TEMPLATES,
  linesOf,
  positionKey,
  sheetFor,
  templateFor,
} from "@/lib/administratif/job-sheets";
import { HCR_POSITIONS } from "@/lib/team/hr";

describe("annuaire", () => {
  it("met les téléphones en forme et refuse un numéro illisible", () => {
    expect(formatPhone("0199004510")).toBe("01 99 00 45 10");
    expect(formatPhone("+33 1 99 00 45 10")).toBe("01 99 00 45 10");
    expect(formatPhone("+33 (0)1.99.00.45.10")).toBe("01 99 00 45 10");
    expect(formatPhone("3949")).toBe("3949");
    expect(formatPhone("+32 2 555 12 12")).toBe("+32 2 555 12 12");
    expect(formatPhone("01 99 00 45")).toBeNull();
    expect(formatPhone("appeler Paul")).toBeNull();
    expect(formatPhone("  ")).toBeNull();
    // CA05-05 : deux chiffres en moins, zéro en trop, zéros seuls.
    for (const bad of ["+33 1 42 68 00", "0033 1 42 68 00", "00 00 00 00 00", "01 42 68", "+33 1 42 68 00 00 0"])
      expect(formatPhone(bad), bad).toBeNull();
    expect(formatPhone("+33 0142680000")).toBe("01 42 68 00 00");
    expect(formatPhone("0032 2 555 12 12")).toBe("0032 2 555 12 12");
    expect(formatPhone("112")).toBe("112");
    expect(telHref("01 99 00 45 10")).toBe("tel:+33199004510");
  });
  it("rapproche deux écritures d'une même société et devine le métier depuis le code APE", () => {
    expect(companyKey("SARL Froid Démo")).toBe(companyKey("froid demo"));
    expect(tradeFromApe("43.22B")).toBe("froid");
    expect(tradeFromApe("62.02A")).toBe("informatique");
    expect(tradeFromApe("99.99Z")).toBeNull();
    // NAF 2025 (codes Sirene à partir de janvier 2027), même métier que l'ancien code.
    expect(tradeFromApe("43.22H")).toBe("froid");
    expect(tradeFromApe("81.23G")).toBe("nuisibles");
    expect(tradeFromApe("62.10Y")).toBe("informatique");
    expect(tradeFromApe("69.20Y")).toBe("comptable");
    expect(tradeFromApe("56.11J")).toBeNull();
    expect(tradeOf("inconnu").code).toBe("autre");
    expect(new Set(CONTACT_TRADES.map((t) => t.code)).size).toBe(CONTACT_TRADES.length);
  });
  it("dit ce qui manque à l'adresse donnée aux secours", () => {
    expect(addressGaps({ addressLine: " ", postalCode: "75000", city: "Paris" })).toEqual(["Rue"]);
    expect(addressGaps({ addressLine: "12 rue de l'Exemple", postalCode: "75000", city: "Paris" })).toEqual([]);
    expect(addressGaps({ addressLine: null, postalCode: null, city: null })).toHaveLength(3);
  });
  it("fiche urgences : une page, plusieurs si la liste est longue, lisible sans contact ni adresse", async () => {
    const pages = async (n: number) =>
      (
        await PDFDocument.load(
          await emergencyPdf(
            {
              establishment: "Bistrot Fictif",
              address: n ? "12 rue de l'Exemple, 75000 Paris" : null,
              missing: n ? [] : ["Rue", "Code postal", "Ville"],
              contacts: Array.from({ length: n }, (_, i) => ({
                name: `Société Exemple ${i}`,
                trade: "froid",
                phone: "01 99 00 45 10",
                note: "24h/24",
              })),
            },
            "2026-12-22",
          ),
        )
      ).getPageCount();
    expect(await pages(0)).toBe(1);
    expect(await pages(7)).toBe(1);
    expect(await pages(20)).toBeGreaterThan(1);
  });
});

describe("fiches de poste", () => {
  it("un salarié trouve sa fiche au masculin, au féminin et sans accent", () => {
    expect(templateFor("Serveuse")?.code).toBe("serveur");
    expect(templateFor("CHEFFE DE RANG")?.code).toBe("chef_rang");
    expect(templateFor("maitre d hotel")?.code).toBe("maitre_hotel");
    expect(templateFor("Sommelier")).toBeNull();
    expect(sheetFor(null, SHEET_TEMPLATES)).toBeNull();
    expect(sheetFor("Sommelière", [{ title: "Sommelière", positions: [] }])).not.toBeNull();
  });
  it("chaque poste HCR proposé au contrat a un modèle, et un poste n'a qu'un modèle", () => {
    expect(HCR_POSITIONS.filter((p) => !templateFor(p.label)).map((p) => p.label)).toEqual([]);
    const keys = SHEET_TEMPLATES.flatMap((t) => [...new Set([t.title, ...t.positions].map(positionKey))]);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of SHEET_TEMPLATES)
      expect(SHEET_SECTIONS.filter((s) => t.sections[s.code].length).length).toBeGreaterThanOrEqual(5);
  });
  it("une ligne par tâche, sans puces ni lignes vides", () => {
    expect(linesOf("- Dresser\r\n\n • Servir  vite\n")).toEqual(["Dresser", "Servir vite"]);
  });
});

describe("Société choisie dans l'annuaire public (C05-169)", () => {
  const nothing = { filledTrade: "", urgent: false };
  it("remplit le métier et l'urgence qui va avec", () => {
    expect(tradeOnChoice({ trade: "", urgent: false }, "plomberie", nothing)).toEqual({
      trade: "plomberie",
      urgent: true,
    });
  });
  it("suit la nouvelle société quand la première était la mauvaise", () => {
    const first = { trade: "plomberie", urgent: true };
    const byHand = { filledTrade: "plomberie", urgent: false };
    expect(tradeOnChoice(first, "electricite", byHand).trade).toBe("electricite");
    // Métier inconnu : à choisir, jamais celui d'une autre société.
    expect(tradeOnChoice(first, null, byHand)).toEqual({ trade: "", urgent: false });
  });
  it("garde le métier et l'urgence choisis à la main", () => {
    expect(tradeOnChoice({ trade: "gaz", urgent: false }, "plomberie", nothing)).toEqual({
      trade: "gaz",
      urgent: false,
    });
    expect(tradeOnChoice({ trade: "", urgent: true }, null, { filledTrade: "", urgent: true }).urgent).toBe(true);
  });
});

describe("Poste écrit avec son type de contrat (C05-172)", () => {
  it("retrouve la fiche du poste", () => {
    for (const [position, title] of [
      ["Chef de rang CDI", "Chef de rang"],
      ["Serveuse (extra)", "Serveur"],
      ["Commis de cuisine - temps partiel", "Commis de cuisine"],
      ["Plongeur 35h", "Plongeur"],
      ["Runneuse", "Serveur"],
    ] as const)
      expect(templateFor(position)?.title, position).toBe(title);
    expect(templateFor("Extra")).toBeNull();
    expect(templateFor("CDI")).toBeNull();
  });
  it("laisse passer d'abord la fiche écrite pour ce contrat", () => {
    const sheets = [
      { title: "Serveur", positions: [] },
      { title: "Serveur extra", positions: [] },
    ];
    expect(sheetFor("Serveur extra", sheets)?.title).toBe("Serveur extra");
    expect(sheetFor("Serveur CDD", sheets)?.title).toBe("Serveur");
  });
});

it("accepte un téléphone collé depuis un site ou un carnet d'adresses (C05-173)", () => {
  for (const raw of [
    "01\u201199\u201100\u201145\u201110",
    "\u202a01 99 00 45 10\u202c",
    "Tél : 01 99 00 45 10",
    "Tel. 01.99.00.45.10",
    "33 1 99 00 45 10",
    "33199004510",
  ])
    expect(formatPhone(raw), raw).toBe("01 99 00 45 10");
  // Deux numéros, un poste ou un numéro coupé : toujours refusés, la personne choisit.
  for (const raw of ["01 99 00 45 10 / 06 99 00 45 10", "01 99 00 45 10 poste 12", "33 1 99 00 45", "Tél :"])
    expect(formatPhone(raw), raw).toBeNull();
  expect(companyKey("Froid & Co")).toBe(companyKey("FROID ET CO"));
});

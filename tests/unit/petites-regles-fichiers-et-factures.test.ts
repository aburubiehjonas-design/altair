/**
 * Petites règles que nul essai ne tenait (tour 202) : fichiers des fournisseurs et tarifs, devis et factures des
 * réparateurs, Cashpad, Pennylane, avis importés. Chaque résultat attendu est calculé à la main.
 */
import { describe, expect, it } from "vitest";
import { pdfText } from "@/lib/business-docs/date-detect";
import { fetchLive, parseArchive } from "@/lib/cashpad/client";
import { archiveToCsv, cashpadRef, ticketKey } from "@/lib/cashpad/convert";
import {
  MAX_PARTNER_CSV_BYTES,
  PARTNER_CSV_EXAMPLE,
  parsePartnerBookingsCsv,
} from "@/lib/imports/partner-bookings-csv";
import { decodeText, extractPriceRows } from "@/lib/imports/price-list";
import { articlesFromTable, baseQuantity, parseOrderRule, readEquivalence } from "@/lib/imports/supplier-file";
import { DOCUMENT_MAX_BYTES, sniffDocumentMime } from "@/lib/maintenance/document-reader";
import { amountGap, autoMatches, type ScoredCandidate } from "@/lib/maintenance/rules";
import { pairAltairPurchases, sameSupplier, spreadLabel } from "@/lib/pennylane/categories";
import { parseReviewsCsv } from "@/lib/reputation/rules";

describe("Fichiers des fournisseurs", () => {
  it("chaque unité de contenance est ramenée au kilo, au litre ou à la pièce", () => {
    const lu = (t: string) => {
      const q = baseQuantity(t);
      return q && `${q.qty.toString()} ${q.unit}`;
    };
    expect(["2,8 kg", "500 g", "1,5 L", "75 cl", "750 ml", "40 pièces"].map(lu)).toEqual([
      "2.8 kg",
      "0.5 kg",
      "1.5 L",
      "0.75 L",
      "0.75 L",
      "40 pièce",
    ]);
    expect(["0 kg", "3 sacs", "kg"].map(lu)).toEqual([null, null, null]);
  });

  it("heure limite : 24 h veut dire fin du jour, une heure qui n'existe pas n'est pas gardée", () => {
    expect(parseOrderRule("A/B · 21 h")).toEqual({ leadTimeDays: 1, orderCutoff: "21:00" });
    expect(parseOrderRule("A/C · 23 h 59")).toEqual({ leadTimeDays: 2, orderCutoff: "23:59" });
    expect(parseOrderRule("A/A · 24 h")).toEqual({ leadTimeDays: 0, orderCutoff: "23:59" });
    expect(parseOrderRule("A/B · 24 h 30").orderCutoff).toBeNull();
    expect(parseOrderRule("A/B · 12 h 75").orderCutoff).toBeNull();
  });

  it("un compte de pièces est arrondi à l'entier, un poids ne l'est jamais", () => {
    // 16,667 × 1,2 = 20,0004 pièces.
    expect(readEquivalence("1 kg = 16,667 pièces", "Colis", "1,2")).toEqual({
      unit: "pièce",
      packLabel: "Colis",
      packSize: "20.0000",
    });
    expect(readEquivalence("1 pièce = 2,999 kg", "Colis", "1")).toEqual({
      unit: "kg",
      packLabel: "Colis",
      packSize: "2.9990",
    });
    expect(readEquivalence("1 bidon = 4,99 L", "Bidon", "1")?.packSize).toBe("4.9900");
  });

  it("une ligne sans nom, sans fournisseur ou sans prix est laissée de côté, les autres sont lues", () => {
    const lignes = articlesFromTable([
      ["Nom du fournisseur", "Nom", "Prix HT", "Conditionnement"],
      ["Maison A", "Farine", "12,00", "Sac 5 kg"],
      ["", "Sucre", "3,00", "kg"],
      ["Maison A", "", "4,00", "kg"],
      ["Maison A", "Sel", "sur demande", "kg"],
      ["Maison B", "Beurre", "8,50", "kg"],
    ]);
    expect(lignes.map((l) => [l.supplierLabel, l.name, l.unitPriceHt])).toEqual([
      ["Maison A", "Farine", "2.400000"],
      ["Maison B", "Beurre", "8.500000"],
    ]);
  });

  it("« Prix » au-dessus de « TTC » et « HT » : la colonne HT est prise, même au-delà du premier titre", () => {
    const lu = extractPriceRows([
      ["Produit", "Unité", "Prix"],
      ["", "", "TTC", "HT"],
      ["Farine", "kg", "2,40", "2,00"],
      ["Beurre", "kg", "12,00", "10,00"],
    ]);
    expect(lu.rows.map((r) => [r.name, r.price])).toEqual([
      ["Farine", "2"],
      ["Beurre", "10"],
    ]);
  });
});

describe("Tarifs", () => {
  it("fichier « Texte Unicode » d'Excel : lu dans les deux sens d'écriture", () => {
    const petit = new Uint8Array([0xff, 0xfe, 0x50, 0, 0xe9, 0]);
    const grand = new Uint8Array([0xfe, 0xff, 0, 0x50, 0, 0xe9]);
    expect([petit, grand].map((o) => decodeText(o).replace(/^\ufeff/, ""))).toEqual(["Pé", "Pé"]);
    expect(decodeText(new Uint8Array([0x50, 0xe9]))).toBe("Pé");
  });

  it("« Unité de prix » dit l'unité, jamais le prix", () => {
    const lu = extractPriceRows([
      ["Produit", "Unité de prix", "Prix HT"],
      ["Farine", "kg", "2,00"],
    ]);
    expect(lu.rows.map((r) => [r.name, r.unit, r.price])).toEqual([["Farine", "kg", "2"]]);
  });
});

describe("Réservations et avis importés", () => {
  it("un fichier de plus de 2 Mo est refusé avant lecture, le même contenu plus court est lu", () => {
    expect(parsePartnerBookingsCsv(PARTNER_CSV_EXAMPLE).errors).toEqual([]);
    const trop = PARTNER_CSV_EXAMPLE + "\n".repeat(MAX_PARTNER_CSV_BYTES);
    expect(parsePartnerBookingsCsv(trop)).toEqual({
      rows: [],
      errors: [{ line: 0, message: "Fichier trop volumineux (2 Mo maximum)." }],
    });
  });

  it("les notes de 1 à 5 sont gardées, 0, 6 et 4,5 sont refusées", () => {
    const csv = ["date;note;texte", ...["1", "5", "0", "6", "4,5", "3/5"].map((n) => `2026-12-01;${n};Bien`)].join(
      "\n",
    );
    const lu = parseReviewsCsv(csv, "google", "2026-12-30");
    expect(lu.rows.map((r) => r.rating)).toEqual([1, 5, 3]);
    expect(lu.errors.map((e) => e.line)).toEqual([4, 5, 6]);
  });
});

describe("Devis et factures des réparateurs", () => {
  const octets = (...b: number[]) => new Uint8Array(b);
  const webp = [0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x45, 0x42, 0x50];

  it("le format est reconnu à ses premiers octets, pas au nom du fichier", () => {
    expect(sniffDocumentMime(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffDocumentMime(octets(0xff, 0xd8, 0xff, 0))).toBe("image/jpeg");
    expect(sniffDocumentMime(octets(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0))).toBe("image/png");
    expect(sniffDocumentMime(octets(...webp))).toBe("image/webp");
    for (const i of [0, 1, 2, 3, 8, 9, 10, 11])
      expect(sniffDocumentMime(octets(...webp.map((o, k) => (k === i ? 0 : o))))).toBeNull();
    expect(sniffDocumentMime(octets(...webp.slice(0, 11)))).toBeNull();
  });

  it("la limite d'un document reste sous celle des formulaires (5 Mo)", () => {
    expect(DOCUMENT_MAX_BYTES).toBe(4_718_592);
  });

  it("facture HT face à un devis TTC : l'écart se juge avec une TVA de 0 à 20 %", () => {
    const devis = { amountHt: null, amountTtc: "120.00" };
    expect(amountGap(devis, { amountHt: "100.00", amountTtc: null })).toBe(0);
    expect(amountGap(devis, { amountHt: "120.00", amountTtc: null })).toBe(0);
    // 90 € HT font au plus 108 € TTC : 12 € de moins que 120, soit 10 %.
    expect(amountGap(devis, { amountHt: "90.00", amountTtc: null })).toBe(10);
    // 150 € HT dépassent 120 € de 30 €, soit 25 %.
    expect(amountGap(devis, { amountHt: "150.00", amountTtc: null })).toBe(25);
  });

  it("une facture qui va à une seule panne s'y rattache, celle qui va à deux pannes attend une personne", () => {
    const f = (id: string): ScoredCandidate => ({
      candidate: {
        id,
        thirdParty: "Froid Service",
        label: null,
        number: null,
        date: null,
        amountTtc: "120",
        amountHt: null,
      },
      nameScore: 1,
      amountOk: true,
      amountGapPct: 0,
      reason: "",
    });
    expect(autoMatches([[f("a")], [f("a")], [f("b")], []]).map((m) => m?.candidate.id ?? null)).toEqual([
      null,
      null,
      "b",
      null,
    ]);
  });

  it("texte d'un PDF écrit en hexadécimal : lu comme le texte ordinaire", () => {
    const pdf = "%PDF-1.4\n1 0 obj\n<< /Length 60 >>\nstream\nBT <56616C61626C65> Tj (  2027) Tj ET\nendstream\nendobj";
    expect(pdfText(new TextEncoder().encode(pdf))).toBe("Valable  2027");
  });
});

describe("Cashpad", () => {
  const k = (e: number) => e * 1000;
  const tva = (taux: number, ttc: number, ht: number) => ({
    rate: taux * 10,
    total_with_taxes: k(ttc),
    total_without_taxes: k(ht),
  });
  const cloture = parseArchive({
    sequential_id: 12,
    range_begin_date: "2026-12-18T10:00:00+01:00",
    range_end_date: "2026-12-19T01:30:00+01:00",
    receipts: [
      {
        sequential_id: 501,
        date_closed: "2026-12-18T12:31:00+01:00",
        total_with_taxes: k(23),
        items: [
          {
            type: "product",
            quantity: 1000,
            final_price: k(23),
            unit_price: k(23),
            product: { name: "Menu avec vin", id: "P1" },
            taxes: [tva(10, 11, 10), tva(20, 12, 10)],
          },
        ],
        taxes: [tva(10, 11, 10), tva(20, 12, 10)],
        payments: [{ paymentmethod: { name: "CB" }, amount: k(23) }],
      },
    ],
  });

  it("un article à deux taux donne une ligne par taux, au montant de chaque taux", () => {
    const r = archiveToCsv(cloture);
    expect(r.refused).toEqual([]);
    expect([r.tickets, r.summarized, r.totalTtc.toFixed(2)]).toEqual([1, 0, "23.00"]);
    const articles = r.csv!.split("\n").filter((l) => l.includes("Menu avec vin"));
    expect(articles).toHaveLength(2);
    expect(articles[0]).toContain("501");
  });

  it("une clôture relue : le ticket déjà là n'est pas doublé, un montant différent est dit", () => {
    const cle = ticketKey("2026-12-18", cashpadRef("501"));
    const meme = archiveToCsv(cloture, new Map([[cle, "23.00"]]));
    expect([meme.csv, meme.tickets, meme.known, meme.knownTtc.toFixed(2)]).toEqual([null, 0, 1, "23.00"]);
    const autre = archiveToCsv(cloture, new Map([[cle, "20.00"]]));
    expect([autre.csv, autre.tickets, autre.known]).toEqual([null, 0, 0]);
    expect(autre.refused).toEqual(["Ticket 501 : déjà dans vos ventes pour 20,00 €, Cashpad dit 23,00 €."]);
  });

  it("journée en cours : une réponse vide n'est pas une journée à zéro", async () => {
    const acces = { baseUrl: "https://exemple.cashpad.net", token: "x", siteId: "1" } as never;
    const repond = (corps: unknown) => async () => ({ status: 200, text: async () => JSON.stringify(corps) }) as never;
    expect(await fetchLive(acces, repond(null))).toBeNull();
  });
});

describe("Pennylane : pièces déjà dans ALTAIR", () => {
  it("durée d'étalement écrite en toutes lettres", () => {
    expect([1, 3, 6, 12].map(spreadLabel)).toEqual([
      "Mois de la facture",
      "Trimestre (3 mois)",
      "Semestre (6 mois)",
      "Année (12 mois)",
    ]);
  });

  it("même fournisseur malgré l'accent ou la forme juridique, jamais sur un nom trop court ou vide", () => {
    expect(sameSupplier("Métro", "METRO France SAS")).toBe(true);
    expect(sameSupplier("Boucherie Paul", "Paul")).toBe(true);
    expect(sameSupplier("Edf", "Ed")).toBe(false);
    expect(sameSupplier("Ed", "Ed")).toBe(true);
    expect(sameSupplier("Dupont", "Martin")).toBe(false);
    expect(sameSupplier(null, "Paul")).toBe(false);
  });

  it("même numéro : il faut encore le même fournisseur ou le même montant", () => {
    const doc = (d: { supplier: string; totalHt: string }) => ({
      invoiceId: "f1",
      establishmentId: "e1",
      date: "2026-11-02",
      number: "FA-2026",
      ...d,
    });
    const paire = (supplier: string, totalHt: string) =>
      pairAltairPurchases(
        [
          {
            id: "p1",
            establishmentId: "e1",
            date: "2026-12-20",
            number: "fa 2026",
            thirdParty: "Dupont",
            signedHt: "100.00",
          },
        ],
        [doc({ supplier, totalHt })],
      ).get("p1")?.invoiceId ?? null;
    expect(paire("Dupont SAS", "250.00")).toBe("f1");
    expect(paire("Nom commercial", "100.00")).toBe("f1");
    expect(paire("Nom commercial", "250.00")).toBeNull();
  });
});

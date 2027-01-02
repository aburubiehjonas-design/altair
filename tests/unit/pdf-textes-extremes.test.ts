import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { extractText as extractPages } from "unpdf";
import { pdfText } from "@/lib/documents/pdf-text";
import { renderPdf } from "@/lib/documents/pdf";
import { renderPlanningPdf } from "@/lib/team/planning-pdf";
import { renderPresenceSheetPdf } from "@/lib/team/presence-sheet-pdf";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";
import { renderPosters, wrap } from "@/lib/compliance/posting-pdf";
import { renderOrderPdf } from "@/lib/purchasing/order-pdf";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { emergencyPdf } from "@/lib/administratif/emergency-pdf";
import { salesPosterPdf } from "@/lib/administratif/sales-pdf";
import { DEFAULT_STEPS } from "@/lib/administratif/sales-steps";
import { reviewCardPdf } from "@/lib/reputation/review-card-pdf";
import { defaultCard } from "@/lib/reputation/review-card";
import { LABEL_FORMATS } from "@/lib/haccp/kitchen-labels";

// Contenus que de vrais restaurants saisissent : autres alphabets latins, émojis, accents composés d'un Mac, mot interminable.
const TEXTS: Record<string, string> = {
  "lettres d'ailleurs": "Łukasz Yiğit Nguyễn Đặng Ştefan",
  émojis: "Pizza 🍕 Été 👨‍🍳 🇫🇷",
  "accents composés": "Cafe\u0301 de l'E\u0301te\u0301",
  "autres alphabets": "北京饭店 مطعم Ресторан",
  "mot interminable": "W".repeat(300),
  "caractères invisibles": "a\u200bb\u0000c\td\u00ade\nf\r\ng",
  vide: "",
};
const pages = async (b: Uint8Array) => (await PDFDocument.load(b)).getPageCount();

describe("texte des PDF : caractères absents de la police", () => {
  it("garde la lettre de base, retire les émojis, « ? » pour un autre alphabet", async () => {
    const doc = await PDFDocument.create();
    const set = new Set((await doc.embedFont(StandardFonts.Helvetica)).getCharacterSet());
    expect(pdfText("Łukasz Yiğit Nguyễn Đặng", set)).toBe("Lukasz Yigit Nguyen Dang");
    expect(pdfText("Cafe\u0301 Šárka Œuf 12 €", set)).toBe("Café Šárka Œuf 12 €");
    expect(pdfText("Pizza 🍕!", set)).toBe("Pizza !");
    expect(pdfText("北京", set)).toBe("??");
  });
});

describe.each(Object.entries(TEXTS))("PDF avec %s", (_n, t) => {
  it("document RH", async () => {
    const b = await renderPdf(
      [
        { kind: "title", text: t },
        { kind: "para", text: t },
        { kind: "list", items: [t] },
        { kind: "table", columns: [{ label: t, width: 1 }], rows: [[t]] },
        { kind: "signatures", left: [t], right: [t] },
      ],
      { title: t, author: t, footer: t, initials: t },
    );
    expect(await pages(b)).toBeGreaterThan(0);
  });
  it("planning de la semaine", async () => {
    const b = await renderPlanningPdf({
      establishment: t,
      title: t,
      dayLabels: Array(7).fill("lun. 1"),
      teams: [
        {
          name: t,
          color: "#112233",
          rows: [{ name: t, hours: t, cells: Array.from({ length: 7 }, () => [{ text: t, color: "#112233" }]) }],
        },
      ],
      dayNotes: Array(7).fill(t),
      status: t,
      generatedAt: t,
    });
    expect(await pages(b)).toBeGreaterThan(0);
  });
  it("feuille d'émargement", async () => {
    const b = await renderPresenceSheetPdf({
      establishment: t,
      periodLabel: t,
      generatedAt: t,
      newPagePerEmployee: false,
      rows: [
        {
          employee: { name: t, team: t },
          days: [],
          plannedMin: 0,
          workedMin: 0,
          daysPresent: 0,
          daysEmarged: 0,
          daysMissing: 0,
          daysIncomplete: 0,
          signature: { status: "aucune", label: t, signedAt: null, png: null, detail: t },
        },
      ],
      kioskSignatures: new Map(),
    } as unknown as Parameters<typeof renderPresenceSheetPdf>[0]);
    expect(await pages(b)).toBeGreaterThan(0);
  });
  it.each(LABEL_FORMATS.map((f) => f.code))("étiquette cuisine %s", async (format) => {
    const b = await renderKitchenLabelsPdf(
      [
        {
          kind: "production",
          productLabel: t,
          lotNumber: t,
          supplierLot: t,
          producedAt: "01/12/2026 14:05",
          dlc: "2026-12-04",
          service: t,
          quantity: t,
          allergens: [t],
          allergenTraces: [t],
          ingredients: [],
          storageNote: t,
          establishment: t,
          printedBy: t,
          copies: 1,
          qrUrl: null,
        },
      ],
      format,
    );
    expect(await pages(b)).toBe(1);
  });
  it("affichage obligatoire", async () => {
    const b = await renderPosters([{ title: t, lines: [t], establishment: t, updatedOn: "2026-12-01" }], "A4", t);
    expect(await pages(b)).toBeGreaterThan(0);
  });
  it("bon de commande", async () => {
    const party = { name: t, lines: [t] };
    const b = await renderOrderPdf({
      number: t,
      orderedOn: t,
      deliveryOn: t,
      supplier: party,
      delivery: party,
      billing: party,
      customerRef: t,
      lines: [
        {
          name: t,
          ref: t,
          quantity: "1",
          packaging: t,
          billedQuantity: "1",
          billedUnit: t,
          unitPriceHt: "1.0000",
          lineHt: "1.0000",
        },
      ],
      linesHt: "1.0000",
      deliveryFeeHt: null,
      totalHt: "1.0000",
      comment: t,
      issuer: t,
    });
    expect(await pages(b)).toBeGreaterThan(0);
  });
  it("mercuriale", async () => {
    const b = await renderExportPdf({
      title: t,
      subtitle: t,
      fileBase: "x",
      head: ["Produit", "Prix"],
      rows: [[t, null]],
      money: ["Prix"],
      widths: [3, 1],
    });
    expect(await pages(b)).toBeGreaterThan(0);
  });
  it("numéros d'urgence et étapes de vente", async () => {
    const e = await emergencyPdf(
      { establishment: t, address: t, missing: [], contacts: [{ name: t, trade: t, phone: t, note: t }] },
      "2026-12-01",
    );
    const s = await salesPosterPdf({
      establishment: t,
      steps: [{ title: t, timing: t, instruction: t, phrase: t }] as unknown as Parameters<
        typeof salesPosterPdf
      >[0]["steps"],
      version: 1,
      updatedOn: null,
    });
    expect((await pages(e)) + (await pages(s))).toBeGreaterThan(1);
  });
  it("carte d'avis", async () => {
    const card = { ...defaultCard({ name: t || "Resto", adresse: t, brand: null }), phrase: t.slice(0, 80) };
    const b = await reviewCardPdf(card, null, {
      bleed: 0,
      marks: false,
      sheet: false,
      qrUrl: "https://g.page/r/EXEMPLE/review",
      title: t,
    });
    expect(await pages(b)).toBeGreaterThan(0);
  });
});

describe("textes longs entiers et lisibles à l'impression", () => {
  const read = async (b: Uint8Array) => {
    const { text } = await extractText(await getDocumentProxy(b), { mergePages: true });
    return text.replace(/\s+/g, " ");
  };
  it("fiche d'urgences : la note du dépanneur n'est pas coupée", async () => {
    const note =
      "Astreinte la nuit et le week-end. Donner le contrat 0000 et le code de la porte cochère : sonner deux fois.";
    const contact = { name: "Plomberie Fictive", trade: "plomberie", phone: "01 99 00 45 10", note };
    const sheet = { establishment: "Bistrot Fictif", address: "75000 Paris", missing: ["Rue"], contacts: [contact] };
    const b = await read(await emergencyPdf(sheet, "2026-12-01"));
    expect(b).toContain(note);
    // CA05-06 : l'absence de la rue se voit sur le papier.
    expect(b).toContain("Rue : à compléter à la main");
    expect(b).not.toContain("Numéro à vérifier");
    // Numéro incomplet enregistré avant la vérification.
    const old = { ...sheet, missing: [], contacts: [{ ...contact, phone: "+33 1 42 68 00" }] };
    expect(await read(await emergencyPdf(old, "2026-12-01"))).toContain("Numéro à vérifier");
  });
  it("affiche de vente : un long délai passe sous le titre, qui reste sur une ligne", async () => {
    const timing = "Dans les 2 minutes après que le client soit bien installé";
    const b = await salesPosterPdf({
      establishment: "Bistrot Fictif",
      steps: [{ ...DEFAULT_STEPS[0]!, title: "Présenter les boissons et le plat", timing }],
      version: 1,
      updatedOn: null,
    });
    expect(await read(b)).toContain(`Présenter les boissons et le plat ${timing}`);
  });
});

describe("affiche : une adresse de site plus large que la feuille (C05-070)", () => {
  it("est coupée à la largeur, sans perdre une lettre", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const url = `https://mediation-fictive.example/${"saisine-du-mediateur-".repeat(6)}formulaire`;
    const lines = wrap(`Site : ${url} puis courrier`, font, 17, 499);
    for (const l of lines) expect(font.widthOfTextAtSize(l, 17)).toBeLessThanOrEqual(499);
    expect(lines.join("").replace(/ /g, "")).toBe(`Site:${url}puiscourrier`);
  });
});

it("C01-191 : une limite s'écrit en mots, la police n'a pas les signes ≤ et ≥", async () => {
  const b = await renderPdf([{ kind: "para", text: "Congélateur : ≤ −18 °C. Maintien : ≥ 63 °C." }], {
    title: "t",
    author: "a",
  });
  const { text } = await extractText(await getDocumentProxy(b), { mergePages: true });
  expect(text).toContain("max. -18 °C. Maintien : min. 63 °C.");
});

describe("tableaux : rien ne se perd entre deux pages", () => {
  const meta = { title: "t", author: "a" };
  const columns = [
    { label: "Date", width: 1 },
    { label: "Observations", width: 3 },
  ];
  const zones = (n: number) => Array.from({ length: n }, (_, i) => `Zone ${i + 1} conforme`);
  const perPage = async (b: Uint8Array) =>
    (await extractPages(await getDocumentProxy(b), { mergePages: false })).text.map((t) => t.replace(/\s+/g, " "));

  it("C06-119 : une ligne plus haute qu'une page continue page suivante, en entier", async () => {
    const rows = [
      ["01/01/2026", zones(200).join("\n")],
      ["02/01/2026", "Ligne suivante"],
    ];
    const text = await perPage(await renderPdf([{ kind: "table", size: 8, columns, rows }], meta));
    const all = text.join(" ");
    for (const z of zones(200)) expect(all).toContain(z);
    expect(all).toContain("02/01/2026 Ligne suivante");
    // L'en-tête est répété en haut de chaque page.
    expect(text.length).toBeGreaterThan(2);
    for (const t of text) expect(t).toContain("Observations");
  });

  it("C06-120 : ni le titre ni l'en-tête ne restent seuls en bas de page", async () => {
    // Le tableau commence à toutes les hauteurs possibles de la page.
    for (let size = 0; size <= 700; size += 20) {
      const text = await perPage(
        await renderPdf(
          [
            { kind: "space", size },
            { kind: "heading", text: "Contrôles et visites" },
            { kind: "table", size: 8, columns, rows: [["01/01/2026", zones(30).join("\n")]] },
          ],
          meta,
        ),
      );
      const page = text.find((t) => t.includes("Contrôles et visites"))!;
      expect(page, `départ à ${size}`).toContain("Zone 3 conforme");
      for (const z of zones(30)) expect(text.join(" ")).toContain(z);
    }
  }, 30_000);
});

/**
 * ALTAÏR PDF (v0.664) : règles pures du moteur documentaire (sans programme externe). Les outils eux-mêmes sont testés
 * sur les vrais moteurs dans tests/pdf-engine/ (`pnpm test:pdf`, tâche CI « moteur PDF »).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { zipSync } from "fflate";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { TOOLS, TOOL_CATEGORIES, searchTools, toolById } from "@/lib/pdf-engine/catalog";
import { lineDiff } from "@/lib/pdf-engine/diff";
import { checkFinancialText, confusableNumber } from "@/lib/pdf-engine/finance-check";
import {
  parseCheckOutput,
  parsePageRanges,
  parsePdfFonts,
  scanActiveContent,
  hasActiveContent,
  splitPages,
} from "@/lib/pdf-engine/parse";
import { amountsIn, missingAmounts, wordRetention } from "@/lib/pdf-engine/retention";
import { inkRatio, qcVerdict, samplePages } from "@/lib/pdf-engine/qc";
import { signatureVerdict, type SignatureCheck } from "@/lib/pdf-engine/signature-verdict";
import { isImageFormat, sniffFormat } from "@/lib/pdf-engine/sniff";
import { frBytes } from "@/lib/pdf-engine/limits";
import { applyEdits } from "@/lib/pdf-engine/tools-edit";
import { parseBbox, redactionHits } from "@/lib/pdf-engine/redact";
import { parseTesseractTsv } from "@/lib/pdf-engine/helpers";
import type { PreparedPdf } from "@/lib/pdf-engine/prepare";
import { EDIT_LIMITS, parseEdits, shownSize, toPdfPoint } from "@/lib/pdf-engine/annotate";
import { contentChecks, csvSeparator, detectOffice, isPlainText } from "@/lib/pdf-engine/office";
import {
  alignLines,
  alignShift,
  checkTextEdit,
  docFonts,
  encodeWith,
  familyOf,
  findDocFont,
  fontVerdict,
  glyphChar,
  parseBboxWords,
  parsePdftohtmlXml,
  parseToUnicode,
  refineLines,
  textWidth,
} from "@/lib/pdf-engine/text-edit";

const INVOICE = `FACTURE N° F-1
Date de facture : 12/12/2026
Échéance : 11/01/2027
Tomates grappe 12 2,35 28,20
Crème entière 6 4,10 24,60
Total HT 52,80
TVA 5,5% 52,80 2,90
Total TTC 55,70 €`;

describe("catalogue des outils", () => {
  it("identifiants uniques, catégorie connue, options cohérentes", () => {
    const ids = TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const cats = new Set(TOOL_CATEGORIES.map((c) => c.code));
    for (const t of TOOLS) {
      expect(cats.has(t.category), t.id).toBe(true);
      expect(t.minFiles).toBeGreaterThanOrEqual(1);
      expect(t.maxFiles).toBeGreaterThanOrEqual(t.minFiles);
    }
  });
  it("recherche sans accents ni casse", () => {
    expect(searchTools("fusion").map((t) => t.id)).toContain("fusionner");
    expect(searchTools("MOT DE PASSE").length).toBeGreaterThan(0);
    expect(searchTools("ocr").map((t) => t.id)).toContain("ocr-pdf");
    expect(toolById("nope")).toBeNull();
  });
});

describe("lecture des sorties des moteurs", () => {
  it("pdffonts : polices, incorporées ou non", () => {
    const out = `name                                 type              encoding         emb sub uni object ID
------------------------------------ ----------------- ---------------- --- --- --- ---------
ABCDEF+Helvetica                     Type 1C           WinAnsi          yes yes no       5  0
Times-Roman                          Type 1            Standard         no  no  no       7  0
`;
    expect(parsePdfFonts(out)).toEqual([
      { name: "Helvetica", type: "Type 1C", embedded: true, subset: true },
      { name: "Times-Roman", type: "Type 1", embedded: false, subset: false },
    ]);
  });
  it("qpdf --check : le message normal n'est pas un avertissement", () => {
    expect(
      parseCheckOutput(
        0,
        "No syntax or stream encoding errors found; the file may still contain\nerrors that qpdf cannot detect",
      ).state,
    ).toBe("saine");
    expect(parseCheckOutput(3, "WARNING: file is damaged").state).toBe("avertissements");
    expect(parseCheckOutput(2, "error: invalid xref").state).toBe("abimee");
  });
  it("contenu actif repéré (scripts, lancement, pièces jointes)", () => {
    const a = scanActiveContent('{"/OpenAction": 1, "/JS": "app.alert(1)", "/EmbeddedFiles": 2, "/Type": "/Sig"}');
    expect(hasActiveContent(a)).toBe(true);
    expect(hasActiveContent(scanActiveContent('{"/Type": "/Page"}'))).toBe(false);
  });
  it("pages séparées par saut de page", () => {
    expect(splitPages("a\fb", 3)).toEqual(["a", "b", ""]);
  });
  it("plages de pages françaises", () => {
    expect(parsePageRanges("1-3, 5, 8-fin", 9)).toEqual({ pages: [1, 2, 3, 5, 8, 9] });
    expect(parsePageRanges("1–2, 4—fin", 5)).toEqual({ pages: [1, 2, 4, 5] });
    expect("error" in parsePageRanges("12", 3)).toBe(true);
    expect("error" in parsePageRanges("abc", 3)).toBe(true);
  });
  it("Tesseract TSV : texte par ligne, confiance par mot", () => {
    const tsv = [
      "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
      "5\t1\t1\t1\t1\t1\t0\t0\t10\t10\t96\tTotal",
      "5\t1\t1\t1\t1\t2\t0\t0\t10\t10\t41\t1O,50",
      "5\t1\t1\t1\t2\t1\t0\t0\t10\t10\t90\tMerci",
    ].join("\n");
    const r = parseTesseractTsv(tsv, 1);
    expect(r.text.split("\n")).toEqual(["Total 1O,50", "Merci"]);
    expect(r.words.find((w) => w.text === "1O,50")?.conf).toBe(41);
  });
  it("positions des mots (pdftotext -bbox) et termes à caviarder", () => {
    const html = `<page width="595" height="842"><word xMin="10" yMin="20" xMax="50" yMax="30">Tomates</word><word xMin="55" yMin="20" xMax="90" yMax="30">grappe</word><word xMin="95" yMin="20" xMax="120" yMax="30">&amp;</word></page>`;
    const [p] = parseBbox(html);
    expect(p!.words.map((w) => w.text)).toEqual(["Tomates", "grappe", "&"]);
    expect(redactionHits(p!.words, ["tomates GRAPPE"]).sort()).toEqual([0, 1]);
    expect(redactionHits(p!.words, ["poireaux"])).toEqual([]);
  });
});

describe("contrôle qualité", () => {
  const pgm = (w: number, h: number, fill: (i: number) => number) => {
    const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`);
    const px = new Uint8Array(w * h).map((_, i) => fill(i));
    return new Uint8Array([...head, ...px]);
  };
  it("page blanche vs page encrée", () => {
    expect(inkRatio(pgm(10, 10, () => 255))).toBe(0);
    expect(inkRatio(pgm(10, 10, (i) => (i < 10 ? 0 : 255)))).toBeCloseTo(0.1);
    expect(inkRatio(new Uint8Array([1, 2, 3]))).toBeNull();
  });
  it("mots et montants conservés", async () => {
    expect(await wordRetention("Tomates grappe 28,20", "Tomates grappe 28,20")).toBe(1);
    expect(await wordRetention("Tomates grappe 28,20", "Tomates")).toBeLessThan(0.98);
    expect(amountsIn("Total 169,12 € et 8,82")).toEqual(expect.arrayContaining(["169,12", "8,82"]));
    expect(await missingAmounts("Total 169,12", "Total 169,21")).toEqual(["169,12"]);
  });
  it("verdict : un échec l'emporte, puis une attention", () => {
    expect(qcVerdict([{ label: "a", status: "ok", detail: "" }])).toBe("ok");
    expect(
      qcVerdict([
        { label: "a", status: "attention", detail: "" },
        { label: "b", status: "echec", detail: "" },
      ]),
    ).toBe("echec");
  });
  it("échantillon de pages : première et dernière toujours, au plus 40", () => {
    const s = samplePages(5000);
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s[0]).toBe(1);
    expect(s.at(-1)).toBe(5000);
    expect(samplePages(3)).toEqual([1, 2, 3]);
  });
});

describe("vérification des montants d'une facture lue", () => {
  it("facture juste : tout est cohérent", () => {
    const r = checkFinancialText(INVOICE);
    expect(r.verdict).toBe("ok");
    expect(r.totals).toMatchObject({ ht: "52.80", tva: "2.90", ttc: "55.70" });
    expect(r.currencies).toEqual(["EUR"]);
  });
  it("ligne fausse, total HT incohérent, échéance avant la facture : signalés, jamais corrigés en silence", () => {
    const bad = INVOICE.replace("28,20", "29,20").replace("Échéance : 11/01/2027", "Échéance : 01/12/2026");
    const r = checkFinancialText(bad);
    const by = (k: string) => r.findings.filter((x) => x.kind === k).map((x) => x.status);
    expect(by("ligne")).toContain("a_verifier");
    expect(by("total_ht")).toEqual(["incoherent"]);
    expect(by("date")).toEqual(["incoherent"]);
    expect(r.verdict).toBe("incoherent");
    // La valeur lue reste celle du document : aucune ligne réécrite.
    expect(r.findings.find((x) => x.kind === "ligne" && x.status !== "ok")?.source).toContain("29,20");
  });
  it("confusions de lecture 0/O, 1/I, 5/S, 8/B : proposées, pas appliquées", () => {
    expect(confusableNumber("1O,50")).toBe("10,50");
    expect(confusableNumber("2S,8B")).toBe("25,88");
    expect(confusableNumber("Total")).toBeNull();
    expect(confusableNumber("12")).toBeNull();
    const r = checkFinancialText(INVOICE.replace("4,10", "4,1O"));
    const c = r.findings.find((x) => x.kind === "caractere");
    expect(c?.status).toBe("a_verifier");
    expect(c?.suggestion).toBe("4,10");
  });
  it("plusieurs devises signalées", () => {
    expect(checkFinancialText(INVOICE + "\nTotal 12,00 USD").currencies.length).toBe(2);
  });
});

describe("comparaison", () => {
  it("lignes ajoutées et retirées, avec la page", async () => {
    const d = await lineDiff(["Tomates 2,35\nBeurre 10,50"], ["Tomates 2,55\nBeurre 10,50"]);
    expect(d.filter((x) => x.op === "del").map((x) => x.text)).toEqual(["Tomates 2,35"]);
    expect(d.filter((x) => x.op === "add").map((x) => x.text)).toEqual(["Tomates 2,55"]);
    expect(d.find((x) => x.op === "same")?.text).toBe("Beurre 10,50");
  });
});

describe("signatures : verdict lisible", () => {
  const base: SignatureCheck = {
    kind: "signature",
    timestamped: false,
    after: null,
    index: 0,
    signer: "Essai",
    issuer: "Essai",
    signedAt: null,
    subFilter: "adbe.pkcs7.detached",
    coversWholeDocument: true,
    bytesAfter: 0,
    digestOk: true,
    signatureOk: true,
    certificate: null,
    problem: null,
  };
  it("intacte, modifiée après, altérée", () => {
    expect(signatureVerdict(base).status).toBe("valide");
    expect(signatureVerdict({ ...base, coversWholeDocument: false, bytesAfter: 26 }).status).toBe("modifie");
    expect(signatureVerdict({ ...base, digestOk: false }).status).toBe("invalide");
    expect(signatureVerdict({ ...base, signatureOk: null, problem: "Format non pris en charge" }).status).toBe(
      "inconnu",
    );
  });
  it("pages changées depuis : nommées, retirées comprises ; rien de visible : valide", () => {
    const later = (after: SignatureCheck["after"], more: Partial<SignatureCheck> = {}) =>
      signatureVerdict({ ...base, coversWholeDocument: false, bytesAfter: 26, after, ...more });
    expect(later({ content: [2, 5, 7], marks: [], removed: 1 }).label).toBe(
      "Signature intacte, mais modifié APRÈS : contenu changé pages 2, 5 et 7, 1 page retirée",
    );
    expect(later({ content: [], marks: [3], removed: 0 }).status).toBe("complete");
    expect(later({ content: [], marks: [], removed: 0 }, { kind: "horodatage" }).label).toBe(
      "Horodatage intact, aucune page changée à l'affichage depuis",
    );
    expect(later({ content: [], marks: [], removed: 0 }, { digestOk: false }).status).toBe("invalide");
  });
});

describe("format réel des fichiers (jamais l'extension)", () => {
  const b = (...x: number[]) => new Uint8Array([...x, ...new Array(16).fill(0)]);
  it("reconnaît PDF, JPEG, PNG, WebP, ZIP", () => {
    expect(sniffFormat(new TextEncoder().encode("%PDF-1.7\n"))).toBe("pdf");
    expect(sniffFormat(b(0xff, 0xd8, 0xff))).toBe("jpeg");
    expect(sniffFormat(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("png");
    expect(sniffFormat(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(sniffFormat(b(0x50, 0x4b, 0x03, 0x04))).toBe("zip");
    expect(sniffFormat(new TextEncoder().encode("<html>"))).toBe("unknown");
    expect(isImageFormat("png")).toBe(true);
    expect(isImageFormat("pdf")).toBe(false);
  });
  it("tailles en français", () => {
    expect(frBytes(1536)).toMatch(/Ko/);
    expect(frBytes(5 * 1024 * 1024)).toMatch(/Mo/);
  });
});

describe("bureautique : format réel et contrôle (v0.665)", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it("reconnaît Word, Excel, PowerPoint, OpenDocument d'après le contenu de l'archive", () => {
    const word = zipSync({ "[Content_Types].xml": enc("<x/>"), "word/document.xml": enc("<w/>") });
    const xl = zipSync({ "[Content_Types].xml": enc("<x/>"), "xl/workbook.xml": enc("<w/>") });
    const ppt = zipSync({
      "[Content_Types].xml": enc("<x/>"),
      "ppt/slides/slide1.xml": enc("<s/>"),
      "ppt/slides/slide2.xml": enc("<s/>"),
    });
    const odt = zipSync({ mimetype: enc("application/vnd.oasis.opendocument.text"), "content.xml": enc("<c/>") });
    expect(detectOffice("x.bin", word)).toMatchObject({ family: "texte", ext: "docx", macros: false });
    expect(detectOffice("x", xl)?.family).toBe("tableur");
    expect(detectOffice("x", ppt)).toMatchObject({ family: "presentation", slides: 2 });
    expect(detectOffice("x", odt)?.ext).toBe("odt");
  });
  it("signale les macros (jamais exécutées) et refuse une archive quelconque", () => {
    const docm = zipSync({
      "[Content_Types].xml": enc("<x/>"),
      "word/document.xml": enc("<w/>"),
      "word/vbaProject.bin": enc("x"),
    });
    expect(detectOffice("f.docx", docm)).toMatchObject({ ext: "docm", macros: true });
    expect(detectOffice("f.docx", zipSync({ "a.txt": enc("a") }))).toBeNull();
  });
  it("ancien Office, RTF, texte, CSV ; binaire inconnu refusé", () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    expect(detectOffice("a.xls", ole)?.family).toBe("tableur");
    expect(detectOffice("a.bin", ole)).toBeNull();
    expect(detectOffice("a.rtf", enc("{\\rtf1 bonjour}"))?.ext).toBe("rtf");
    expect(detectOffice("a.csv", enc("a;b\n1;2"))?.family).toBe("tableur");
    expect(detectOffice("a.txt", enc("Crème brûlée 6,50 €"))?.family).toBe("texte");
    expect(detectOffice("a.txt", new Uint8Array([0x41, 0, 0x42]))).toBeNull();
    expect(isPlainText(new Uint8Array([0xff, 0xfe, 0x41]))).toBe(false);
  });
  it("séparateur CSV : point-virgule, virgule ou tabulation", () => {
    expect(csvSeparator("Produit;Prix\n")).toBe(";");
    expect(csvSeparator("Produit,Prix,TVA\n")).toBe(",");
    expect(csvSeparator("Produit\tPrix\n")).toBe("\t");
  });
  it("contrôle d'une conversion : mots et montants retrouvés, montant perdu = échec", async () => {
    expect((await contentChecks("Tomates 28,20", "Tomates 28,20", 0.98)).map((c) => c.status)).toEqual(["ok", "ok"]);
    const lost = await contentChecks("Tomates 28,20 Beurre 31,50", "Tomates 28,20 Beurre", 0.98);
    expect(lost.find((c) => c.label === "Montants conservés")?.status).toBe("echec");
    expect((await contentChecks("", "x", 0.98))[0]!.status).toBe("attention");
  });
});

describe("résultats gardés 30 minutes, pour leur seul propriétaire", () => {
  it("rangement, relecture, refus d'un autre utilisateur, jeton invalide, expiration", async () => {
    const { mkdtemp, writeFile, rm, utimes, readdir } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "pdf-resultats-"));
    const before = process.env.ALTAIR_PDF_RESULTS_DIR;
    process.env.ALTAIR_PDF_RESULTS_DIR = dir;
    try {
      const { storeResults, readResult } = await import("@/lib/pdf-engine/results");
      const src = join(dir, "a.pdf");
      await writeFile(src, "%PDF-1.7 essai");
      const owner = { organizationId: "org-1", userId: "user-1" };
      const { token, files } = await storeResults(owner, [
        {
          name: "a.pdf",
          mime: "application/pdf",
          path: src,
          checks: [{ label: "Format réel", status: "ok", detail: "PDF" }],
        },
      ]);
      expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
      expect(files[0]).toMatchObject({ name: "a.pdf", size: 14 });
      expect(files[0]!.sha256).toHaveLength(64);
      expect((await readResult(owner, token, 0))?.data.toString()).toBe("%PDF-1.7 essai");
      expect(await readResult({ ...owner, userId: "user-2" }, token, 0)).toBeNull();
      expect(await readResult({ ...owner, organizationId: "org-2" }, token, 0)).toBeNull();
      expect(await readResult(owner, token, 1)).toBeNull();
      expect(await readResult(owner, "../../etc/passwd", 0)).toBeNull();
      expect(await readResult(owner, token, -1)).toBeNull();
      // Un dossier de plus de 30 minutes est effacé au rangement suivant.
      const old = new Date(Date.now() - 31 * 60 * 1000);
      await utimes(join(dir, "altair-pdf-resultats", token), old, old);
      await storeResults(owner, [{ name: "b.pdf", mime: "application/pdf", path: src, checks: [] }]);
      expect((await readdir(join(dir, "altair-pdf-resultats"))).includes(token)).toBe(false);
    } finally {
      if (before === undefined) delete process.env.ALTAIR_PDF_RESULTS_DIR;
      else process.env.ALTAIR_PDF_RESULTS_DIR = before;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("nettoyage toutes les 5 minutes et « Effacer maintenant » (v0.681)", () => {
  it("efface ce qui a expiré sans attendre un nouvel usage, et seulement les fichiers de l'utilisateur", async () => {
    const { mkdtemp, writeFile, rm, utimes, readdir } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "pdf-nettoyage-"));
    const env = { r: process.env.ALTAIR_PDF_RESULTS_DIR, u: process.env.ALTAIR_UPLOAD_STAGING_DIR };
    process.env.ALTAIR_PDF_RESULTS_DIR = dir;
    process.env.ALTAIR_UPLOAD_STAGING_DIR = dir;
    try {
      const { storeResults, deleteOwnerResults } = await import("@/lib/pdf-engine/results");
      const { startUpload, deleteOwnerUploads } = await import("@/lib/fichiers/upload-staging");
      const { janitorPass, JANITOR_EVERY_MS } = await import("@/lib/pdf-engine/janitor");
      expect(JANITOR_EVERY_MS).toBe(5 * 60 * 1000);
      const src = join(dir, "a.pdf");
      await writeFile(src, "%PDF-1.7 essai");
      const moi = { organizationId: "org-1", userId: "user-1" };
      const autre = { organizationId: "org-1", userId: "user-2" };
      const res = join(dir, "altair-pdf-resultats");
      const dep = join(dir, "altair-fichiers");
      const one = (o: typeof moi) =>
        storeResults(o, [{ name: "a.pdf", mime: "application/pdf", path: src, checks: [] }]);
      // Passage du nettoyage : le résultat de 31 min et le dépôt de 61 min partent, les récents restent.
      const vieux = (await one(moi)).token;
      const recent = (await one(moi)).token;
      const depVieux = (await startUpload(moi, { size: 10, fileName: "a.pdf" })).uploadId;
      const depRecent = (await startUpload(moi, { size: 10, fileName: "b.pdf" })).uploadId;
      const t31 = new Date(Date.now() - 31 * 60 * 1000);
      const t61 = new Date(Date.now() - 61 * 60 * 1000);
      await utimes(join(res, vieux), t31, t31);
      await utimes(join(dep, depVieux), t61, t61);
      await janitorPass();
      expect(await readdir(res)).toEqual([recent]);
      expect(await readdir(dep)).toEqual([depRecent]);
      // « Effacer maintenant » : tout ce qui est à moi, rien de ce qui est à un autre.
      const sienResultat = (await one(autre)).token;
      const sienDepot = (await startUpload(autre, { size: 10, fileName: "c.pdf" })).uploadId;
      expect(await deleteOwnerResults(moi)).toBe(1);
      expect(await deleteOwnerUploads(moi)).toBe(1);
      expect(await readdir(res)).toEqual([sienResultat]);
      expect(await readdir(dep)).toEqual([sienDepot]);
    } finally {
      for (const [k, v] of [
        ["ALTAIR_PDF_RESULTS_DIR", env.r],
        ["ALTAIR_UPLOAD_STAGING_DIR", env.u],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("outil Modifier : ajouts vérifiés et position sur la page (v0.683)", () => {
  it("accepte les 5 sortes d'ajouts et refuse tout le reste", () => {
    const ok = [
      { t: "texte", p: 1, x: 0.1, y: 0.1, s: 12, c: "noir", v: "Bon pour accord" },
      { t: "surligner", p: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.02, c: "jaune" },
      { t: "forme", p: 2, x: 0.1, y: 0.2, w: 0.3, h: 0.1, c: "rouge", e: 2 },
      { t: "masquer", p: 2, x: 0, y: 0, w: 1, h: 0.1 },
      {
        t: "dessin",
        p: 1,
        c: "bleu",
        e: 1.5,
        pts: [
          [
            [0.1, 0.1],
            [0.2, 0.25],
          ],
        ],
      },
    ];
    expect(parseEdits(JSON.stringify(ok), 2).map((e) => e.t)).toEqual([
      "texte",
      "surligner",
      "forme",
      "masquer",
      "dessin",
    ]);
    const bad = (o: unknown, pages = 2) => expect(() => parseEdits(JSON.stringify(o), pages)).toThrow();
    bad([]);
    bad([{ ...ok[0], p: 3 }]);
    bad([{ ...ok[0], c: "#ff0000" }]);
    bad([{ ...ok[0], v: "   " }]);
    bad([{ ...ok[0], s: 500 }]);
    bad([{ ...ok[1], w: 2 }]);
    bad([{ ...ok[2], e: 99 }]);
    bad([{ t: "script", p: 1 }]);
    bad([{ ...ok[4], pts: [[[0.1, 1.5]]] }]);
    bad(Array.from({ length: EDIT_LIMITS.edits + 1 }, () => ok[3]));
    expect(() => parseEdits("pas du json", 1)).toThrow(/illisibles/);
  });
  it("convertit le haut-gauche affiché en point PDF, rotation et zone visible comprises", () => {
    const box = { x: 10, y: 20, width: 600, height: 800 };
    expect(toPdfPoint(0, 0, box, 0)).toEqual({ x: 10, y: 820 });
    expect(toPdfPoint(1, 1, box, 0)).toEqual({ x: 610, y: 20 });
    // Page tournée d'un quart : le haut affiché est le bord gauche de la page.
    expect(toPdfPoint(0, 0, box, 90)).toEqual({ x: 10, y: 20 });
    expect(toPdfPoint(1, 0, box, 90)).toEqual({ x: 10, y: 820 });
    expect(toPdfPoint(0, 0, box, 180)).toEqual({ x: 610, y: 20 });
    expect(toPdfPoint(0, 0, box, 270)).toEqual({ x: 610, y: 820 });
    expect(toPdfPoint(0, 0, box, -90)).toEqual({ x: 610, y: 820 });
    expect(shownSize(box, 90)).toEqual({ w: 800, h: 600 });
    expect(shownSize(box, 0)).toEqual({ w: 600, h: 800 });
  });
  it("lit la taille d'une page rendue en JPEG", async () => {
    const { jpegSize } = await import("@/lib/pdf-engine/preview");
    // En-tête minimal : SOI, APP0 vide, SOF0 (hauteur 1169, largeur 827).
    const b = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x91, 0x03, 0x3b, 0x03,
    ]);
    expect(jpegSize(b)).toEqual({ width: 827, height: 1169 });
    expect(() => jpegSize(new Uint8Array([0xff, 0xd8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow();
  });
});

describe("Modifier le texte : lignes, polices et encodage", () => {
  const xml = `<page number="1" position="absolute" top="0" left="0" height="1785" width="2526">
	<fontspec id="0" size="33" family="ABCDEF+PlayfairDisplay-Bold" color="#191919"/>
<text top="434" left="180" width="430" height="39" font="0"><b>Espresso &amp; Martini 12,50</b></text>
<text top="900" left="180" width="0" height="39" font="0">vertical</text>
</page>`;
  it("lit les lignes de pdftohtml (texte, police, taille, couleur) et ignore le texte vertical", () => {
    const r = parsePdftohtmlXml(xml);
    expect(r.width).toBe(842);
    expect(r.lines).toHaveLength(1);
    const l = r.lines[0]!;
    expect(l.text).toBe("Espresso & Martini 12,50");
    expect(l.font).toBe("ABCDEF+PlayfairDisplay-Bold");
    expect(l.size).toBe(11);
    expect(l.color).toBe("#191919");
    expect(l.x).toBeCloseTo(60 / 842, 4);
  });
  it("affine le cadre avec les mots de pdftotext, même sur une page tournée, et coupe aux grands espaces", () => {
    const { lines } = parsePdftohtmlXml(xml);
    const words = (mid: string) => `<page width="595.000000" height="842.000000">
<word xMin="60.000000" yMin="144.671387" xMax="114.785156" yMax="157.594238">Espresso</word>
${mid}
<word xMin="168.979492" yMin="144.671387" xMax="203.424316" yMax="157.594238">12,50</word>
<word xMin="400" yMin="10" xMax="420" yMax="20">ailleurs</word></page>`;
    const one = refineLines(
      lines,
      parseBboxWords(words(`<word xMin="118.6" yMin="144.671387" xMax="165.1" yMax="157.594238">Martini</word>`), true),
      842,
      595,
    );
    expect(one).toHaveLength(1);
    expect(one[0]!.y * 595).toBeCloseTo(144.671387, 3);
    expect((one[0]!.x + one[0]!.w) * 842).toBeCloseTo(203.424316, 3);
    // Sans « Martini », 54 points vides entre les deux mots (une icône, par exemple) : deux morceaux corrigeables.
    const two = refineLines(lines, parseBboxWords(words(""), true), 842, 595);
    expect(two.map((l) => l.text)).toEqual(["Espresso", "12,50"]);
    expect(two[1]!.x * 842).toBeCloseTo(168.979492, 3);
  });
  it("lit une table ToUnicode à l'envers (bfchar, bfrange, tableau) et refuse les ligatures", () => {
    const codes = parseToUnicode(`1 begincodespacerange <0000> <FFFF> endcodespacerange
2 beginbfchar <0003> <0020> <0024> <00E9> endbfchar
2 beginbfrange <0010> <0012> <0041> <0020> <0021> [<0031> <0032>] endbfrange
1 beginbfchar <0030> <00660069> endbfchar`);
    expect(codes.bytes).toBe(2);
    expect(encodeWith(codes, "AB C é12")).toEqual({
      hex: "0010001100030012000300240020" + "0021",
      missing: [],
      blanks: 0,
    });
    expect(encodeWith(codes, "fi3").missing).toEqual(["f", "i", "3"]);
  });
  it("noms de glyphes et familles de police", () => {
    expect(glyphChar("eacute")).toBe("é");
    expect(glyphChar("Ccedilla")).toBe("Ç");
    expect(glyphChar("uni20AC")).toBe("€");
    expect(glyphChar("zero")).toBe("0");
    expect(glyphChar("bidule")).toBeNull();
    expect(familyOf("ABCDEF+PlayfairDisplay-BoldItalic")).toBe("Playfair Display");
    expect(familyOf("Arial,Bold")).toBe("Arial");
  });
  it("retrouve les polices du document (police embarquée en sous-ensemble et police standard WinAnsi)", async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const sub = await doc.embedFont(readFileSync("public/fonts/affichage/ardoise-bold.ttf"), { subset: true });
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([400, 300]);
    page.drawText("Prix 12,50", { x: 20, y: 200, size: 12, font: sub });
    page.drawText("Café 3,00 €", { x: 20, y: 100, size: 12, font: helv });
    const loaded = await PDFDocument.load(await doc.save());
    const fonts = docFonts(loaded);
    expect(fonts.length).toBe(2);
    const embedded = fonts.find((f) => f.name !== "Helvetica")!;
    expect(embedded.codes.bytes).toBe(2);
    expect(encodeWith(embedded.codes, "Prix 12,50").missing).toEqual([]);
    expect(encodeWith(embedded.codes, "Prix 13").missing).toEqual(["3"]);
    // Chasses lues dans le PDF : la largeur du texte recodé est celle que pdf-lib a posée.
    const w = textWidth(embedded, encodeWith(embedded.codes, "Prix 12,50").hex)!;
    expect(w * 12).toBeCloseTo(sub.widthOfTextAtSize("Prix 12,50", 12), 1);
    // Police standard sans tableau de chasses dans le PDF : celles que tout lecteur connaît.
    const known = fonts.find((f) => f.name === "Helvetica")!;
    expect(textWidth(known, "41")).toBeCloseTo(helv.widthOfTextAtSize("A", 1), 3);
    expect(findDocFont(fonts, embedded.name, "Prix 12,50")).toBe(embedded);
    const std = fonts.find((f) => f.name === "Helvetica")!;
    expect(encodeWith(std.codes, "é€ 9").missing).toEqual([]);
    expect(encodeWith(std.codes, "é").hex).toBe("E9");
    const v = await fontVerdict("/tmp", fonts, embedded.name, "Prix 12,50", "Prix 10,50");
    expect(v.verdict).toEqual({ mode: "meme", police: familyOf(embedded.name) });
    expect(
      await checkTextEdit({ name: "a.pdf", bytes: new Uint8Array() }, { font: "F", original: "x", text: "  " }),
    ).toEqual({ mode: "meme", police: "F" });
  });
  it("déduit l'alignement des lignes voisines (gauche, centré, droite) et garde l'axe", () => {
    const L = (x: number, y: number, w: number, text: string) => ({
      x,
      y,
      w,
      h: 0.02,
      text,
      font: "F",
      size: 10,
      color: "#000000",
    });
    const r = alignLines([
      L(0.1, 0.1, 0.2, "Ricard"),
      L(0.1, 0.12, 0.3, "Martini Blanc / Rouge"),
      L(0.45, 0.1, 0.1, "French 75"),
      L(0.4, 0.12, 0.2, "Gin, citron, Champagne"),
      L(0.8, 0.1, 0.03, "8.5"),
      L(0.79, 0.12, 0.04, "17.5"),
      L(0.1, 0.6, 0.2, "Seule"),
    ]);
    expect(r.map((l) => l.align)).toEqual(["g", "g", "c", "c", "d", "d", "g"]);
    expect(alignShift("g", 100, 140)).toBe(0);
    expect(alignShift("c", 100, 140)).toBe(-20);
    expect(alignShift("d", 100, 80)).toBe(20);
  });
  it("lettre absente du PDF : police de remplacement, lettres en cause nommées", async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const sub = await doc.embedFont(readFileSync("public/fonts/affichage/ardoise-bold.ttf"), { subset: true });
    doc.addPage([300, 300]).drawText("Prix 12,50", { x: 20, y: 200, size: 12, font: sub });
    const fonts = docFonts(await PDFDocument.load(await doc.save()));
    const name = fonts[0]!.name;
    const v = await fontVerdict("/tmp", fonts, name, "Prix 12,50", "Prix 13,50");
    expect(v.verdict.mode).not.toBe("meme");
    expect(v.verdict).toMatchObject({ manquantes: ["3"] });
    expect(v.fallback!.file).toMatch(/\.(ttf|otf)$/);
    const inconnue = await fontVerdict("/tmp", fonts, "XYZABC+Inconnue-BoldItalic", "a", "ab");
    expect(inconnue.font).toBeNull();
    expect(inconnue.verdict).toMatchObject({ mode: expect.stringMatching(/famille|proche/), manquantes: ["a", "b"] });
  });
  it("pose texte, surlignage, dessin, cadre et masque dans une copie (l'original reste intact)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pdf-ajouts-"));
    try {
      const doc = await PDFDocument.create();
      doc.addPage([400, 300]);
      const rot = doc.addPage([300, 400]);
      rot.setRotation(degrees(90));
      const src = join(dir, "a.pdf");
      const bytes = await doc.save();
      writeFileSync(src, bytes);
      const p = { name: "a.pdf", path: src } as PreparedPdf;
      const edits = parseEdits(
        JSON.stringify([
          { t: "texte", p: 1, x: 0.1, y: 0.1, s: 12, c: "bleu", v: "Bonjour\nligne 2" },
          { t: "surligner", p: 1, x: 0.1, y: 0.3, w: 0.5, h: 0.05, c: "jaune" },
          {
            t: "dessin",
            p: 2,
            c: "rouge",
            e: 1.5,
            pts: [
              [
                [0.1, 0.1],
                [0.2, 0.2],
                [0.3, 0.1],
              ],
              [[0.5, 0.5]],
            ],
          },
          { t: "forme", p: 2, x: 0.2, y: 0.2, w: 0.3, h: 0.3, c: "vert", e: 2 },
          { t: "masquer", p: 1, x: 0.6, y: 0.6, w: 0.2, h: 0.1 },
        ]),
        2,
      );
      const { out, fontNotes } = await applyEdits(dir, p, edits);
      expect(fontNotes).toEqual([]);
      const got = await PDFDocument.load(readFileSync(out));
      expect(got.getPageCount()).toBe(2);
      expect(readFileSync(out).length).toBeGreaterThan(bytes.length);
      expect(readFileSync(src)).toEqual(Buffer.from(bytes));
      const bad = parseEdits(JSON.stringify([{ t: "texte", p: 1, x: 0.1, y: 0.1, s: 12, c: "noir", v: "నమస్తే" }]), 2);
      await expect(applyEdits(dir, p, bad)).rejects.toThrow(/caractère/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("une ligne corrigée est vérifiée comme les autres ajouts (couleur, police, cadre)", () => {
    const ok = {
      t: "remplacer",
      p: 1,
      x: 0.1,
      y: 0.2,
      w: 0.3,
      h: 0.02,
      v: " 13,50 ",
      o: "12,50",
      f: "F",
      s: 11,
      k: "#ABCDEF",
    };
    expect(parseEdits(JSON.stringify([ok]), 1)[0]).toMatchObject({ v: "13,50", k: "#abcdef" });
    expect(parseEdits(JSON.stringify([{ ...ok, v: "" }]), 1)[0]).toMatchObject({ v: "" });
    for (const bad of [{ k: "red" }, { o: "" }, { f: "" }, { w: 0 }, { s: 1 }])
      expect(() => parseEdits(JSON.stringify([{ ...ok, ...bad }]), 1)).toThrow();
  });
});

describe("entrée du moteur : refus avant tout traitement", () => {
  it("outil inconnu, trop peu ou trop de fichiers, fichier vide ou de format inconnu", async () => {
    const { runPdfTool } = await import("@/lib/pdf-engine/run");
    const { prepareFile } = await import("@/lib/pdf-engine/prepare");
    const { withWorkDir } = await import("@/lib/pdf-engine/exec");
    const owner = { organizationId: "o", userId: "u" };
    const pdf = { name: "a.pdf", bytes: new TextEncoder().encode("%PDF-1.7\n") };
    await expect(runPdfTool(owner, "inexistant", [pdf], {})).rejects.toThrow(/inconnu/);
    await expect(runPdfTool(owner, "fusionner", [pdf], {})).rejects.toThrow(/au moins 2/);
    await expect(runPdfTool(owner, "analyser", [], {})).rejects.toThrow(/Choisissez un fichier/);
    await expect(runPdfTool(owner, "comparer", [pdf, pdf, pdf], {})).rejects.toThrow(/au plus/);
    await withWorkDir(async (dir) => {
      await expect(prepareFile(dir, 0, { name: "vide.pdf", bytes: new Uint8Array() })).rejects.toThrow(/vide/);
      await expect(
        prepareFile(dir, 0, { name: "x.pdf", bytes: new TextEncoder().encode("ceci n'est pas un pdf du tout") }),
      ).rejects.toThrow(/format non reconnu/);
      const ok = await prepareFile(dir, 1, pdf);
      expect(ok).toMatchObject({ format: "pdf", size: 9 });
    });
  });
});

describe("contrôle d'une image produite et fichier de mots de passe", () => {
  it("image : format réel, lisible, dimensions ; fichier absent ou faux = échec", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const { checkImage } = await import("@/lib/pdf-engine/qc");
    const { withWorkDir, qpdfArgFile } = await import("@/lib/pdf-engine/exec");
    const { writeFile, stat, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    await withWorkDir(async (dir) => {
      const png = join(dir, "a.png");
      await writeFile(png, await createCanvas(40, 20).encode("png"));
      expect((await checkImage(png, { format: "png", width: 40, height: 20 })).map((c) => c.status)).toEqual([
        "ok",
        "ok",
        "ok",
      ]);
      expect((await checkImage(png, { format: "png", width: 41 })).at(-1)!.status).toBe("echec");
      expect((await checkImage(png, { format: "jpeg" }))[0]!.status).toBe("echec");
      expect((await checkImage(join(dir, "absent.png"), { format: "png" }))[0]!.status).toBe("echec");
      // Mot de passe : jamais sur la ligne de commande, fichier lisible par le seul serveur, retours à la ligne refusés.
      const arg = await qpdfArgFile(dir, ["--password=secret"]);
      expect(arg.startsWith("@")).toBe(true);
      expect((await stat(arg.slice(1))).mode & 0o777).toBe(0o600);
      expect(await readFile(arg.slice(1), "utf8")).toBe("--password=secret\n");
      await expect(qpdfArgFile(dir, ["--password=a\nb"])).rejects.toThrow(/retours à la ligne/);
    });
  });
});

it("OCR : un trait de tableau n'est pas du texte, un « | » écrit à la hauteur des mots le reste", () => {
  const row = (n: number, h: number, t: string) =>
    ["5", "1", "1", "1", "1", n, n * 50, "10", "40", h, "95", t].join("\t");
  const tsv = ["entête", row(1, 21, "Qté"), row(2, 35, "|"), row(3, 21, "PU"), row(4, 24, "|"), row(5, 21, "HT")];
  expect(parseTesseractTsv(tsv.join("\n"), 1).text).toBe("Qté PU | HT");
});

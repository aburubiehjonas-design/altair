import { mkdtempSync, rmSync, utimesSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFString, degrees } from "pdf-lib";
import { CANCELLED, oneJobAtATime, reportStep, withJobContext } from "@/lib/pdf-engine/exec";
import { croppedPages, fullPagePlacement, intersect, jpegOrientation, pageView } from "@/lib/pdf-engine/geometry";
import { parseOsd, parseTesseractTsv } from "@/lib/pdf-engine/helpers";
import {
  LOST_AFTER_MS,
  cancelJob,
  deleteOwnerJobs,
  readJob,
  runJob,
  sweepJobs,
  type JobView,
} from "@/lib/pdf-engine/jobs";
import { wordRetention } from "@/lib/pdf-engine/retention";
import { pageRuns } from "@/lib/pdf-engine/qc";
import { drawings, dropHiddenAppearances, layersOff } from "@/lib/pdf-engine/hidden";
import { paperLevel, turnedSize, untilt } from "@/lib/pdf-engine/ocr-variants";
import {
  distinct,
  guessHits,
  leftoverTerms,
  nearHits,
  redactionHits,
  scrubStrings,
  unturn,
} from "@/lib/pdf-engine/redact";
import { pageList } from "@/lib/pdf-engine/parse";
import { uncovered } from "@/lib/pdf-engine/ocr-unread";

const words = (s: string) => s.split(" ").map((text) => ({ text }));

describe("AltairPDF, placement sur une page tournée ou recadrée", () => {
  it("un point affiché tombe au bon endroit du PDF pour chaque rotation", async () => {
    const d = await PDFDocument.create();
    const page = d.addPage([600, 800]);
    page.setCropBox(100, 200, 400, 500);
    const corner = (rot: number) => {
      page.setRotation(degrees(rot));
      const v = pageView(page);
      const p = v.at(0, 0);
      return [v.shown.w, v.shown.h, Math.round(p.x), Math.round(p.y)];
    };
    expect(corner(0)).toEqual([400, 500, 100, 200]);
    expect(corner(90)).toEqual([500, 400, 500, 200]);
    expect(corner(180)).toEqual([400, 500, 500, 700]);
    expect(corner(270)).toEqual([500, 400, 100, 700]);
    // Rotation négative ou hors norme : ramenée à un quart de tour.
    expect(corner(-90)).toEqual([500, 400, 100, 700]);
    page.setRotation(degrees(90));
    expect(fullPagePlacement(page)).toMatchObject({ x: 500, y: 200, width: 500, height: 400 });
    expect(fullPagePlacement(page, 90)).toMatchObject({ width: 400, height: 500, rotate: degrees(180) });
  });
  it("zone visible : jamais hors de la page, et page entière si elle est absurde", () => {
    const page = { x: 0, y: 0, width: 100, height: 100 };
    expect(intersect({ x: -10, y: 50, width: 60, height: 80 }, page)).toEqual({ x: 0, y: 50, width: 50, height: 50 });
    expect(intersect({ x: 500, y: 500, width: 10, height: 10 }, page)).toEqual(page);
  });
  it("pages recadrées lues dans la sortie de pdfinfo", () => {
    const line = (n: number, k: string, b: string) => `Page    ${n} ${k}:  ${b}`;
    const out = [
      line(1, "MediaBox", "0.00 0.00 595.00 842.00"),
      line(1, "CropBox", "0.00 0.00 595.00 842.00"),
      line(2, "MediaBox", "0.00 0.00 595.00 842.00"),
      line(2, "CropBox", "28.00 28.00 567.00 814.00"),
    ].join("\n");
    expect(croppedPages(out)).toEqual([2]);
  });
  it("orientation d'une photo de téléphone, dans les deux ordres d'octets", () => {
    const exif = (order: "II" | "MM", v: number) => {
      const le = order === "II";
      const u16 = (n: number) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
      const u32 = (n: number) => (le ? [...u16(n), 0, 0] : [0, 0, ...u16(n)]);
      const tiff = [
        ...[...order].map((c) => c.charCodeAt(0)),
        ...[...u16(42), ...u32(8), ...u16(1)],
        ...[...u16(0x112), ...u16(3), ...u32(1), ...u16(v), 0, 0, ...u32(0)],
      ];
      const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
      return new Uint8Array([
        0xff,
        0xd8,
        0xff,
        0xe1,
        0,
        body.length + 2,
        ...body,
        0xff,
        0xda,
        0,
        2,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
      ]);
    };
    expect(jpegOrientation(exif("II", 6))).toBe(6);
    expect(jpegOrientation(exif("MM", 8))).toBe(8);
    expect(jpegOrientation(exif("MM", 77))).toBe(1);
    expect(jpegOrientation(new Uint8Array([1, 2, 3]))).toBe(1);
  });
  it("scan couché : tourné seulement si la lecture en est sûre", () => {
    expect(parseOsd("Rotate: 90\nOrientation confidence: 8.10\n")).toBe(90);
    expect(parseOsd("Rotate: 90\nOrientation confidence: 0.40\n")).toBe(0);
    expect(parseOsd("Too few characters")).toBe(0);
  });
  it("position des mots lus par OCR", () => {
    const row = ["5", "1", "1", "1", "1", "1", "30", "40", "50", "12", "91.4", "Beurre"].join("\t");
    expect(parseTesseractTsv(`entete\n${row}`, 3).words[0]).toMatchObject({
      text: "Beurre",
      page: 3,
      box: { x: 30, y: 40, w: 50, h: 12 },
    });
  });
});

describe("AltairPDF, caviarder", () => {
  it("retrouve un numéro quel que soit son découpage", () => {
    expect(redactionHits(words("IBAN FR76 1234 5678 9012 fin"), ["FR76123456789012"])).toEqual([1, 2, 3, 4]);
    expect(redactionHits(words("Tél 06.12.34.56.78"), ["06 12 34 56 78"])).toEqual([1]);
    expect(redactionHits(words("Tél 06 12 34 56 78 poste 4"), ["0612345678"])).toEqual([1, 2, 3, 4, 5]);
  });
  it("retrouve un mot collé à un autre, sans toucher aux mots courts voisins", () => {
    expect(redactionHits(words("M.Dupontel, rue Leroy"), ["Dupontel"])).toEqual([0]);
    expect(redactionHits(words("Ali alimente la cuisine"), ["Ali"])).toEqual([0]);
    expect(redactionHits(words("Jean Dupont et Jean Martin"), ["Jean Martin"])).toEqual([3, 4]);
  });
  it("dit quels mots restent dans un texte", () => {
    expect(leftoverTerms("Fiche de Zoé\nTotal 12", ["Zoe", "Marc"])).toEqual(["Zoe"]);
  });
  it("vide les chaînes cachées qui portent le mot, et elles seules", async () => {
    const d = await PDFDocument.create();
    d.addPage();
    const ref = d.context.register(
      d.context.obj({ A: PDFString.of("Voir Dupontel"), B: [PDFString.of("Menu"), { C: PDFString.of("DUPONTEL") }] }),
    );
    d.catalog.set(PDFName.of("Essai"), ref);
    expect(await scrubStrings(d, ["Dupontel"])).toBe(2);
    expect(String(d.context.lookup(ref))).not.toMatch(/dupontel/i);
    expect(String(d.context.lookup(ref))).toMatch(/Menu/);
  });
  it("un cadre lu sur la page redressée revient à sa place sur la page affichée", () => {
    const b = { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.25 };
    expect(unturn(b, 0)).toEqual(b);
    expect(unturn(b, 180)).toEqual({ x0: 0.7, y0: 0.75, x1: 0.9, y1: 0.8 });
    // Un quart de tour dans un sens puis dans l'autre rend le cadre de départ.
    const back = unturn(unturn(b, 90), 270);
    for (const k of ["x0", "y0", "x1", "y1"] as const) expect(back[k]).toBeCloseTo(b[k]);
  });
});

describe("AltairPDF, contrôle qualité", () => {
  it("regroupe les pages à vérifier en suites, sans doublon", () => {
    expect(pageRuns([1, 2, 3, 7, 8, 20])).toEqual([
      [1, 3],
      [7, 8],
      [20, 20],
    ]);
    expect(pageRuns([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
  it("un mot collé au numéro de page ajouté n'est pas compté comme perdu", async () => {
    expect(await wordRetention("Restaurant Exemple", "Restaurant ExemplePage 1 sur 1")).toBe(1);
    expect(await wordRetention("Exemple Exemple", "ExemplePage")).toBe(0.5);
    expect(await wordRetention("Total net", "Total")).toBe(0.5);
  });
});

describe("AltairPDF, traitements longs", () => {
  const owner = { organizationId: "org-a", userId: "u-1" };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let dir = "";
  const before = process.env.ALTAIR_PDF_RESULTS_DIR;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "travaux-"));
    process.env.ALTAIR_PDF_RESULTS_DIR = dir;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.ALTAIR_PDF_RESULTS_DIR;
    else process.env.ALTAIR_PDF_RESULTS_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  });
  const left = () => readdirSync(join(dir, "altair-pdf-travaux"));
  async function until(id: string, ok: (v: JobView<unknown>) => boolean) {
    for (let i = 0; i < 60; i++) {
      const v = await readJob(owner, id);
      if (ok(v)) return v;
      await wait(50);
    }
    throw new Error("délai dépassé");
  }

  it("court : la valeur revient tout de suite et rien ne reste sur le serveur", async () => {
    expect(await runJob(owner, async () => 12)).toEqual({ value: 12 });
    expect(left()).toEqual([]);
  });
  it("long : numéro à suivre, étape en direct, résultat à la fin, pour son propriétaire seulement", async () => {
    const r = await runJob(
      owner,
      async () => {
        reportStep("Lecture de la page 1 sur 2");
        await wait(1500);
        return "fini";
      },
      50,
    );
    const id = (r as { jobId: string }).jobId;
    expect(await until(id, (v) => v.state === "cours" && v.step.startsWith("Lecture"))).toBeTruthy();
    expect(await readJob({ ...owner, userId: "u-2" }, id)).toEqual({ state: "perdu" });
    expect(await readJob({ ...owner, organizationId: "org-b" }, id)).toEqual({ state: "perdu" });
    expect(await cancelJob({ ...owner, userId: "u-2" }, id)).toBe(false);
    expect(await until(id, (v) => v.state === "fini")).toEqual({ state: "fini", value: "fini" });
    await deleteOwnerJobs(owner);
    expect(left()).toEqual([]);
  });
  it("annuler arrête le travail à l'étape suivante", async () => {
    const r = await runJob(
      owner,
      async () => {
        try {
          for (let i = 0; i < 80; i++) {
            await oneJobAtATime(async () => undefined, "court");
            await wait(50);
          }
          return "jamais";
        } catch (e) {
          return (e as Error).message;
        }
      },
      20,
    );
    const id = (r as { jobId: string }).jobId;
    expect(await cancelJob(owner, id)).toBe(true);
    expect(await until(id, (v) => v.state === "fini")).toEqual({ state: "fini", value: CANCELLED });
  });
  it("serveur redémarré : travail perdu, dit clairement ; vieux états effacés", async () => {
    const r = await runJob(owner, () => wait(400), 10);
    const id = (r as { jobId: string }).jobId;
    expect(await readJob(owner, id, Date.now() + LOST_AFTER_MS + 1000)).toEqual({ state: "perdu" });
    expect(await readJob(owner, "../../etc/passwd")).toEqual({ state: "perdu" });
    await wait(600);
    for (const n of left()) utimesSync(join(dir, "altair-pdf-travaux", n), new Date(0), new Date(0));
    await sweepJobs();
    expect(left()).toEqual([]);
  });
  it("une file occupée par un long traitement ne bloque pas les gestes courts", async () => {
    const order: string[] = [];
    const steps: string[] = [];
    const long = oneJobAtATime(async () => {
      await wait(200);
      order.push("long");
    });
    const second = withJobContext({ onStep: (s) => steps.push(s) }, () =>
      oneJobAtATime(async () => order.push("second")),
    );
    await oneJobAtATime(async () => order.push("court"), "court");
    await Promise.all([long, second]);
    expect(order).toEqual(["court", "long", "second"]);
    expect(steps).toEqual(["En attente : un traitement avant le vôtre", "Traitement en cours"]);
  });
});

describe("caviarder : ce qui échappe à la lecture du texte (contre-audit)", () => {
  it("les confusions de lecture OCR ne font pas échapper un mot, sans toucher au texte exact", () => {
    const words = ["C0rnelia", "DUP0NTEI", "beurre"].map((text) => ({ text }));
    expect(redactionHits(words, ["Dupontel"], true)).toEqual([1]);
    expect(redactionHits(words, ["Comelia"], true)).toEqual([0]);
    expect(redactionHits(words, ["Dupontel"])).toEqual([]);
  });
  it("image incorporée et tracés repérés dans un contenu", () => {
    expect(drawings("q BI /W 10 /H 10 ID xx EI Q").inlineImage).toBe(true);
    expect(drawings("0 0 m 1 1 2 2 3 3 c 4 4 5 5 v S").curves).toBe(2);
    expect(drawings("BT (BI et ID) Tj ET")).toEqual({ inlineImage: false, curves: 0, strokes: 0 });
    expect(drawings("0 0 m 1 1 l 1 1 2 2 3 3 c 0 0 9 9 re f").strokes).toBe(3);
  });
  it("calques éteints : liste, état de base et réglage d'affichage", async () => {
    const d = await PDFDocument.create();
    const layer = (extra = {}) => d.context.register(d.context.obj({ Type: "OCG", Name: PDFString.of("L"), ...extra }));
    const [a, b, c] = [layer(), layer(), layer({ Usage: { View: { ViewState: "OFF" } } })];
    const set = (D: object) =>
      d.catalog.set(PDFName.of("OCProperties"), d.context.obj({ OCGs: [a, b, c], D } as never));
    expect(layersOff(d).size).toBe(0);
    set({ OFF: [a] });
    expect([...layersOff(d)].sort()).toEqual([a, c].map(String).sort());
    set({ BaseState: "OFF", ON: [a] });
    expect([...layersOff(d)].sort()).toEqual([b, c].map(String).sort());
  });
  it("aspect retiré des seules annotations cachées", async () => {
    const d = await PDFDocument.create();
    const note = (F: number) => d.context.obj({ Type: "Annot", Rect: [0, 0, 1, 1], F, AP: {} });
    const [hidden, shown] = [note(2), note(4)];
    d.addPage().node.set(PDFName.of("Annots"), d.context.obj([hidden, shown]));
    dropHiddenAppearances(d);
    expect(hidden.has(PDFName.of("AP"))).toBe(false);
    expect(shown.has(PDFName.of("AP"))).toBe(true);
  });
  it("cadre lu dans une image inclinée : ramené à sa place", () => {
    const size = { w: 200, h: 100 };
    expect(turnedSize(size, 90)).toEqual({ w: 101, h: 200 });
    for (const deg of [0, 90, 270, 20, -20]) {
      const t = turnedSize(size, deg);
      const middle = { x0: t.w / 2 - 1, y0: t.h / 2 - 1, x1: t.w / 2 + 1, y1: t.h / 2 + 1 };
      const b = untilt(middle, size, deg);
      expect((b.x0 + b.x1) / 2).toBeCloseTo(0.5, 5);
      expect((b.y0 + b.y1) / 2).toBeCloseTo(0.5, 5);
    }
    // Quart de tour horaire : le haut à gauche de l'image tournée était en bas à gauche.
    const b = untilt({ x0: 0, y0: 0, x1: 10, y1: 10 }, size, 90);
    expect(b.x0).toBeLessThan(0.1);
    expect(b.y1).toBeGreaterThan(0.95);
  });
  it("liste de pages et mots comptés une seule fois", () => {
    expect(pageList([3])).toBe("page 3");
    expect(pageList([3, 5, 9])).toBe("pages 3, 5 et 9");
    expect(pageList(Array.from({ length: 20 }, (_, i) => i + 1))).toMatch(/12…$/);
    const box = { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.2 };
    expect(distinct([box, { ...box, x0: 0.11 }, { ...box, y0: 0.5, y1: 0.6 }])).toBe(2);
  });
});

describe("Caviarder : écriture mal lue", () => {
  const words = (t: string) => t.split(" ").map((text) => ({ text }));
  const near = (t: string, ...terms: string[]) => nearHits(words(t), terms).map(({ from, to }) => [from, to]);
  it("un nom à une lettre près est retrouvé, même coupé en deux ; deux lettres à partir de huit", () => {
    expect(near("Reçu par M. Rupont", "Dupont")).toEqual([[3, 3]]);
    expect(near("vu Je an Dupent hier", "Jean Dupont")).toEqual([[1, 3]]);
    expect(near("Kefebvie", "Lefebvre")).toEqual([[0, 0]]);
  });
  it("jamais une lettre en plus ou en moins, un nom court, un nombre, ni le mot lui-même", () => {
    expect(near("demain matin", "Martin")).toEqual([]);
    expect(near("Paul Paol", "Paul")).toEqual([]);
    expect(near("12456 le 12/05/2027", "12345", "12/06/2027")).toEqual([]);
    expect(near("Dupont", "Dupont")).toEqual([]);
  });
  it("un mot lu sans aucune certitude : deux lettres changées, ajoutées ou perdues, une seule pour cinq lettres", () => {
    const terms = ["Lefèvre", "Dupont", "Simon", "Paul", "FR7612"];
    expect(guessHits("Aefèvne", terms)).toEqual(["Lefèvre"]);
    expect(guessHits("Lefène", terms)).toEqual(["Lefèvre"]);
    expect(["“Pont", "Rupon", "upon"].map((w) => guessHits(w, terms))).toEqual([["Dupont"], ["Dupont"], ["Dupont"]]);
    expect(guessHits("sion", terms)).toEqual(["Simon"]);
    expect(["son", "Poul", "FR7613", "po", "Aevne", "x".repeat(5000)].flatMap((w) => guessHits(w, terms))).toEqual([]);
  });
  it("un mot mal lu n'est désigné que si aucune lecture ne l'a su au même endroit", () => {
    const [a, b] = [
      { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.2 },
      { x0: 0.6, y0: 0.6, x1: 0.8, y1: 0.7 },
    ];
    expect(uncovered([a, b], [{ x0: 0, y0: 0, x1: 0.5, y1: 0.5 }])).toEqual([b]);
  });
});

describe("papier d'un scan", () => {
  const page = (paint: (i: number) => number) => Uint8Array.from({ length: 200 * 200 }, (_, i) => paint(i));
  it("une écriture pâle est vue sur du papier blanc comme sur du papier gris", () => {
    expect(
      paperLevel(
        page((i) => (i % 50 === 0 ? 215 : 255)),
        200,
      ),
    ).toEqual({ paper: 255, ink: 225, grainy: false });
    const gray = paperLevel(
      page((i) => (i % 50 === 0 ? 170 : 205)),
      200,
    );
    expect(gray).toEqual({ paper: 205, ink: 175, grainy: false });
  });
  it("le grain du papier n'est pas pris pour de l'encre", () => {
    const grain = paperLevel(
      page((i) => 215 + ((i * 7919) % 41)),
      200,
    );
    expect(grain.grainy).toBe(true);
    expect(grain.ink).toBeLessThan(215);
    expect(grain.ink).toBeGreaterThan(120);
  });
  it("une photo sombre sur une moitié de la page ne cache pas le papier", () => {
    expect(
      paperLevel(
        page((i) => (i < 20_000 ? 40 : 250)),
        200,
      ).ink,
    ).toBe(220);
  });
});

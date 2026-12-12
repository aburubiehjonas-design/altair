import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import fontkit from "@pdf-lib/fontkit";
import { PDFDict, PDFDocument, PDFName, PDFOperator, PDFOperatorNames, StandardFonts, popGraphicsState, pushGraphicsState, rgb } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import {
  MenuCardError, archiveMenuCard, duplicateMenuCard, exportMenuCardPdf, getMenuCard, listMenuCards, menuCardFont, menuCardFontStacks, menuCardPageImage, saveMenuCard, siblingCards, uploadMenuCard,
  menuCardQrSheet, publicMenuCard, publicMenuCardPage, setMenuCardOnline, setMenuCardSoldOut,
} from "@/lib/services/menu-cards";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { applyCardChat } from "@/lib/carte/chat";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : une carte d'exemple fabriquée ici.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

async function sampleCard(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  const bold = await d.embedFont(StandardFonts.TimesRomanBold), reg = await d.embedFont(StandardFonts.TimesRoman), it = await d.embedFont(StandardFonts.HelveticaOblique);
  p.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(0.97, 0.94, 0.88) });
  p.drawText("LA CARTE", { x: 220, y: 760, size: 36, font: bold, color: rgb(0.35, 0.1, 0.1) });
  const rows = [["Velouté de potimarron", "9,50 €"], ["Œuf parfait, champignons", "11 €"], ["Terrine maison", "10,50 €"]];
  rows.forEach(([n, pr], i) => {
    p.drawText(n!, { x: 70, y: 655 - i * 28, size: 13, font: reg, color: rgb(0.15, 0.1, 0.1) });
    p.drawText(pr!, { x: 520 - bold.widthOfTextAtSize(pr!, 13), y: 655 - i * 28, size: 13, font: bold, color: rgb(0.15, 0.1, 0.1) });
  });
  p.drawText("Prix nets, service compris", { x: 210, y: 60, size: 10, font: it, color: rgb(0.4, 0.4, 0.4) });
  return d.save();
}

/** Carte avec un fondu (groupe de transparence), comme les ombres et calques exportés par Canva : son rendu
 * demande des toiles intermédiaires, que pdf.js ne trouvait pas avant la v0.278 (dépôt en erreur). */
async function fadedCard(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 300]);
  const font = await d.embedFont(StandardFonts.Helvetica);
  const gs = d.context.obj({ Type: "ExtGState", ca: 0.5, CA: 0.5 });
  const form = d.context.stream("/GS1 gs 0.2 0.5 0.3 rg 20 20 200 100 re f", {
    Type: "XObject", Subtype: "Form", BBox: [0, 0, 400, 300], Group: { S: "Transparency", I: true, K: false }, Resources: { ExtGState: { GS1: gs } },
  });
  p.node.setXObject(PDFName.of("Fondu"), d.context.register(form));
  p.pushOperators(pushGraphicsState(), PDFOperator.of(PDFOperatorNames.DrawObject, [PDFName.of("Fondu")]), popGraphicsState());
  p.drawText("Cocktail maison", { x: 40, y: 200, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
  p.drawText("12 €", { x: 300, y: 200, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
  return d.save();
}

/** Carte dans une police embarquée (Cormorant, licence OFL), comme les exports Canva. */
async function ownFontCard(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.registerFontkit(fontkit);
  const font = await d.embedFont(readFileSync("public/fonts/affichage/elegante-regular.ttf"), { subset: false });
  const p = d.addPage([400, 300]);
  p.drawText("Tartare de boeuf", { x: 40, y: 200, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
  p.drawText("14", { x: 320, y: 200, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
  return d.save();
}

async function scannedCard(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([595, 842]).drawRectangle({ x: 50, y: 50, width: 400, height: 600, color: rgb(0.2, 0.2, 0.2) });
  return d.save();
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cartes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Cartes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test", city: "Paris" })).id;
});
afterAll(async () => { await pool.end(); });

describe("ma carte", () => {
  let id: string;
  it("dépôt : pages en image, textes lus avec police, couleurs et colonne de prix calée à droite", async () => {
    id = await uploadMenuCard(A.ctx, { establishmentId: est, fileName: "carte.pdf", bytes: await sampleCard(), season: "hiver" });
    const c = await getMenuCard(as("viewer"), id);
    expect(c).toMatchObject({ title: "Carte hiver", season: "hiver", fileName: "carte.pdf", edits: {} });
    expect(c.pages).toHaveLength(1);
    expect(c.pages[0]).toMatchObject({ n: 1, w: 595, h: 842, ox: 0, top: 842 });
    const texts = c.items.map((i) => i.text);
    expect(texts).toEqual(expect.arrayContaining(["LA CARTE", "Velouté de potimarron", "9,50 €", "11 €", "10,50 €", "Prix nets, service compris"]));
    const title = c.items.find((i) => i.text === "LA CARTE")!;
    expect(title.font).toMatchObject({ serif: true, bold: true, italic: false });
    expect(title.size).toBeCloseTo(36, 0);
    expect(title.bg).toMatch(/^#f[5-9a-f]/); // fond crème lu sous le texte
    expect(c.items.find((i) => i.text === "Prix nets, service compris")!.font).toMatchObject({ serif: false, bold: false, italic: true });
    expect(c.items.filter((i) => i.align === "right").map((i) => i.text)).toEqual(["9,50 €", "11 €", "10,50 €"]);
    const png = await menuCardPageImage(as("viewer"), id, 1);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    await expect(menuCardPageImage(A.ctx, id, 2)).rejects.toThrow(MenuCardError);
  });

  it("refus : pas un PDF, PDF sans texte (carte scannée), droits", async () => {
    await expect(uploadMenuCard(A.ctx, { establishmentId: est, fileName: "x.pdf", bytes: new TextEncoder().encode("bonjour") })).rejects.toThrow(/pas un PDF/);
    await expect(uploadMenuCard(A.ctx, { establishmentId: est, fileName: "scan.pdf", bytes: await scannedCard() })).rejects.toThrow(/scannée/);
    await expect(uploadMenuCard(as("viewer"), { establishmentId: est, fileName: "carte.pdf", bytes: await sampleCard() })).rejects.toThrow(PermissionDeniedError);
    await expect(uploadMenuCard(A.ctx, { establishmentId: est, fileName: "carte.pdf", bytes: await sampleCard(), season: "mousson" })).rejects.toThrow(/Saison/);
  });

  it("modification : textes changés gardés, inchangés retirés, saisie contrôlée", async () => {
    const c = await getMenuCard(A.ctx, id);
    const soup = c.items.find((i) => i.text === "Velouté de potimarron")!;
    const price = c.items.find((i) => i.text === "9,50 €")!;
    await saveMenuCard(A.ctx, id, { edits: { [soup.id]: "Soupe à l'oignon gratinée", [price.id]: "10,50 €", [c.items[0]!.id]: c.items[0]!.text }, title: "Carte d'hiver 2026" });
    const d = await getMenuCard(A.ctx, id);
    expect(d.edits).toEqual({ [soup.id]: "Soupe à l'oignon gratinée", [price.id]: "10,50 €" });
    expect(d.title).toBe("Carte d'hiver 2026");
    await expect(saveMenuCard(A.ctx, id, { edits: { [soup.id]: "x".repeat(301) } })).rejects.toThrow(/300 caractères/);
    await expect(saveMenuCard(A.ctx, id, { edits: {}, season: "mousson" })).rejects.toThrow(/Saison/);
    await expect(saveMenuCard(as("viewer"), id, { edits: {} })).rejects.toThrow(PermissionDeniedError);
  });

  it("export : PDF d'origine avec les textes modifiés réécrits", async () => {
    const { bytes } = await exportMenuCardPdf(as("viewer"), id);
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    expect(pdf.numPages).toBe(1);
    const { text } = await extractText(pdf, { mergePages: true });
    expect(text).toContain("Soupe à l'oignon gratinée");
    expect(text).toContain("LA CARTE");
    expect((await PDFDocument.load(bytes)).getTitle()).toBe("Carte d'hiver 2026");
  });

  it("chat (v0.294) : plat retiré, plat ajouté, mise en page enregistrée puis exportée", async () => {
    const c = await getMenuCard(A.ctx, id);
    const pageH = Object.fromEntries(c.pages.map((p) => [p.n, p.h]));
    const r = applyCardChat(c.items, pageH, { edits: c.edits, layout: c.layout }, "Enlève l'œuf parfait et ajoute tarte fine aux pommes 12 € dans la carte");
    expect(r.replies.map((x) => x.text)).toEqual([
      "Retiré : Œuf parfait, champignons (LA CARTE, 11 €). Les plats du dessous remontent.",
      "Ajouté en fin de LA CARTE : Tarte fine aux pommes, 12,00 €, dans la même police que les autres plats.",
    ]);
    await saveMenuCard(A.ctx, id, { edits: r.state.edits, layout: r.state.layout });
    const d = await getMenuCard(A.ctx, id);
    expect(d.layout.added.map((a) => a.text)).toEqual(["Tarte fine aux pommes", "12,00 €"]);
    expect(Object.keys(d.layout.moves)).toHaveLength(2);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array((await exportMenuCardPdf(A.ctx, id)).bytes)), { mergePages: true });
    expect(text).toContain("Tarte fine aux pommes");
    expect(text).toContain("Terrine maison");
    await expect(saveMenuCard(A.ctx, id, { edits: {}, layout: { moves: {}, added: [{ ...d.layout.added[0]!, page: 9 }] } })).rejects.toThrow();
    await expect(saveMenuCard(A.ctx, id, { edits: {}, layout: { moves: {}, added: [{ ...d.layout.added[0]!, id: "p1-3" }] } })).rejects.toThrow(/invalide/);
    // La version d'été copie aussi la mise en page ; puis on revient à la carte de départ.
    await saveMenuCard(A.ctx, id, { edits: c.edits, layout: c.layout });
  });

  it("version d'été copiée de la carte d'hiver, sur le même PDF d'origine", async () => {
    const ete = await duplicateMenuCard(A.ctx, id, { season: "ete" });
    const e = await getMenuCard(A.ctx, ete);
    const h = await getMenuCard(A.ctx, id);
    expect(e).toMatchObject({ title: "Carte été", season: "ete", sourceId: h.sourceId, edits: h.edits });
    expect((await siblingCards(A.ctx, h.sourceId)).map((v) => v.id)).toEqual([id, ete]);
    expect((await listMenuCards(A.ctx, [est])).map((r) => r.id).sort()).toEqual([id, ete].sort());
    await archiveMenuCard(A.ctx, ete);
    await expect(getMenuCard(A.ctx, ete)).rejects.toThrow(MenuCardError);
    expect((await listMenuCards(A.ctx, [est])).map((r) => r.id)).toEqual([id]);
  });

  it("carte en ligne (v0.379) : jeton public, page en image, QR à imprimer, plats épuisés du jour, retrait", async () => {
    const card = await uploadMenuCard(A.ctx, { establishmentId: est, fileName: "carte.pdf", bytes: await sampleCard() });
    await expect(publicMenuCard("x".repeat(24))).resolves.toBeNull();
    await expect(menuCardQrSheet(A.ctx, card)).rejects.toThrow(/en ligne/);
    await expect(setMenuCardOnline(as("viewer"), card, true)).rejects.toThrow(PermissionDeniedError);
    await expect(setMenuCardOnline(B.ctx, card, true)).rejects.toThrow(MenuCardError);
    const token = (await setMenuCardOnline(A.ctx, card, true))!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(await setMenuCardOnline(A.ctx, card, true)).toBe(token); // déjà en ligne : même QR code
    const soup = (await getMenuCard(A.ctx, card)).items.find((i) => i.text === "Velouté de potimarron")!;
    const price = (await getMenuCard(A.ctx, card)).items.find((i) => i.text === "9,50 €")!;
    await saveMenuCard(A.ctx, card, { edits: { [soup.id]: "Velouté de châtaigne" } });
    const pub = (await publicMenuCard(token))!;
    expect(pub).toMatchObject({ title: "Ma carte", establishmentName: "Le Bistrot Test", soldOut: [], edits: { [soup.id]: "Velouté de châtaigne" }, allergenToken: null });
    const img = (await publicMenuCardPage(token, 1))!;
    expect(img.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff])); // JPEG
    expect(await publicMenuCardPage(token, 2)).toBeNull();
    const qr = await menuCardQrSheet(A.ctx, card);
    expect(Buffer.from(qr.subarray(0, 5)).toString()).toBe("%PDF-");
    expect((await extractText(await getDocumentProxy(qr), { mergePages: true })).text).toMatch(/Notre carte/);
    await expect(setMenuCardSoldOut(A.ctx, card, price.id, true)).rejects.toThrow(/nom du plat/);
    await expect(setMenuCardSoldOut(A.ctx, card, "p1-99999", true)).rejects.toThrow(MenuCardError);
    expect(await setMenuCardSoldOut(A.ctx, card, soup.id, true)).toEqual([soup.id]);
    expect((await publicMenuCard(token))!.soldOut).toEqual([soup.id]);
    expect((await listMenuCards(A.ctx, [est])).find((r) => r.id === card)).toMatchObject({ publicToken: token, soldOut: [soup.id] });
    expect(await setMenuCardSoldOut(A.ctx, card, soup.id, false)).toEqual([]);
    expect(await setMenuCardOnline(A.ctx, card, false)).toBeNull();
    await expect(publicMenuCard(token)).resolves.toBeNull();
    await expect(publicMenuCardPage(token, 1)).resolves.toBeNull();
    const again = (await setMenuCardOnline(A.ctx, card, true))!;
    expect(again).not.toBe(token); // nouveau QR code
    await archiveMenuCard(A.ctx, card);
    await expect(publicMenuCard(again)).resolves.toBeNull();
    const audit = await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.entityId, card));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["menu_card.online", "menu_card.offline", "menu_card.sold_out", "menu_card.back_in_stock"]));
  });

  it("isolation : une autre organisation ne voit ni la carte, ni ses pages, ni son PDF", async () => {
    await expect(getMenuCard(B.ctx, id)).rejects.toThrow(MenuCardError);
    await expect(menuCardPageImage(B.ctx, id, 1)).rejects.toThrow(MenuCardError);
    await expect(exportMenuCardPdf(B.ctx, id)).rejects.toThrow(MenuCardError);
    await expect(saveMenuCard(B.ctx, id, { edits: {} })).rejects.toThrow(MenuCardError);
    await expect(listMenuCards(B.ctx, [est])).rejects.toThrow();
    const audits = await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["menu_card.upload", "menu_card.update", "menu_card.duplicate", "menu_card.archive"]));
  });

  it("carte avec fondus et ombres (groupe de transparence) : lue sans erreur", async () => {
    const fid = await uploadMenuCard(A.ctx, { establishmentId: est, fileName: "fondu.pdf", bytes: await fadedCard() });
    const c = await getMenuCard(A.ctx, fid);
    expect(c.items.map((i) => i.text)).toEqual(expect.arrayContaining(["Cocktail maison", "12 €"]));
    expect((await menuCardPageImage(A.ctx, fid, 1))?.length).toBeGreaterThan(1000);
  });

  it("police d'origine (v0.312) : retenue au dépôt, servie à l'éditeur, reprise dans le PDF ; Annuler sans perte", async () => {
    const oid = await uploadMenuCard(A.ctx, { establishmentId: est, fileName: "police.pdf", bytes: await ownFontCard() });
    const c = await getMenuCard(A.ctx, oid);
    const dish = c.items.find((i) => i.text === "Tartare de boeuf")!;
    expect(dish.font.ref).toMatch(/Cormorant/);
    const stacks = await menuCardFontStacks(A.ctx, c);
    expect(stacks[dish.font.ref!]?.[0]).toMatch(/Cormorant/);
    const ttf = await menuCardFont(as("viewer"), oid, stacks[dish.font.ref!]![0]!);
    expect(Buffer.from(ttf.subarray(0, 4)).toString("hex")).toBe("00010000");
    await expect(menuCardFont(B.ctx, oid, dish.font.ref!)).rejects.toThrow(MenuCardError);
    await expect(menuCardFont(A.ctx, oid, "Inconnue")).rejects.toThrow(MenuCardError);

    // Caractères présents dans la police d'origine : le texte modifié y est écrit (une police Cormorant de plus).
    await saveMenuCard(A.ctx, oid, { edits: { [dish.id]: "Tarte de boeuf" } });
    let out = (await exportMenuCardPdf(A.ctx, oid)).bytes;
    const outDoc = await PDFDocument.load(out);
    const bases = outDoc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFDict && o.get(PDFName.of("Subtype"))?.toString() === "/Type0" ? [String(o.get(PDFName.of("BaseFont")))] : []));
    expect(bases.filter((b) => b.includes("Cormorant"))).toHaveLength(2); // l'originale + le texte réécrit
    expect(bases.some((b) => /Helvetica|Times/.test(b))).toBe(false);
    expect((await extractText(await getDocumentProxy(new Uint8Array(out)), { mergePages: true })).text).toMatch(/Tarte\s*de\s*boeuf/);
    await saveMenuCard(A.ctx, oid, { edits: { [dish.id]: "Tartare de veau" } });
    out = (await exportMenuCardPdf(A.ctx, oid)).bytes;
    expect((await extractText(await getDocumentProxy(new Uint8Array(out)), { mergePages: true })).text).toContain("Tartare de veau");

    // Carte déposée avant la v0.312 (polices non retenues) : relues dans le PDF d'origine à la première ouverture.
    const S = schema.menuCardSources;
    await db.update(S).set({ items: c.items.map((i) => ({ ...i, font: { serif: i.font.serif, bold: i.font.bold, italic: i.font.italic } })) as unknown as Record<string, unknown>[] }).where(eq(S.id, c.sourceId));
    const again = await getMenuCard(A.ctx, oid);
    expect(again.items.find((i) => i.id === dish.id)!.font.ref).toBe(dish.font.ref);
    const [row] = await db.select({ items: S.items }).from(S).where(eq(S.id, c.sourceId));
    expect(JSON.stringify(row!.items)).toContain(dish.font.ref!);
  });
});

/** v0.897 (audit 360°, chantier 05) : rappels, préavis gardé, modification, archives, versions, lecture, recherche. Données fictives. */
import { afterAll, beforeAll, describe, expect, it, vi, onTestFinished } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import {
  depositPiece,
  documentExtras,
  editDocument,
  setDocumentDates,
} from "@/lib/services/administratif/administratif-documents";
import { pdfDePhotos } from "@/lib/web/photos-pdf";
import { ocrAvailable } from "@/lib/ocr/tesseract";
import { readDeposit } from "@/lib/services/administratif/administratif-lecture";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { runDocumentReminders } from "@/lib/services/administratif/administratif-rappels";
import { groupPapers } from "@/lib/services/administratif/administratif-ensemble";
import { renderPdf } from "@/lib/documents/pdf";
import {
  documentsContaining,
  indexDocumentContents,
  wordsInDocuments,
} from "@/lib/services/administratif/administratif-contenu";
import { purchaseTotals } from "@/lib/services/administratif/administratif-achats";
import { adminDossier, printableDossier } from "@/lib/services/administratif/administratif-dossier";
import { controlByCode } from "@/lib/administratif/catalogue";
import { collectStream, zipStream } from "@/lib/files/zip";
import { createEmployee } from "@/lib/services/team/team";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { pdfText } from "@/lib/business-docs/date-detect";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { unzipSync, strFromU8 } from "fflate";
import { globalSearch } from "@/lib/services/core/search";
import { getDocument, readDocumentFile } from "@/lib/services/finance/business-docs-lecture";
import { setDocumentArchived } from "@/lib/services/finance/business-docs";
import { repondre } from "@/lib/services/steering/ialtair";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { accesArrete, abimer, makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

const NOW = new Date("2026-12-23T10:00:00Z"),
  T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const pdf = (tag: string) => ({ fileName: `${tag}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`) });
const deposit = (piece: string, tag: string, more: Partial<Parameters<typeof depositPiece>[1]> = {}) =>
  depositPiece(A.ctx, { establishmentId: est, piece, ...more }, pdf(tag));
const place = async (t: typeof A, name: string) =>
  (
    await createEstablishment(t.ctx, {
      companyId: (await createCompany(t.ctx, { legalName: `${name} SAS` })).id,
      name,
    })
  ).id;
const bell = (org: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.organizationId, org), eq(schema.notifications.kind, "document_echeance")));
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rappels");
  B = await makeTenant("RappelsVoisin");
  est = await place(A, "Bistrot Rappels");
  estB = await place(B, "Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("rappels d'échéance", () => {
  it("une fois par étape et par date, regroupés, jamais la nuit ni chez le voisin", async () => {
    const { id } = await deposit("bail", "bail", { expiresOn: "2027-01-10" });
    expect(await runDocumentReminders(NOW, { hour: 5 })).toEqual({ establishments: 0, reminders: 0 });
    // Accès arrêté : rien n'est contrôlé, et le jour n'est pas compté comme déjà fait à la réouverture (C16-169).
    await accesArrete(A.ctx.organizationId, true);
    expect(await runDocumentReminders(NOW, { hour: 10 })).toEqual({ establishments: 0, reminders: 0 });
    await accesArrete(A.ctx.organizationId, false);
    expect(await runDocumentReminders(NOW, { hour: 10 })).toEqual({ establishments: 1, reminders: 1 });
    expect(await runDocumentReminders(NOW, { hour: 11 })).toEqual({ establishments: 0, reminders: 0 });
    const [n] = await bell(A.ctx.organizationId);
    expect(n).toMatchObject({
      title: "Bail commercial : expire le 10/01/2027",
      href: `/administratif/documents?e=${est}&doc=${id}`,
    });
    expect(await bell(B.ctx.organizationId)).toHaveLength(0);
    // Étape suivante (7 jours), puis date passée.
    expect((await runDocumentReminders(new Date("2027-01-05T10:00:00Z"))).reminders).toBe(1);
    expect((await runDocumentReminders(new Date("2027-01-12T10:00:00Z"))).reminders).toBe(1);
    expect((await runDocumentReminders(new Date("2027-01-13T10:00:00Z"))).reminders).toBe(0);
    // Une date corrigée relance les rappels ; un document archivé se tait.
    await setDocumentDates(A.ctx, id, { expiresOn: "2027-01-15" });
    expect((await runDocumentReminders(NOW)).reminders).toBe(1);
    await setDocumentDates(A.ctx, id, { expiresOn: "2027-01-16" });
    await setDocumentArchived(A.ctx, id, true);
    expect((await runDocumentReminders(NOW)).reminders).toBe(0);
  });

  it("papier renouvelé, ou étape suivante : l'ancien rappel n'est plus « non lu » (C16-129)", async () => {
    const { id } = await deposit("enseigne", "renouvele", { expiresOn: "2027-01-12" });
    const unread = async () =>
      (await bell(A.ctx.organizationId)).filter((n) => n.href!.includes(`doc=${id}`) && !n.readAt).map((n) => n.title);
    await runDocumentReminders(NOW);
    expect(await unread()).toHaveLength(1);
    await runDocumentReminders(new Date("2027-01-07T10:00:00Z"));
    expect(await unread()).toHaveLength(1);
    await runDocumentReminders(new Date("2027-01-08T10:00:00Z"), { hour: 3 });
    expect(await unread()).toHaveLength(1);
    await setDocumentDates(A.ctx, id, { expiresOn: "2028-01-12" });
    await runDocumentReminders(new Date("2027-01-08T10:00:00Z"), { hour: 3 });
    expect(await unread()).toEqual([]);
    expect((await bell(A.ctx.organizationId)).length).toBeGreaterThan(1);
  });

  it("nouveau rappel groupé : il dit tout ce qui reste et remplace le précédent (CA16-03)", async () => {
    const C = await makeTenant("Rappels groupés");
    const bis = await place(C, "Bistrot Groupés");
    const papier = (title: string, expiresOn: string) =>
      depositPiece(C.ctx, { establishmentId: bis, piece: "autre", title, expiresOn }, pdf(title));
    const unread = async () => (await bell(C.org.id)).filter((n) => !n.readAt);
    await papier("Alpha", "2027-01-10");
    await papier("Bravo", "2027-01-10");
    const { id: tardif } = await papier("Charlie", "2027-01-20");
    await runDocumentReminders(NOW);
    expect(await unread()).toMatchObject([{ title: "Bistrot Groupés : 3 documents à renouveler" }]);
    // Alpha et Bravo passent ensemble à sept jours : Charlie, déjà annoncé, n'est pas perdu.
    await runDocumentReminders(new Date("2027-01-05T10:00:00Z"));
    const [two, ...others] = await unread();
    expect(others).toEqual([]);
    expect(two!.title).toBe("Bistrot Groupés : 3 documents à renouveler");
    expect(two!.body).toMatch(/^Alpha .*Bravo .*\. Toujours à faire : Charlie \(expire le 20\/01\/2027\)\.$/);
    // Un seul papier change d'étape : même règle, et la liste s'ouvre plutôt que ce papier.
    await runDocumentReminders(new Date("2027-01-14T10:00:00Z"));
    const [last, ...more] = await unread();
    expect(more).toEqual([]);
    expect(last!.href).toContain("voir=traiter");
    expect(last!.body).toContain("Charlie");
    await setDocumentDates(C.ctx, tardif, { expiresOn: "2028-01-20" });
    await runDocumentReminders(new Date("2027-01-14T11:00:00Z"));
    expect(await unread()).toHaveLength(1);
  });

  it("deux passages en même temps : un seul envoi", async () => {
    await deposit("kbis", "kbis-double", { expiresOn: "2026-12-28" });
    const before = (await bell(A.ctx.organizationId)).length;
    const r = await Promise.all([runDocumentReminders(NOW), runDocumentReminders(NOW)]);
    expect(r[0].reminders + r[1].reminders).toBe(1);
    expect((await bell(A.ctx.organizationId)).length).toBe(before + 1);
  });

  it("organisation de démonstration ou suspendue : rien", async () => {
    await depositPiece(B.ctx, { establishmentId: estB, piece: "bail", expiresOn: "2026-12-30" }, pdf("b"));
    const set = (v: { isDemo?: boolean; suspendedAt?: Date | null }) =>
      db.update(schema.organizations).set(v).where(eq(schema.organizations.id, B.ctx.organizationId));
    await set({ isDemo: true });
    expect((await runDocumentReminders(NOW)).reminders).toBe(0);
    await set({ isDemo: false, suspendedAt: new Date() });
    expect((await runDocumentReminders(NOW)).reminders).toBe(0);
    await set({ suspendedAt: null });
    expect((await runDocumentReminders(NOW)).reminders).toBe(1);
  });

  it("sujet coupé par tous : rien n'est noté, un seul essai par jour, le rappel part une fois rallumé (C16-127, C16-128)", async () => {
    await depositPiece(B.ctx, { establishmentId: estB, piece: "kbis", expiresOn: "2026-12-30" }, pdf("muet"));
    const set = async (enabled: boolean) => {
      for (const channel of ["in_app", "email", "push"] as const)
        await setPreference(B.ctx, { category: "papiers", channel, enabled });
    };
    await set(false);
    const lines = async () =>
      (
        await db
          .select()
          .from(schema.notificationDeliveries)
          .where(eq(schema.notificationDeliveries.organizationId, B.ctx.organizationId))
      ).length;
    expect((await runDocumentReminders(NOW)).reminders).toBe(0);
    const once = await lines();
    await runDocumentReminders(NOW);
    expect(await lines()).toBe(once);
    await set(true);
    expect((await runDocumentReminders(new Date("2026-12-24T10:00:00Z"))).reminders).toBeGreaterThan(0);
  });
});

describe("modifier un document", () => {
  it("le préavis survit à un remplacement et à une correction de dates ; il tombe s'il devient impossible", async () => {
    const { id } = await deposit("assur", "assur-1", { expiresOn: "2097-12-31" });
    await editDocument(A.ctx, id, {
      title: "Multirisque Démo",
      party: "Assureur Démo",
      reference: "AB-12",
      expiresOn: "2097-12-31",
      noticeOn: "2097-10-31",
      reminderDays: "",
      annualCost: "1 250,50",
      notes: "Note",
    });
    await setDocumentDates(A.ctx, id, { expiresOn: "2098-01-15" });
    expect((await getDocument(A.ctx, id, T)).noticeOn).toBe("2097-10-31");
    await deposit("assur", "assur-2", { expiresOn: "2098-02-15", mode: "remplacer" });
    expect(await getDocument(A.ctx, id, T)).toMatchObject({
      noticeOn: "2097-10-31",
      title: "Multirisque Démo",
      party: "Assureur Démo",
      reminderDays: 60,
    });
    const extra = (await documentExtras(A.ctx, est)).get(id)!;
    expect(extra).toMatchObject({ annualCost: "1250.50", notes: "Note" });
    expect(extra.versions.map((v) => v.fileName)).toEqual(["assur-1.pdf"]);
    const old = await readDocumentFile(A.ctx, id, { versionId: extra.versions[0]!.id });
    expect(old.fileName).toBe("assur-1.pdf");
    await setDocumentDates(A.ctx, id, { expiresOn: "2097-06-01" });
    expect((await getDocument(A.ctx, id, T)).noticeOn).toBeNull();
  });
  it("contrat renouvelé : le préavis déjà passé de l'ancien contrat ne reste pas (C05-080)", async () => {
    const { id } = await deposit("sacem", "sacem-1", { expiresOn: "2025-12-31" });
    const edit = (noticeOn: string) =>
      editDocument(A.ctx, id, { title: "Contrat Sacem", expiresOn: "2025-12-31", noticeOn, reminderDays: 30 });
    await edit("2025-09-30");
    // Même échéance, fichier mieux scanné : rien ne change.
    const same = await deposit("sacem", "sacem-2", { expiresOn: "2025-12-31", mode: "remplacer" });
    expect(same.noticeEnded).toBe(false);
    expect((await getDocument(A.ctx, id, T)).noticeOn).toBe("2025-09-30");
    const renewed = await deposit("sacem", "sacem-3", { expiresOn: "2099-12-31", mode: "remplacer" });
    expect(renewed).toMatchObject({ id, noticeEnded: true });
    expect((await getDocument(A.ctx, id, T)).noticeOn).toBeNull();
    const p = (await adminBoard(A.ctx, est, { only: ["sacem"] })).pieces.find((x) => x.code === "sacem")!;
    expect(p.detail).not.toContain("préavis");
  });
  it("contrat reconduit sans nouveau papier : l'échéance repoussée retire le préavis passé (C05-085)", async () => {
    const { id } = await deposit("autre", "reconduit");
    const edit = (expiresOn: string, noticeOn: string) =>
      editDocument(A.ctx, id, { title: "Contrat reconduit", expiresOn, noticeOn, reminderDays: 30 });
    const notice = async () => (await getDocument(A.ctx, id, T)).noticeOn;
    expect(await edit("", "2025-09-30")).toEqual({ noticeEnded: false });
    // Première échéance saisie, puis échéance avancée : le préavis reste.
    expect(await edit("2025-12-31", "2025-09-30")).toEqual({ noticeEnded: false });
    expect(await edit("2025-12-15", "2025-09-30")).toEqual({ noticeEnded: false });
    expect(await notice()).toBe("2025-09-30");
    // Préavis corrigé en même temps : c'est lui qui compte.
    expect(await edit("2098-12-31", "2025-10-01")).toEqual({ noticeEnded: false });
    expect(await notice()).toBe("2025-10-01");
    expect(await edit("2099-12-31", "2025-10-01")).toEqual({ noticeEnded: true });
    expect(await notice()).toBeNull();
  });
  it("droits, voisin et délai hors bornes", async () => {
    const { id } = await deposit("autre", "x".repeat(140));
    expect((await getDocument(A.ctx, id, T)).title).toHaveLength(120);
    const input = { title: "Autre nom", reminderDays: 10 };
    await expect(editDocument(as("viewer"), id, input)).rejects.toThrow(PermissionDeniedError);
    await expect(editDocument(B.ctx, id, input)).rejects.toThrow("introuvable");
    await expect(editDocument(A.ctx, id, { ...input, reminderDays: 900 })).rejects.toThrow();
    await expect(documentExtras(B.ctx, est)).rejects.toThrow();
  });
});

describe("archives", () => {
  it("remettre en place, même si la pièce a été redéposée entre-temps", async () => {
    const first = await deposit("terr", "terrasse-1");
    await setDocumentArchived(A.ctx, first.id, true);
    await deposit("terr", "terrasse-2");
    await setDocumentArchived(A.ctx, first.id, false);
    const p = (await adminBoard(A.ctx, est, { only: ["terr"] })).pieces.find((x) => x.code === "terr")!;
    expect(p.docs.map((d) => d.fileName).sort()).toEqual(["terrasse-1.pdf", "terrasse-2.pdf"]);
  });
});

describe("lecture avant dépôt et recherche", () => {
  it("photo lue sur le serveur, doublon signalé, rien d'enregistré", async () => {
    const transport = process.env.ALTAIR_OCR_TRANSPORT;
    process.env.ALTAIR_OCR_TRANSPORT = "mock";
    try {
      const bytes = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        Buffer.from("ALTAIR-OCR:ATTESTATION D'ASSURANCE multirisque\nvalable jusqu'au 31/12/2027", "utf8"),
      ]);
      const file = { fileName: "IMG_0001.jpg", bytes: new Uint8Array(bytes) };
      expect(await readDeposit(A.ctx, file)).toMatchObject({
        piece: "assur",
        expiresOn: "2027-12-31",
        duplicate: null,
      });
      const { id } = await depositPiece(A.ctx, { establishmentId: est, piece: "autre", title: "Photo" }, file);
      expect((await readDeposit(A.ctx, file)).duplicate).toEqual({ id, title: "Photo" });
      expect((await readDeposit(B.ctx, file)).duplicate).toBeNull();
      // Photo incomplète (rien que son début) et fichier d'un autre format : la personne est prévenue avant de remplir (C05-118).
      expect((await readDeposit(A.ctx, file)).unreadable).toBe("abime");
      const word = { fileName: "contrat.docx", bytes: new Uint8Array(Buffer.from("PK\u0003\u0004 fictif")) };
      expect((await readDeposit(A.ctx, word)).unreadable).toBe("format");
      const { createCanvas } = await import("@napi-rs/canvas");
      const photo = { fileName: "ok.jpg", bytes: new Uint8Array(createCanvas(40, 40).toBuffer("image/jpeg")) };
      expect((await readDeposit(A.ctx, photo)).unreadable).toBeNull();
      await expect(readDeposit(as("viewer"), file)).rejects.toThrow(PermissionDeniedError);
    } finally {
      if (transport === undefined) delete process.env.ALTAIR_OCR_TRANSPORT;
      else process.env.ALTAIR_OCR_TRANSPORT = transport;
    }
  });
  it("deux dépôts au même instant : une seule ligne pour la pièce, l'autre fichier est une version (C05-031)", async () => {
    const place2 = await place(A, "Bistrot Simultané");
    const send = (tag: string) => depositPiece(A.ctx, { establishmentId: place2, piece: "bail" }, pdf(tag));
    const done = await Promise.all([send("bail-un"), send("bail-deux"), send("bail-trois")]);
    expect(new Set(done.map((d) => d.id)).size).toBe(1);
    const D = schema.businessDocuments;
    const rows = await db.select().from(D).where(eq(D.establishmentId, place2));
    expect(rows.map((r) => [r.checklistCode, r.fileVersion])).toEqual([["bail", 3]]);
  });
  it("pièce à plusieurs fichiers : celui que l'on choisit est remplacé, jamais un autre (C05-066)", async () => {
    const site = await place(A, "Bistrot Deux Assurances");
    const put = (tag: string, more = {}) =>
      depositPiece(A.ctx, { establishmentId: site, piece: "assur", expiresOn: "2027-01-31", ...more }, pdf(tag));
    const first = await put("multirisque");
    const second = await put("responsabilite", { mode: "ajouter" });
    expect(second.id).not.toBe(first.id);
    const third = await put("responsabilite-2028", {
      mode: "remplacer",
      replaceId: second.id,
      expiresOn: "2028-01-31",
    });
    expect(third.id).toBe(second.id);
    const D = schema.businessDocuments;
    const rows = await db.select().from(D).where(eq(D.establishmentId, site)).orderBy(D.createdAt);
    expect(rows.map((r) => [r.id, r.fileVersion, r.expiresOn])).toEqual([
      [first.id, 1, "2027-01-31"],
      [second.id, 2, "2028-01-31"],
    ]);
    // Archivé entre-temps, ou document d'une autre pièce : refusé, rien n'est rangé ailleurs.
    await setDocumentArchived(A.ctx, second.id, true);
    const bail = await depositPiece(A.ctx, { establishmentId: site, piece: "bail" }, pdf("bail-assur"));
    for (const replaceId of [second.id, bail.id])
      await expect(put("perdu", { mode: "remplacer", replaceId })).rejects.toThrow(/n'est plus là/);
  });
  it("suite déposée en avance : les deux papiers au dossier, plus de rappel pour l'ancien (C05-105)", async () => {
    const site = await place(A, "Bistrot Renouvelé Tôt");
    const put = (tag: string, more = {}) =>
      depositPiece(A.ctx, { establishmentId: site, piece: "assur", ...more }, pdf(tag));
    const now = new Date("2026-12-25T10:00:00Z");
    const assur = async () =>
      (await adminBoard(A.ctx, site, { only: ["assur"], now })).pieces.find((p) => p.code === "assur")!;
    const old = await put("assur-2026", { expiresOn: "2027-01-14" });
    expect(await assur()).toMatchObject({ state: "verifier", detail: "Expire le 14/01/2027" });
    const suite = { mode: "suite", replaceId: old.id };
    for (const expiresOn of [undefined, "2027-01-14"])
      await expect(put("trop-court", { ...suite, expiresOn })).rejects.toThrow(/doit être après/);
    const next = await put("assur-2027", { ...suite, expiresOn: "2028-01-14" });
    expect(next.id).not.toBe(old.id);
    const p = await assur();
    expect(p.docs.map((d) => d.expiresOn).sort()).toEqual(["2027-01-14", "2028-01-14"]);
    expect(p).toMatchObject({ state: "pret", detail: "2 fichiers, valable jusqu'au 14/01/2028" });
    const bail = await put("bail-suite", { piece: "bail" });
    await expect(put("perdu", { mode: "suite", replaceId: bail.id, expiresOn: "2029-01-14" })).rejects.toThrow(
      /n'existe plus/,
    );
  });
  it("la recherche générale ouvre le document, aussi par le nom du fichier", async () => {
    const { id } = await deposit("autre", "courrier-mairie-2026", { title: "Courrier reçu" });
    const items = (await globalSearch(A.ctx, "courrier-mairie", T)).groups.find((g) => g.key === "documents")!.items;
    expect(items.map((x) => x.href)).toEqual([`/administratif/documents?e=${est}&doc=${id}`]);
  });
});

describe("papiers de tous les restaurants", () => {
  it("le plus urgent d'abord, seulement les établissements visibles, droits vérifiés", async () => {
    const second = await place(A, "Annexe Rappels");
    await depositPiece(A.ctx, { establishmentId: second, piece: "elec", expiresOn: "2026-01-01" }, pdf("elec-vieux"));
    const rows = await groupPapers(A.ctx, { now: NOW });
    expect(rows[0]).toMatchObject({ id: second, expired: 1, first: { detail: "Expiré le 01/01/2026" } });
    expect(rows.map((r) => r.id)).not.toContain(estB);
    expect((await groupPapers({ ...A.ctx, establishmentIds: [est] }, { now: NOW })).map((r) => r.id)).toEqual([est]);
    await expect(groupPapers(as("staff"))).rejects.toThrow(PermissionDeniedError);
  });
  it("sans le module HACCP, son contrat déposé et expiré compte aussi (C05-065)", async () => {
    const O = schema.organizations;
    const [before] = await db.select({ packs: O.modulePacks }).from(O).where(eq(O.id, A.ctx.organizationId));
    await db
      .update(O)
      .set({ modulePacks: ["rh"] })
      .where(eq(O.id, A.ctx.organizationId));
    try {
      const site = await place(A, "Sans HACCP");
      await depositPiece(A.ctx, { establishmentId: site, piece: "nuis", expiresOn: "2026-01-01" }, pdf("nuis-vieux"));
      const row = (await groupPapers(A.ctx, { now: NOW })).find((r) => r.id === site)!;
      const b = await adminBoard(A.ctx, site, { now: NOW });
      expect(row).toMatchObject({ expired: 1, first: { detail: "Expiré le 01/01/2026" } });
      // Même compte que la page du restaurant, affiches et pièces RH mises à part.
      const same = [...b.pieces, ...b.others].filter((p) => p.source === "document" && p.state === "manquant");
      expect(row.expired + row.missing).toBe(same.length);
    } finally {
      await db.update(O).set({ modulePacks: before!.packs }).where(eq(O.id, A.ctx.organizationId));
    }
  });
});

describe("bulletins repris de RH", () => {
  it("sans second dépôt, seulement pour qui voit les données sensibles, tracés dans le dossier", async () => {
    const site = await place(A, "Paie Rappels");
    const period = { from: "2026-09", to: "2026-12" };
    const paie = async (ctx: AccessContext) =>
      (await adminBoard(ctx, site, { only: ["paie"], period, now: NOW })).pieces.find((p) => p.code === "paie")!;
    expect((await paie(A.ctx)).state).toBe("manquant");
    const { id } = await createEmployee(A.ctx, {
      establishmentId: site,
      team: "Salle",
      firstName: "Ana",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-09-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    const slip = (month: string) =>
      uploadEmployeeFile(A.ctx, id, {
        category: "bulletin",
        title: "Bulletin",
        period: month,
        fileName: `paie-${month}.pdf`,
        bytes: new TextEncoder().encode(`%PDF-1.4\n% paie ${month}\n`),
      });
    await slip("2026-10");
    // Septembre manque ; novembre et décembre ne sont pas encore réclamés.
    expect(await paie(A.ctx)).toMatchObject({
      state: "verifier",
      detail: "1 bulletin repris de RH, aucun pour 09/2026",
      available: true,
    });
    await slip("2026-09");
    expect(await paie(A.ctx)).toMatchObject({ state: "pret", detail: "2 bulletins repris de RH" });
    expect(await paie(as("viewer"))).toMatchObject({ state: "reserve", payslips: [], available: false });

    const out = await adminDossier(A.ctx, {
      establishmentId: site,
      control: controlByCode("libre")!,
      pieces: ["paie"],
      period,
      author: "Direction Fictive",
      now: NOW,
    });
    const files = unzipSync(await collectStream(zipStream(out.entries)));
    const names = Object.keys(files).filter((n) => n.includes("2026-"));
    expect(names).toHaveLength(2);
    expect(strFromU8(files[names[0]!]!)).toContain("% paie 2026-09");
    const log = await db
      .select()
      .from(schema.fileDownloads)
      .where(
        and(
          eq(schema.fileDownloads.organizationId, A.ctx.organizationId),
          eq(schema.fileDownloads.source, "employee_file"),
        ),
      );
    expect(log).toHaveLength(2);

    // Un bulletin que la clé n'ouvre plus : l'archive et l'impression vont au bout et le disent (C13-153).
    await abimer(and(eq(schema.employeeFiles.employeeId, id), eq(schema.employeeFiles.period, "2026-09"))!);
    const encore = async () =>
      (
        await adminDossier(A.ctx, {
          establishmentId: site,
          control: controlByCode("libre")!,
          pieces: ["paie"],
          period,
          author: "Direction Fictive",
          now: NOW,
        })
      ).entries;
    const relu = Object.keys(unzipSync(await collectStream(zipStream(await encore()))));
    expect(relu.filter((n) => n.includes("2026-09") && n.endsWith(".pdf-illisible.txt"))).toHaveLength(1);
    expect(relu.filter((n) => n.includes("2026-10") && n.endsWith(".pdf"))).toHaveLength(1);
    expect((await printableDossier(await encore(), "Test")).length).toBeGreaterThan(500);
  });
});

describe("factures reprises d'Achats", () => {
  it("une liste avec avoirs en négatif, jamais « Prêt » sans les originaux, cachée sans droit Achats", async () => {
    const site = await place(A, "Achats Rappels");
    const period = { from: "2026-11", to: "2026-12" };
    const fact = async (ctx: AccessContext) =>
      (await adminBoard(ctx, site, { only: ["fact"], period, now: NOW })).pieces.find((p) => p.code === "fact")!;
    expect((await fact(A.ctx)).state).toBe("manquant");
    const supplierId = (await createSupplier(A.ctx, { name: "Fournisseur Fictif" })).id;
    const bill = (invoiceNumber: string, invoiceDate: string, unitPriceHt: string, kind: "invoice" | "credit_note") =>
      createInvoice(A.ctx, {
        establishmentId: site,
        supplierId,
        invoiceNumber,
        invoiceDate,
        kind,
        lines: [
          {
            label: "Farine",
            category: "food",
            unit: "kg",
            quantity: "1",
            unitPriceHt,
            vatRate: "10",
            trackPrice: false,
          },
        ],
      });
    await bill("F-1", "2026-11-05", "100", "invoice");
    await bill("AV-1", "2026-12-02", "30", "credit_note");
    await bill("F-0", "2026-10-05", "999", "invoice");
    const p = await fact(A.ctx);
    expect(p).toMatchObject({
      state: "verifier",
      available: true,
      detail: "Liste de 2 factures reprise d'Achats, originaux à joindre",
    });
    expect(p.purchases.map((x) => [x.number, x.ht, x.ttc])).toEqual([
      ["F-1", "100.00", "110.00"],
      ["AV-1", "-30.00", "-33.00"],
    ]);
    expect(purchaseTotals(p.purchases)).toEqual({ ht: "70.00", vat: "7.00", ttc: "77.00" });
    expect(await fact(as("rh"))).toMatchObject({ state: "reserve", purchases: [], available: false });

    const out = await adminDossier(A.ctx, {
      establishmentId: site,
      control: controlByCode("libre")!,
      pieces: ["fact"],
      period,
      author: "Direction Fictive",
      now: NOW,
    });
    const files = unzipSync(await collectStream(zipStream(out.entries)));
    const name = Object.keys(files).find((n) => n.includes("liste-factures-achat-2026-11-01-2026-12-23.pdf"))!;
    const text = await pdfText(files[name]!);
    expect(text).toContain("AV-1");
    expect(text).not.toContain("F-0");
  });

  it("photo couchée ou à l'envers : lue droite, et l'angle est donné ; une photo droite ou sans texte n'en a pas (C05-157)", async (t) => {
    // Lecture réelle : le transport simulé ne sait pas dans quel sens est une photo.
    vi.stubEnv("ALTAIR_OCR_TRANSPORT", "");
    onTestFinished(() => void vi.unstubAllEnvs());
    if (!(await ocrAvailable())) return t.skip();
    const { createCanvas } = await import("@napi-rs/canvas");
    const photo = (deg: number, lines: string[]) => {
      const c = createCanvas(1600, 1600),
        g = c.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, 1600, 1600);
      g.translate(800, 800);
      g.rotate((deg * Math.PI) / 180);
      g.fillStyle = "#000";
      g.font = "44px sans-serif";
      lines.forEach((l, i) => g.fillText(l, -650, -500 + i * 110));
      return { fileName: "IMG_0002.jpg", bytes: new Uint8Array(c.toBuffer("image/jpeg")) };
    };
    const lines = [
      "RAPPORT DE VERIFICATION DES EXTINCTEURS",
      "Client : Restaurant Fictif, rue des Exemples",
      "Date d'intervention : 04/11/2026",
      "Nombre d'appareils verifies dans les locaux : 6",
      "Tous les appareils sont conformes",
      "Prochaine visite : 04/11/2027",
    ];
    const read = async (deg: number, l = lines) => readDeposit(A.ctx, photo(deg, l));
    expect(await read(0)).toMatchObject({ piece: "ext", issuedOn: "2026-11-04", turn: null });
    expect(await read(90)).toMatchObject({ piece: "ext", issuedOn: "2026-11-04", turn: 270 });
    expect(await read(180)).toMatchObject({ piece: "ext", expiresOn: "2027-11-04", turn: 180 });
    expect(await read(0, [])).toMatchObject({ piece: null, turn: null });
    // Les mêmes photos réunies en un PDF (C05-158).
    const scan = async (deg: number) =>
      readDeposit(A.ctx, { fileName: "scan.pdf", bytes: await pdfDePhotos([photo(deg, lines).bytes]) });
    expect(await scan(0)).toMatchObject({ piece: "ext", turn: null });
    expect(await scan(90)).toMatchObject({ piece: "ext", issuedOn: "2026-11-04", expiresOn: "2027-11-04", turn: 270 });
  }, 60_000);
});

describe("recherche dans le contenu", () => {
  const B_ = schema.businessDocuments;
  const image = (text: string) => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return new Uint8Array([...png, ...new TextEncoder().encode(`ALTAIR-OCR:${text}`)]);
  };
  it("un caractère nul dans le texte lu ne bloque ni ce document ni les suivants", async () => {
    vi.stubEnv("ALTAIR_OCR_TRANSPORT", "mock");
    try {
      const site = await place(A, "Caractère nul");
      const { id } = await depositPiece(
        A.ctx,
        { establishmentId: site, piece: "autre", title: "Mal encodé" },
        { fileName: "n.png", bytes: image("Assurance\u0000flotte") },
      );
      while (await indexDocumentContents()) {
        // Jusqu'au dernier.
      }
      expect([...(await documentsContaining(A.ctx, site, ["assurance", "flotte"]))]).toEqual([id]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("PDF et photo lus une fois, droits et établissement respectés, relus après remplacement", async () => {
    const before = process.env.ALTAIR_OCR_TRANSPORT;
    process.env.ALTAIR_OCR_TRANSPORT = "mock";
    try {
      const site = await place(A, "Contenu Rappels");
      const bytes = await renderPdf(
        [{ kind: "para", text: "Contrat de maintenance de la chambre froide négative, société Frigorifique Exemple." }],
        { title: "x", author: "x" },
      );
      const one = await depositPiece(
        A.ctx,
        { establishmentId: site, piece: "autre", title: "Papier un" },
        { fileName: "a.pdf", bytes },
      );
      const two = await depositPiece(
        A.ctx,
        { establishmentId: site, piece: "autre", title: "Papier deux" },
        { fileName: "b.png", bytes: image("Attestation de ramonage du conduit") },
      );
      while (await indexDocumentContents()) {
        // Tous les documents déposés par les tests précédents passent aussi.
      }
      const ids = async (words: string[], ctx: AccessContext = A.ctx) => [
        ...(await documentsContaining(ctx, site, words)),
      ];
      expect(await ids(["Négative", "frigorifique"])).toEqual([one.id]);
      expect(await ids(["ramonage"])).toEqual([two.id]);
      expect(await ids(["ramonage", "negative"])).toEqual([]);
      expect(await ids(["100%"])).toEqual([]);
      // « papier » est dans le nom, « ramonage » dans le fichier : la page réunit les deux (C05-081).
      const has = await wordsInDocuments(A.ctx, site, ["papier", "ramonage"]);
      expect([...has].map(([id, w]) => [id, [...w]])).toEqual([[two.id, ["ramonage"]]]);
      const mixed = (await globalSearch(A.ctx, "deux ramonage", T)).groups.flatMap((g) => g.items);
      expect(mixed.find((x) => x.id === two.id)?.detail).toContain("trouvé dans le texte du document");
      // Un seul des deux mots : jamais donné comme une réponse à la demande entière. Quand rien ne réunit
      // les deux, il n'apparaît que dans un groupe signalé « mot par mot » (C08-252).
      const apart = (await globalSearch(A.ctx, "piscine ramonage", T)).groups;
      const idsOf = (split: boolean) =>
        apart.filter((g) => Boolean(g.split) === split).flatMap((g) => g.items.map((x) => x.id));
      expect(idsOf(false)).not.toContain(two.id);
      expect(idsOf(true)).toContain(two.id);
      await editDocument(A.ctx, two.id, { title: "Papier deux", reminderDays: 30, notes: "Rangé chez Martin" });
      expect((await globalSearch(A.ctx, "martin", T)).groups.flatMap((g) => g.items.map((x) => x.id))).toContain(
        two.id,
      );
      expect(await ids(["ramonage"], as("staff"))).toEqual([]);
      await expect(documentsContaining(B.ctx, site, ["ramonage"])).rejects.toThrow();
      expect((await globalSearch(A.ctx, "ramonage", T)).groups.flatMap((g) => g.items.map((x) => x.id))).toContain(
        two.id,
      );
      // IA.LTAIR trouve le même document, dit où, et ne montre rien à qui n'a pas accès aux documents.
      const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: true };
      const demande = async (q: string, ctx: AccessContext = A.ctx) =>
        (await repondre(ctx, `${q} à Contenu Rappels`, vue, null, NOW)).blocs[0]!;
      const b = await demande("quel document parle de ramonage");
      expect(b.tableau!.lignes).toEqual([["Papier deux", "Contenu", "—"]]);
      expect(b.liens![0]!.href).toBe(`/administratif/documents?e=${site}&q=ramonage`);
      expect((await demande("cherche papier deux dans mes documents")).tableau!.lignes[0]).toEqual([
        "Papier deux",
        "Nom",
        "—",
      ]);
      expect((await demande("quel contrat mentionne une piscine")).texte).toBe(
        "Aucun document lu ne porte « piscine ».",
      );
      expect(JSON.stringify(await demande("quel document parle de ramonage", as("staff")))).not.toContain(
        "Papier deux",
      );
      // Déjà lu : rien à refaire. Devenu « restreint », ou fichier remplacé pas encore relu : ne répond plus.
      expect(await indexDocumentContents()).toBe(0);
      await db.update(B_).set({ sensitivity: "restreint" }).where(eq(B_.id, two.id));
      expect(await ids(["ramonage"])).toEqual([]);
      await db.update(B_).set({ sensitivity: "normal", fileVersion: 2 }).where(eq(B_.id, two.id));
      expect(await ids(["ramonage"])).toEqual([]);
      expect(await indexDocumentContents()).toBe(1);
      expect(await ids(["ramonage"])).toEqual([two.id]);
    } finally {
      if (before === undefined) delete process.env.ALTAIR_OCR_TRANSPORT;
      else process.env.ALTAIR_OCR_TRANSPORT = before;
    }
  });
});

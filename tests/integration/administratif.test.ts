/** v0.797 : module Administratif (documents, dossiers de contrôle, accès du contrôleur, liens avec HACCP et RH). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { CONTROLS, controlByCode } from "@/lib/administratif/catalogue";
import { collectStream, zipStream, type ZipEntry } from "@/lib/files/zip";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { adminBoard, lastMonths } from "@/lib/services/administratif/administratif-board";
import { depositPiece, setDocumentDates } from "@/lib/services/administratif/administratif-documents";
import { POST as openPiece } from "@/app/controle/pieces/route";
import { addHygieneProof } from "@/lib/services/haccp/haccp-personnel";
import {
  adminDossier,
  opensAsPdf,
  printableDossier,
  singleFile,
} from "@/lib/services/administratif/administratif-dossier";
import {
  createAdminShare,
  listAdminShares,
  publicAdminShareDossier,
  publicAdminShareView,
  revokeAdminShare,
} from "@/lib/services/administratif/administratif-share";
import { saveActivity } from "@/lib/services/administratif/administratif-activity";
import { ShareUnavailableError } from "@/lib/services/compliance/compliance-share";
import { saveMailSettings } from "@/lib/services/core/mail";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { DocError } from "@/lib/services/finance/business-docs-commun";
import { setDocumentArchived } from "@/lib/services/finance/business-docs";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { addLabDocuments, recordLabVisit } from "@/lib/services/haccp/lab-sampling";
import { createEmployee } from "@/lib/services/team/team";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const period = lastMonths(3, T);
const pdfText = async (bytes: Uint8Array) =>
  (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
const ORIGIN = "https://altair.exemple.test";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, realPdf: Uint8Array;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const unzip = async (e: AsyncIterable<ZipEntry>) => unzipSync(await collectStream(zipStream(e)));
const piece = async (code: string, ctx = A.ctx, e = est) =>
  (await adminBoard(ctx, e, { only: [code] })).pieces.find((p) => p.code === code)!;
const deposit = (code: string, tag: string, more: Partial<Parameters<typeof depositPiece>[1]> = {}, ctx = A.ctx) =>
  depositPiece(
    ctx,
    { establishmentId: est, piece: code, ...more },
    { fileName: `${tag}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`) },
  );
const share = (o: Partial<Parameters<typeof createAdminShare>[1]> = {}, ctx = A.ctx, now?: Date) =>
  createAdminShare(
    ctx,
    {
      establishmentId: est,
      control: "libre",
      pieces: ["kbis", "bail"],
      period,
      hours: 24,
      consent: false,
      authorName: "Direction Fictive",
      origin: ORIGIN,
      ...o,
    },
    now,
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Administratif");
  B = await makeTenant("AdministratifVoisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Papiers SAS" })).id,
      name: "Bistrot Papiers",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  const d = await PDFDocument.create();
  d.addPage([200, 200]);
  realPdf = await d.save();
});
afterAll(async () => {
  await pool.end();
});

describe("documents déposés", () => {
  it("dépôt, échéance, remplacement (l'ancien est gardé), ajout, archivage", async () => {
    expect((await piece("bail")).state).toBe("manquant");
    const { id } = await deposit("bail", "bail-v1", { expiresOn: "2031-02-28" });
    expect(await piece("bail")).toMatchObject({ state: "pret", detail: "Valable jusqu'au 28/02/2031" });
    const again = await deposit("bail", "bail-v2");
    expect(again.id).toBe(id);
    expect((await piece("bail")).docs).toHaveLength(1);
    expect(
      await db.select().from(schema.businessDocumentVersions).where(eq(schema.businessDocumentVersions.documentId, id)),
    ).not.toHaveLength(0);
    await setDocumentDates(A.ctx, id, { expiresOn: "2020-01-01" });
    expect((await piece("bail")).state).toBe("manquant");
    await setDocumentDates(A.ctx, id, {});
    expect((await piece("bail")).state).toBe("pret");
    // Pièce à plusieurs fichiers : les dépôts s'ajoutent.
    await deposit("fact", "facture-1");
    await deposit("fact", "facture-2");
    const third = await deposit("fact", "facture-3");
    expect((await piece("fact")).docs).toHaveLength(3);
    await setDocumentArchived(A.ctx, third.id, true);
    expect((await piece("fact")).docs).toHaveLength(2);
  });

  it("document libre, pièce inconnue, droits, voisin", async () => {
    const { id } = await deposit("autre", "courrier", { title: "Courrier de la mairie" });
    const b = await adminBoard(A.ctx, est);
    expect(b.others.map((o) => [o.code, o.label])).toEqual([[`doc:${id}`, "Courrier de la mairie"]]);
    await expect(deposit("inconnu", "x")).rejects.toThrow(DocError);
    await expect(deposit("bail", "x", {}, as("viewer"))).rejects.toThrow(PermissionDeniedError);
    await expect(adminBoard(as("staff"), est)).rejects.toThrow(PermissionDeniedError);
    await expect(adminBoard(B.ctx, est)).rejects.toThrow();
    await expect(deposit("bail", "x", { establishmentId: estB })).rejects.toThrow();
    expect((await adminBoard(B.ctx, estB)).pieces.find((p) => p.code === "bail")!.state).toBe("manquant");
  });

  it("paie et comptabilité : réservées pour un accès sans droit sur les documents sensibles, jamais « Manquant »", async () => {
    await deposit("paie", "bulletins");
    expect((await piece("paie")).state).toBe("pret");
    expect(await piece("paie", as("viewer"))).toMatchObject({ state: "reserve", docs: [], available: false });
  });
});

describe("lié à HACCP et RH : une seule source", () => {
  it("les relevés apparaissent seuls dès qu'ils sont faits dans HACCP, et n'acceptent pas de dépôt", async () => {
    expect(await piece("rel")).toMatchObject({ source: "haccp", state: "manquant" });
    await createReceptionControl(A.ctx, {
      establishmentId: est,
      supplierName: "Primeur (fictif)",
      decision: "accepte",
      lines: [{ label: "Salades", category: "viande", temperature: "3", packagingOk: true, labelOk: true }],
    });
    expect(await piece("rel")).toMatchObject({
      source: "haccp",
      state: "pret",
      detail: "1 enregistrement sur la période",
      href: `/haccp/historique?e=${est}`,
    });
    for (const code of ["rel", "pms", "hyg", "nuis", "dpae", "duerp", "affs"])
      await expect(deposit(code, "x"), code).rejects.toThrow(/se tient dans son module/);
  });

  it("sans le module HACCP, la même pièce se dépose", async () => {
    const O = schema.organizations;
    await db
      .update(O)
      .set({ modulePacks: ["achats"] })
      .where(eq(O.id, B.org.id));
    expect(await piece("pms", B.ctx, estB)).toMatchObject({ source: "document", state: "manquant" });
    await depositPiece(
      B.ctx,
      { establishmentId: estB, piece: "pms" },
      { fileName: "pms.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% pms\n") },
    );
    expect(await piece("pms", B.ctx, estB)).toMatchObject({ source: "document", state: "pret" });
  });

  it("l'équipe est lue dans RH", async () => {
    expect((await piece("dpae")).state).toBe("na");
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ana",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: `${period.from}-01`,
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    expect((await piece("dpae")).state).toBe("manquant");
    await uploadEmployeeFile(A.ctx, id, {
      category: "dpae",
      title: "Accusé",
      fileName: "dpae.pdf",
      bytes: new TextEncoder().encode("%PDF-1.4\n% dpae\n"),
    });
    expect(await piece("dpae")).toMatchObject({ source: "rh", state: "pret", detail: "1 salarié sur 1" });
  });

  it("titre de travail seulement « à vérifier » : aucune copie, donc rien à ouvrir (audit du 23/12, AD-03)", async () => {
    // Ana n'a pas de nationalité sur sa fiche : à vérifier, sans copie de titre déposée.
    expect(await piece("titres")).toMatchObject({ source: "rh", state: "verifier", available: false });
  });
});

describe("activité", () => {
  it("« non » écarte les pièces sans objet, « oui » les remet ; droits", async () => {
    const answers = { kind: "rapide", terrace: "non", alcohol: "non", music: "", cameras: "", fryer: "oui" } as const;
    await saveActivity(A.ctx, est, answers);
    const b = await adminBoard(A.ctx, est);
    expect(b.establishment.kind).toBe("rapide");
    expect(b.activity).toEqual({
      terrace: false,
      alcohol: false,
      music: null,
      cameras: null,
      fryer: true,
      hood: null,
      gas: null,
    });
    expect(b.pieces.filter((p) => p.state === "na").map((p) => p.code)).toEqual(
      expect.arrayContaining(["terr", "voirie", "licence", "permis"]),
    );
    await saveActivity(A.ctx, est, { ...answers, terrace: "oui" });
    expect((await piece("terr")).state).toBe("manquant");
    await expect(saveActivity(as("rh"), est, answers)).rejects.toThrow(PermissionDeniedError);
  });

  it("seule la réponse changée est enregistrée : celles d'un collègue restent (C05-073)", async () => {
    await saveActivity(A.ctx, est, { kind: "rapide", terrace: "oui", alcohol: "non", cameras: "non", fryer: "oui" });
    await saveActivity(A.ctx, est, { music: "oui" });
    const b = await adminBoard(A.ctx, est);
    expect(b.establishment.kind).toBe("rapide");
    expect(b.activity).toEqual({
      terrace: true,
      alcohol: false,
      music: true,
      cameras: false,
      fryer: true,
      hood: null,
      gas: null,
    });
    await saveActivity(A.ctx, est, { music: "" });
    expect((await adminBoard(A.ctx, est)).activity).toMatchObject({ terrace: true, music: null });
  });
});

describe("dossier et accès du contrôleur", () => {
  it("ZIP d'un contrôle : un répertoire par pièce, HACCP et RH compris, sommaire, audit", async () => {
    await deposit("kbis", "kbis", { issuedOn: T });
    const control = controlByCode("urssaf")!;
    const out = await adminDossier(A.ctx, {
      establishmentId: est,
      pieces: control.pieces,
      period,
      control,
      author: "D",
    });
    const z = await unzip(out.entries);
    expect(Object.keys(z).sort()).toEqual([...out.files].sort());
    expect(Object.keys(z).some((f) => f.startsWith("01 Extrait Kbis/"))).toBe(true);
    // Ce qui manque a sa propre feuille, en dernier : le sommaire remis au contrôleur n'en dit rien (C05-113).
    expect(out.files.at(-1)).toBe("99-suivi-interne-a-garder.pdf");
    const forInspector = await adminDossier(A.ctx, {
      establishmentId: est,
      pieces: control.pieces,
      period,
      control,
      author: "D",
      external: true,
    });
    expect(forInspector.files.some((f) => /suivi-interne/.test(f))).toBe(false);
    const front = await unzip(forInspector.entries);
    expect(await pdfText(z["00-sommaire.pdf"]!)).toBe(await pdfText(front["00-sommaire.pdf"]!));
    expect(await pdfText(z["99-suivi-interne-a-garder.pdf"]!)).toMatch(/ne remettez pas cette feuille/i);
    const dpae = Object.keys(z).find((f) => /DPAE/.test(f))!;
    expect(strFromU8(z[dpae]!)).toContain("dpae");
    const h = await adminDossier(A.ctx, {
      establishmentId: est,
      pieces: ["rel"],
      period,
      control: controlByCode("hygiene")!,
      author: "D",
    });
    expect(Object.keys(await unzip(h.entries)).some((f) => /registre-haccp-.*\.pdf$/.test(f))).toBe(true);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "administratif.dossier")));
    expect(audits).toHaveLength(3);
  });

  it("attestation d'hygiène en WebP, prénom abrégé : le fichier garde son extension et s'imprime (C05-083)", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const companyId = (await createCompany(A.ctx, { legalName: "Attestation SAS" })).id;
    const place = (await createEstablishment(A.ctx, { companyId, name: "Bistrot Attestation" })).id;
    const { id } = await createEmployee(A.ctx, {
      establishmentId: place,
      team: "Cuisine",
      firstName: "Lou",
      birthName: "J.Paul",
    });
    await addHygieneProof(
      A.ctx,
      { establishmentId: place, employeeId: id, proof: "formation_14h", doneOn: "2025-03-10" },
      { fileName: "photo.webp", bytes: new Uint8Array(await createCanvas(40, 20).encode("webp", 90)) },
    );
    const out = () =>
      adminDossier(A.ctx, {
        establishmentId: place,
        pieces: ["hyg"],
        period,
        control: controlByCode("hygiene")!,
        author: "D",
        bare: true,
      });
    expect(Object.keys(await unzip((await out()).entries))[0]).toMatch(/J\.Paul\.webp$/);
    expect(await singleFile((await out()).entries)).toMatchObject({ mime: "image/webp" });
  });

  it("toutes les analyses de la période sont remises, pas seulement les quatre dernières (C01-394)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Analyses SAS" });
    const place = (await createEstablishment(A.ctx, { companyId: co.id, name: "Analyses" })).id;
    const now = new Date("2026-12-20T10:00:00Z");
    await db.insert(schema.receptionControls).values({
      organizationId: A.ctx.organizationId,
      establishmentId: place,
      supplierName: "Halles",
      decision: "accepte",
      conform: true,
      receivedAt: new Date("2026-12-15T08:00:00Z"),
      recordedBy: A.userId,
    });
    const jours = ["2026-12-10", "2026-11-10", "2026-10-10", "2026-09-10", "2026-08-10", "2026-07-10", "2026-02-10"];
    for (const visitOn of jours) {
      const v = await recordLabVisit(A.ctx, { establishmentId: place, visitOn }, now);
      await addLabDocuments(A.ctx, "rapport", v.id, [{ bytes: realPdf, name: "rapport.pdf" }]);
    }
    const remises = async (from: string) =>
      (
        await adminDossier(A.ctx, {
          establishmentId: place,
          pieces: ["rel"],
          period: { from, to: "2026-12" },
          control: controlByCode("hygiene")!,
          author: "D",
          now,
        })
      ).files
        .flatMap((f) => /analyses-(\d{4}-\d\d-\d\d)/.exec(f)?.[1] ?? [])
        .sort()
        .reverse();
    expect(await remises("2026-07")).toEqual(jours.slice(0, 6));
    // Période courte : les quatre dernières restent jointes.
    expect(await remises("2026-12")).toEqual(jours.slice(0, 4));
  });

  it("chaque contrôle s'ouvre sans erreur", async () => {
    for (const c of CONTROLS) {
      const b = await adminBoard(A.ctx, est, { only: c.pieces });
      expect(b.pieces.map((p) => p.code).sort(), c.code).toEqual([...c.pieces].sort());
    }
  });

  it("impression : un seul PDF, un fichier abîmé est cité sans bloquer le reste", async () => {
    async function* list(): AsyncGenerator<ZipEntry> {
      yield { name: "01/a.pdf", bytes: realPdf };
      yield { name: "02/b.pdf", bytes: new TextEncoder().encode("%PDF-1.4 abîmé") };
    }
    expect((await PDFDocument.load(await printableDossier(list(), "Test"))).getPageCount()).toBe(2);
  });

  it("impression : une image PNG reçue incomplète ne bloque pas le serveur", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(300, 200);
    const g = c.getContext("2d");
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(${(i * 37) % 256}, ${(i * 91) % 256}, ${(i * 53) % 256}, 0.7)`;
      g.fillRect(i, (i * 13) % 150, 40, 50);
    }
    const whole = await c.encode("png");
    async function* list(): AsyncGenerator<ZipEntry> {
      yield { name: "01/coupe.png", bytes: whole.subarray(0, Math.floor(whole.length / 2)) };
      yield { name: "02/entiere.png", bytes: whole };
    }
    expect((await PDFDocument.load(await printableDossier(list(), "Test"))).getPageCount()).toBe(2);
  });

  it("impression : photo de téléphone couchée redressée, WebP imprimé (C05-029)", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(40, 20);
    const g = c.getContext("2d");
    g.fillStyle = "#c00";
    g.fillRect(0, 0, 40, 20);
    const jpeg = await c.encode("jpeg", 90);
    // En-tête Exif minimal : sens 6, photo tenue debout.
    const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const app1 = [0xff, 0xe1, 0, 8 + tiff.length, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const photo = Buffer.concat([jpeg.subarray(0, 2), Buffer.from(app1), jpeg.subarray(2)]);
    async function* list(): AsyncGenerator<ZipEntry> {
      yield { name: "01/photo.jpg", bytes: photo };
      yield { name: "02/carte.webp", bytes: await c.encode("webp", 90) };
    }
    const doc = await PDFDocument.load(await printableDossier(list(), "Test"));
    const sizes = doc.context
      .enumerateIndirectObjects()
      .flatMap(([, o]) =>
        o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")
          ? [`${o.dict.get(PDFName.of("Width"))}x${o.dict.get(PDFName.of("Height"))}`]
          : [],
      );
    expect(sizes.sort()).toEqual(["20x40", "40x20"]);
    // Photo en largeur : page en largeur, pas une vignette sur une page debout (C05-162).
    expect(doc.getPages().map((p) => p.getWidth() > p.getHeight())).toEqual([false, true]);
  });

  it("le contrôleur ouvre une pièce de plusieurs fichiers en un seul PDF, le dossier entier reste un ZIP (C05-060)", async () => {
    const place = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Plusieurs SAS" })).id,
        name: "Bistrot Plusieurs",
      })
    ).id;
    for (const fileName of ["loyer.pdf", "energie.pdf"])
      await depositPiece(
        A.ctx,
        { establishmentId: place, piece: "fact" },
        { fileName, bytes: new Uint8Array([...realPdf, ...new TextEncoder().encode(`\n% ${fileName}\n`)]) },
      );
    const { token } = await share({ establishmentId: place, pieces: ["fact"] });
    const ask = (more: Record<string, string>) =>
      openPiece(
        new Request(`${ORIGIN}/controle/pieces`, { method: "POST", body: new URLSearchParams({ token, ...more }) }),
      );
    const one = await ask({ piece: "fact" });
    expect(one.headers.get("content-type")).toBe("application/pdf");
    expect(one.headers.get("content-disposition")).toMatch(/^inline;.*\.pdf/);
    expect((await PDFDocument.load(await one.arrayBuffer())).getPageCount()).toBe(2);
    expect((await ask({})).headers.get("content-type")).toBe("application/zip");
    // Un tableau CSV n'a pas de page : la pièce reste en ZIP, rien n'est caché.
    expect(opensAsPdf({ files: ["01/registre.pdf", "01/registre.csv"], given: [] })).toBe(false);
  });

  it("le contrôleur voit seulement les pièces disponibles ; ouvertures comptées ; coupure immédiate", async () => {
    const r = await share({ pieces: ["kbis", "bail", "statuts", "paie"] });
    expect(r.link).toBe(`${ORIGIN}/controle#jeton=${r.token}`);
    const [row] = await db.select().from(schema.inspectionShares).where(eq(schema.inspectionShares.id, r.id));
    expect(JSON.stringify(row)).not.toContain(r.token);
    const v = await publicAdminShareView(r.token, "203.0.113.9");
    // Statuts manquants : jamais annoncés. Bulletins : écartés sans accord.
    expect(v.pieces.map((p) => p.code)).toEqual(["kbis", "bail"]);
    expect(JSON.stringify(v)).not.toMatch(/manquant|statuts/i);
    // La consigne interne (« moins de 3 mois ») n'est pas affirmée au contrôleur (C05-112).
    expect(JSON.stringify(v)).not.toMatch(/moins de 3 mois|bail signé et avenants/);
    for (const x of v.pieces) expect(x.hint).toMatch(/^(document (du \d{2}\/\d{2}\/\d{4}|joint)|\d+ documents)/);
    const all = await publicAdminShareDossier(r.token, null, null);
    expect(all.files.some((f) => /Bail/.test(f))).toBe(true);
    expect(all.files.some((f) => /paie/i.test(f))).toBe(false);
    const one = await publicAdminShareDossier(r.token, "bail", null);
    expect(one.files).toHaveLength(1);
    await expect(publicAdminShareDossier(r.token, "paie", null)).rejects.toThrow(/pas dans le dossier/);
    const [s] = await listAdminShares(A.ctx, est, { control: "libre", activeOnly: true });
    expect(s).toMatchObject({ id: r.id, accessCount: 3, state: "actif" });
    // C16-254 : la personne qui a donné l'accès est partie, l'historique ne dit plus « Actif ».
    const T = schema.inspectionShares;
    const by = (id: string) => db.update(T).set({ createdBy: id }).where(eq(T.id, r.id));
    await by(B.userId);
    expect((await listAdminShares(A.ctx, est, { control: "libre", activeOnly: true }))[0]!.state).toBe("sans_auteur");
    await expect(publicAdminShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await by(A.userId);
    await expect(revokeAdminShare(B.ctx, estB, r.id)).rejects.toThrow();
    await revokeAdminShare(A.ctx, est, r.id);
    await expect(publicAdminShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await expect(publicAdminShareDossier(r.token, null, null)).rejects.toThrow(ShareUnavailableError);
  });

  it("bulletins de paie avec accord ; lien expiré ; jeton inventé ; droits", async () => {
    const r = await share({ pieces: ["paie"], consent: true, hours: 1 });
    expect((await publicAdminShareView(r.token, null)).pieces.map((p) => p.code)).toEqual(["paie"]);
    await expect(publicAdminShareView(r.token, null, new Date(Date.now() + 2 * 3_600_000))).rejects.toThrow(
      ShareUnavailableError,
    );
    await expect(publicAdminShareView("x".repeat(43), null)).rejects.toThrow(ShareUnavailableError);
    await expect(share({}, as("viewer"))).rejects.toThrow(PermissionDeniedError);
    await expect(share({ pieces: ["statuts"] })).rejects.toThrow(/Aucun fichier/);
    await expect(share({ hours: 500 })).rejects.toThrow(/Durée/);
  });

  it("e-mail : refusé sans boîte d'envoi (aucun accès créé), mis en file avec, à l'adresse écrite", async () => {
    const before = (await listAdminShares(A.ctx, est)).length;
    await expect(share({ email: "pas-une-adresse" })).rejects.toThrow(/e-mail incomplète ou mal écrite/);
    await expect(share({ email: "controleur@exemple.test" })).rejects.toThrow(/boîte d'envoi/);
    expect((await listAdminShares(A.ctx, est)).length).toBe(before);
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Bistrot Papiers", appPassword: "abcdabcdabcdabcd" },
      ORIGIN,
    );
    const r = await share({ email: "Controleur@Exemple.test" });
    expect(r.emailed).toBe(true);
    const [m] = await db
      .select()
      .from(schema.emailOutbox)
      .where(
        and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "dossier_controle_lien")),
      );
    expect(m).toMatchObject({ toEmail: "controleur@exemple.test" });
    expect(m!.text).toContain(r.link);
    // Refusé par Gmail : celui qui a donné l'accès l'apprend (C16-184).
    await db
      .update(schema.emailOutbox)
      .set({ toEmail: "controleur@refus-definitif.invalid" })
      .where(eq(schema.emailOutbox.id, m!.id));
    await db
      .update(schema.inspectionShares)
      .set({ label: "controleur@refus-definitif.invalid" })
      .where(eq(schema.inspectionShares.id, r.id));
    await deliverOutbox(A.org.id);
    const told = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "dossier_non_remis"));
    expect(told).toMatchObject([{ userId: A.userId, href: expect.stringContaining(`?e=${est}`) }]);
  });
});

// En dernier : ses dépôts ne changent pas les dossiers comptés plus haut.
describe("jour du dépôt", () => {
  it("fichier remplacé : le jour du nouveau dépôt, jamais pris pour la date du document (C05-093, C05-094)", async () => {
    const { id } = await deposit("statuts", "statuts-v1");
    const B1 = schema.businessDocuments;
    await db
      .update(B1)
      .set({ createdAt: new Date("2020-03-01T10:00:00Z") })
      .where(eq(B1.id, id));
    expect((await piece("statuts")).docs[0]!.createdOn).toBe("2020-03-01");
    await deposit("statuts", "statuts-v2", { mode: "remplacer" });
    expect((await piece("statuts")).docs[0]!.createdOn).toBe(T);
    const files = async () =>
      (
        await adminDossier(A.ctx, {
          establishmentId: est,
          pieces: ["statuts"],
          period,
          control: controlByCode("urssaf")!,
          author: "D",
        })
      ).files.filter((f) => !f.startsWith("00-"));
    expect(await files()).toEqual([expect.stringMatching(new RegExp(`déposé le ${T}`))]);
    await setDocumentDates(A.ctx, id, { issuedOn: "2019-06-01" });
    expect(await files()).toEqual([expect.stringMatching(/ 2019-06-01/)]);
    // Faute de frappe sur l'année d'un Kbis : refusée, sinon il resterait « Prêt » pendant des années.
    await expect(deposit("kbis", "kbis-futur", { issuedOn: "2062-01-01" })).rejects.toThrow(/dans le futur/);
  });
});

describe("Même fichier déposé à nouveau (C05-154)", () => {
  it("n'est jamais compté comme un renouvellement, et rien n'est modifié", async () => {
    const day = (n: number) => new Date(Date.parse(T) + n * 86_400_000).toISOString().slice(0, 10);
    const { id } = await depositPiece(
      A.ctx,
      { establishmentId: est, piece: "autre", title: "Contrat fictif", expiresOn: day(20) },
      { fileName: "a.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% contrat-1\n") },
    );
    const renew = (tag: string, expiresOn: string) => deposit(`doc:${id}`, tag, { expiresOn });
    await expect(renew("contrat-1", day(385))).rejects.toThrow(/déjà celui en place/);
    const read = async () =>
      (
        await db
          .select({ expiresOn: schema.businessDocuments.expiresOn, v: schema.businessDocuments.fileVersion })
          .from(schema.businessDocuments)
          .where(eq(schema.businessDocuments.id, id))
      )[0];
    expect(await read()).toEqual({ expiresOn: day(20), v: 1 });
    expect((await renew("contrat-2", day(385))).duplicate).toBeNull();
    expect(await read()).toEqual({ expiresOn: day(385), v: 2 });
    // Retour à l'ancien fichier : accepté, mais dit.
    expect((await renew("contrat-1", day(20))).duplicate).toEqual({ id, title: "Contrat fictif" });
    expect((await read())!.v).toBe(3);
  });
});

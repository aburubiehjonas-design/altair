import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addDocument,
  addDocumentDetailed,
  renewDocument,
  renewDocumentDetailed,
  setDocumentArchived,
  updateDocument,
  updateDocumentDetailed,
} from "@/lib/services/finance/business-docs";
import {
  dueDocuments,
  getDocument,
  listDocuments,
  readDocumentFile,
} from "@/lib/services/finance/business-docs-lecture";
import { exportVault, planVaultExport } from "@/lib/services/finance/business-docs-export";
import { listAlerts } from "@/lib/services/core/alerts";
import { globalSearch } from "@/lib/services/core/search";
import { collectStream, zipStream } from "@/lib/files/zip";
import { matches } from "@/lib/automations/rules";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const PDF = new TextEncoder().encode("%PDF-1.4\n% document de test\n");
const base = {
  category: "controle",
  title: "Contrôle des extincteurs",
  party: "Société de contrôle (test)",
  expiresOn: "2026-12-10",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Docs");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("documents et échéances", () => {
  it("ajout avec fichier contrôlé, rappel par défaut de la catégorie, droits", async () => {
    const id = await addDocument(A.ctx, { ...base, establishmentId: est }, { fileName: "extincteurs.pdf", bytes: PDF });
    const d = await getDocument(A.ctx, id, TODAY);
    expect(d).toMatchObject({ reminderDays: 30, mime: "application/pdf", due: { state: "soon", days: 12 } });
    expect(d.sha256).toHaveLength(64);
    expect((await readDocumentFile(A.ctx, id)).fileName).toBe("extincteurs.pdf");
    await expect(
      addDocument(
        A.ctx,
        { ...base, establishmentId: est },
        { fileName: "x.exe", bytes: new Uint8Array([0x4d, 0x5a, 0, 0]) },
      ),
    ).rejects.toThrow(/Format/);
    await expect(addDocument({ ...A.ctx, role: "chef" }, { ...base, establishmentId: est }, null)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(addDocument(B.ctx, { ...base, establishmentId: est }, null)).rejects.toThrow(PermissionDeniedError);
    await expect(getDocument(B.ctx, id, TODAY)).rejects.toThrow(/introuvable/);
    await expect(addDocument(A.ctx, { ...base, establishmentId: est, issuedOn: "2027-01-01" }, null)).rejects.toThrow(
      /précède/,
    );
  });

  it("alertes : échéance dépassée en rouge, proche en orange ; archivage les retire", async () => {
    const late = await addDocument(
      A.ctx,
      {
        establishmentId: est,
        category: "assurance",
        title: "Assurance multirisque",
        expiresOn: "2026-11-01",
        annualCost: "2 400,00",
      },
      null,
    );
    await addDocument(
      A.ctx,
      { establishmentId: est, category: "bail", title: "Bail commercial", expiresOn: "2030-06-30" },
      null,
    );
    const alerts = (await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "document");
    expect(alerts.map((a) => [a.title, a.severity])).toEqual([
      ["Assurance multirisque : échue depuis 27 jours", "danger"],
      ["Contrôle des extincteurs : échéance dans 12 jours", "warning"],
    ]);
    const list = await listDocuments(A.ctx, { selection: est }, TODAY);
    expect(list.counts).toEqual({ expired: 1, soon: 1, total: 3 });
    await setDocumentArchived(A.ctx, late, true);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "document")).toHaveLength(1);
    expect((await listDocuments(A.ctx, { selection: est, archived: true }, TODAY)).rows.map((r) => r.title)).toEqual([
      "Assurance multirisque",
    ]);
    await setDocumentArchived(A.ctx, late, false);
    expect(
      (await listDocuments({ ...A.ctx, role: "viewer" }, { selection: est, category: "assurance" }, TODAY)).rows,
    ).toHaveLength(1);
  });

  it("renouvellement : nouvelle version, ancienne archivée et liée ; modification", async () => {
    const [ext] = (await listDocuments(A.ctx, { selection: est, category: "controle" }, TODAY)).rows;
    await expect(renewDocument(A.ctx, ext!.id, { expiresOn: "2026-12-01" }, null)).rejects.toThrow(/après/);
    const next = await renewDocument(
      A.ctx,
      ext!.id,
      { issuedOn: TODAY, expiresOn: "2027-12-10" },
      { fileName: "extincteurs-2027.pdf", bytes: PDF },
    );
    const n = await getDocument(A.ctx, next, TODAY);
    expect(n).toMatchObject({ title: "Contrôle des extincteurs", expiresOn: "2027-12-10", due: { state: "ok" } });
    expect(n.previous.map((p) => p.expiresOn)).toEqual(["2026-12-10"]);
    await expect(renewDocument(A.ctx, ext!.id, { expiresOn: "2028-01-01" }, null)).rejects.toThrow(/déjà/);
    await expect(setDocumentArchived(A.ctx, ext!.id, false)).rejects.toThrow(/remplacé/);
    await updateDocument(
      A.ctx,
      next,
      {
        establishmentId: est,
        category: "controle",
        title: "Extincteurs (contrôle annuel)",
        expiresOn: "2027-12-10",
        reminderDays: 45,
      },
      null,
    );
    const u = await getDocument(A.ctx, next, TODAY);
    expect(u).toMatchObject({
      title: "Extincteurs (contrôle annuel)",
      reminderDays: 45,
      fileName: "extincteurs-2027.pdf",
    });
  });
  it("renouvellement concurrent : le second est refusé, une seule version active", async () => {
    const id = await addDocument(
      A.ctx,
      { establishmentId: est, category: "assurance", title: "Assurance RC (course)", expiresOn: "2026-12-31" },
      null,
    );
    // Le second appel a déjà lu le document (non archivé) quand le premier renouvellement s'exécute juste avant sa transaction.
    let raced = false;
    const racing = new Proxy(db, {
      get(target, prop, recv) {
        if (prop === "transaction") {
          return async (...args: unknown[]) => {
            if (!raced) {
              raced = true;
              await renewDocument(A.ctx, id, { expiresOn: "2027-12-31" }, null);
            }
            return (target.transaction as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return Reflect.get(target, prop, recv);
      },
    }) as DB;
    await expect(renewDocument(A.ctx, id, { expiresOn: "2028-01-15" }, null, racing)).rejects.toThrow(/déjà/);
    const active = (await listDocuments(A.ctx, { selection: est, category: "assurance" }, TODAY)).rows.filter(
      (r) => r.title === "Assurance RC (course)",
    );
    expect(active.map((r) => r.expiresOn)).toEqual(["2027-12-31"]);
  });
});

/* ───────────── Lot 12 (v0.87) : coffre documentaire ───────────── */
const file = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`);
const docBase = (o: Record<string, unknown>) => ({ establishmentId: est, category: "assurance", title: "Doc", ...o });

describe("coffre : versions des fichiers", () => {
  it("un nouveau fichier ne remplace plus l'ancien : v1 gardée, relisible, liée à son seul document", async () => {
    const id = await addDocument(A.ctx, docBase({ title: "Assurance (versions)" }), {
      fileName: "v1.pdf",
      bytes: file("v1"),
    });
    expect((await getDocument(A.ctx, id, TODAY)).fileVersion).toBe(1);
    const r = await updateDocumentDetailed(A.ctx, id, docBase({ title: "Assurance (versions)" }), {
      fileName: "v2.pdf",
      bytes: file("v2"),
    });
    expect(r.versionId).toBeTruthy();
    const d = await getDocument(A.ctx, id, TODAY);
    expect(d).toMatchObject({ fileVersion: 2, fileName: "v2.pdf" });
    expect(d.fileVersions.map((v) => [v.versionNo, v.fileName])).toEqual([[1, "v1.pdf"]]);
    expect(d.fileVersions[0]!.replacedByName).toBe("Docs");
    expect(Buffer.from((await readDocumentFile(A.ctx, id, { versionId: r.versionId })).data).toString()).toContain(
      "v1",
    );
    expect(Buffer.from((await readDocumentFile(A.ctx, id)).data).toString()).toContain("v2");
    // Une version d'un autre document, ou d'une autre organisation, est introuvable.
    const other = await addDocument(A.ctx, docBase({ title: "Autre" }), { fileName: "o.pdf", bytes: file("autre") });
    await expect(readDocumentFile(A.ctx, other, { versionId: r.versionId })).rejects.toThrow(/introuvable/);
    await expect(readDocumentFile(B.ctx, id, { versionId: r.versionId })).rejects.toThrow(/introuvable/);
    await expect(readDocumentFile(A.ctx, id, { versionId: "pas-un-uuid" })).rejects.toThrow(/introuvable/);
    // Sans nouveau fichier : rien n'est versionné.
    await updateDocument(A.ctx, id, docBase({ title: "Assurance (versions) bis" }), null);
    expect((await getDocument(A.ctx, id, TODAY)).fileVersions).toHaveLength(1);
    await updateDocument(A.ctx, id, docBase({ title: "Assurance (versions) bis" }), {
      fileName: "v3.pdf",
      bytes: file("v3"),
    });
    const d3 = await getDocument(A.ctx, id, TODAY);
    expect(d3.fileVersion).toBe(3);
    expect(d3.fileVersions.map((v) => v.versionNo)).toEqual([2, 1]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "document.update"), eq(schema.auditLog.entityId, id)));
    expect(audit.some((a) => (a.after as { versionId: string | null }).versionId === r.versionId)).toBe(true);
    // Pas de suppression physique indirecte d'un document qui a des versions.
    await expect(db.delete(schema.businessDocuments).where(eq(schema.businessDocuments.id, id))).rejects.toThrow();
  });

  it("renouvellement : historique inchangé, sensibilité reprise, préavis remis à vide", async () => {
    const id = await addDocument(
      A.ctx,
      docBase({
        category: "contrat",
        title: "Contrat télésurveillance",
        expiresOn: "2027-01-31",
        noticeOn: "2026-12-31",
      }),
      null,
    );
    const n = await renewDocumentDetailed(A.ctx, id, { expiresOn: "2028-01-31" }, null);
    const d = await getDocument(A.ctx, n.id, TODAY);
    expect(d).toMatchObject({ sensitivity: "confidentiel", noticeOn: null, expiresOn: "2028-01-31" });
    expect(d.previous.map((p) => p.id)).toEqual([id]);
  });
});

describe("coffre : doublons exacts", () => {
  let estB: string;
  it("même contenu dans la même organisation : signalé ; dans une autre : non ; jamais bloquant", async () => {
    const co = await createCompany(B.ctx, { legalName: "Autre SAS" });
    estB = (await createEstablishment(B.ctx, { companyId: co.id, name: "Ailleurs" })).id;
    const bytes = file("doublon");
    const a1 = await addDocumentDetailed(A.ctx, docBase({ title: "Attestation RC" }), { fileName: "rc.pdf", bytes });
    expect(a1.duplicate).toBeNull();
    const a2 = await addDocumentDetailed(A.ctx, docBase({ title: "Attestation RC (copie)" }), {
      fileName: "rc-copie.pdf",
      bytes,
    });
    expect(a2.duplicate).toEqual({ id: a1.id, title: "Attestation RC" });
    expect((await getDocument(A.ctx, a2.id, TODAY)).duplicateOf).toEqual({ id: a1.id, title: "Attestation RC" });
    const b1 = await addDocumentDetailed(
      B.ctx,
      { establishmentId: estB, category: "assurance", title: "RC B" },
      { fileName: "rc.pdf", bytes },
    );
    expect(b1.duplicate).toBeNull();
  });

  it("original à accès restreint : le gérant voit seulement « document non consultable », sans titre", async () => {
    const bytes = file("pret");
    await addDocument(A.ctx, docBase({ category: "banque", title: "Prêt (original)" }), {
      fileName: "pret.pdf",
      bytes,
    });
    const manager: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est] };
    const r = await addDocumentDetailed(manager, docBase({ title: "Copie reçue" }), { fileName: "copie.pdf", bytes });
    expect(r.duplicate).toEqual({ hidden: true });
    expect(JSON.stringify(await getDocument(manager, r.id, TODAY))).not.toContain("Prêt (original)");
    // Un fichier remplacé compte aussi.
    const u = await addDocument(A.ctx, docBase({ title: "Remplacé" }), { fileName: "x.pdf", bytes: file("remplace") });
    await updateDocument(A.ctx, u, docBase({ title: "Remplacé" }), { fileName: "y.pdf", bytes: file("remplace-2") });
    expect(
      (
        await addDocumentDetailed(A.ctx, docBase({ title: "Ancien fichier" }), {
          fileName: "x.pdf",
          bytes: file("remplace"),
        })
      ).duplicate,
    ).toEqual({ id: u, title: "Remplacé" });
  });
});

describe("coffre : date de préavis saisie", () => {
  it("doit précéder l'échéance ; alerte à J-10 avec un rappel de 30 jours ; rien pour un document archivé", async () => {
    await expect(
      addDocument(
        A.ctx,
        docBase({ category: "contrat", title: "X", expiresOn: "2027-01-01", noticeOn: "2027-02-01" }),
        null,
      ),
    ).rejects.toThrow(/préavis doit précéder/);
    const id = await addDocument(
      A.ctx,
      docBase({
        category: "contrat",
        title: "Abonnement musique",
        expiresOn: "2027-06-30",
        noticeOn: "2026-12-08",
        reminderDays: 30,
      }),
      null,
    );
    const passed = await addDocument(
      A.ctx,
      docBase({
        category: "contrat",
        title: "Location lave-vaisselle",
        expiresOn: "2027-06-30",
        noticeOn: "2026-11-20",
        reminderDays: 30,
      }),
      null,
    );
    const alerts = await listAlerts(A.ctx, [est], TODAY);
    const mine = alerts.filter((a) => a.href?.endsWith(`&doc=${id}`));
    expect(mine.map((a) => [a.kind, a.title, a.severity, a.date])).toEqual([
      [
        "document_preavis",
        "Abonnement musique : préavis à envoyer d'ici 10 jours (date saisie)",
        "warning",
        "2026-12-08",
      ],
    ]);
    expect(mine[0]!.detail).toMatch(/vérifiez les clauses du contrat/);
    expect(alerts.find((a) => a.href?.endsWith(`&doc=${passed}`))?.title).toBe(
      "Location lave-vaisselle : date de préavis passée",
    );
    // Le déclencheur « document » des automatisations couvre le préavis.
    expect(matches({ trigger: "document", minSeverity: "warning" }, { ...mine[0]!, kind: "document_preavis" })).toBe(
      true,
    );
    expect(
      (await listDocuments(A.ctx, { selection: est, category: "contrat" }, TODAY)).rows.find((r) => r.id === id)
        ?.notice,
    ).toEqual({ state: "soon", days: 10 });
    await setDocumentArchived(A.ctx, id, true);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.href?.endsWith(`&doc=${id}`))).toEqual([]);
  });
});

describe("coffre : sensibilité", () => {
  let bank: string;
  const manager = () => ({ ...A.ctx, role: "manager", establishmentIds: [est] }) as AccessContext;
  const viewer = () => ({ ...A.ctx, role: "viewer" }) as AccessContext;
  it("« banque » : invisible au gérant et à la lecture seule partout ; visible au comptable et au directeur", async () => {
    bank = await addDocument(
      A.ctx,
      docBase({ category: "banque", title: "Prêt bancaire travaux", expiresOn: "2026-12-05", sensitivity: "normal" }),
      { fileName: "pret.pdf", bytes: file("pret-travaux") },
    );
    expect((await getDocument(A.ctx, bank, TODAY)).sensitivity).toBe("restreint");
    const restricted = await db
      .select({ id: schema.businessDocuments.id })
      .from(schema.businessDocuments)
      .where(
        and(
          eq(schema.businessDocuments.establishmentId, est),
          eq(schema.businessDocuments.sensitivity, "restreint"),
          eq(schema.businessDocuments.organizationId, A.org.id),
          isNull(schema.businessDocuments.archivedAt),
        ),
      );
    for (const ctx of [manager(), viewer()]) {
      const list = await listDocuments(ctx, { selection: est }, TODAY);
      expect(list.rows.some((r) => r.id === bank)).toBe(false);
      expect(list.hidden).toBe(restricted.length);
      await expect(getDocument(ctx, bank, TODAY)).rejects.toThrow(/introuvable/);
      await expect(readDocumentFile(ctx, bank)).rejects.toThrow(/introuvable/);
      expect((await dueDocuments(ctx, [est], TODAY)).some((r) => r.id === bank)).toBe(false);
      expect((await listAlerts(ctx, [est], TODAY)).some((a) => a.href?.endsWith(`&doc=${bank}`))).toBe(false);
      expect(JSON.stringify(await globalSearch(ctx, "Prêt bancaire", TODAY))).not.toContain(bank);
    }
    for (const role of ["accountant", "director"] as const) {
      const ctx = { ...A.ctx, role } as AccessContext;
      expect((await listDocuments(ctx, { selection: est }, TODAY)).rows.some((r) => r.id === bank)).toBe(true);
      expect((await listDocuments(ctx, { selection: est }, TODAY)).hidden).toBe(0);
      expect((await getDocument(ctx, bank, TODAY)).title).toBe("Prêt bancaire travaux");
      expect((await listAlerts(ctx, [est], TODAY)).some((a) => a.href?.endsWith(`&doc=${bank}`))).toBe(true);
    }
    expect(JSON.stringify(await globalSearch({ ...A.ctx, role: "director" }, "Prêt bancaire", TODAY))).toContain(bank);
    // Sans accent ni majuscule, et les caractères spéciaux d'un motif restent du texte.
    expect(JSON.stringify(await globalSearch({ ...A.ctx, role: "director" }, "PRET bancaire", TODAY))).toContain(bank);
    expect(JSON.stringify(await globalSearch({ ...A.ctx, role: "director" }, "Pr_t", TODAY))).not.toContain(bank);
    expect(restricted.length).toBeGreaterThanOrEqual(1);
  });

  it("niveau jamais abaissé sous la catégorie ; un gérant n'écrit pas de document restreint ; relever est possible", async () => {
    const bail = await addDocument(A.ctx, docBase({ category: "bail", title: "Bail (niveau)" }), null);
    await updateDocument(
      A.ctx,
      bail,
      docBase({ category: "bail", title: "Bail (niveau)", sensitivity: "normal" }),
      null,
    );
    expect((await getDocument(A.ctx, bail, TODAY)).sensitivity).toBe("confidentiel");
    await expect(addDocument(manager(), docBase({ category: "banque", title: "Caution" }), null)).rejects.toThrow(
      /restreint/,
    );
    await expect(addDocument(manager(), docBase({ title: "Relevée", sensitivity: "restreint" }), null)).rejects.toThrow(
      /restreint/,
    );
    const up = await addDocument(A.ctx, docBase({ title: "Assurance relevée", sensitivity: "restreint" }), null);
    expect((await getDocument(A.ctx, up, TODAY)).sensitivity).toBe("restreint");
    await updateDocument(A.ctx, up, docBase({ title: "Assurance relevée" }), null);
    expect((await getDocument(A.ctx, up, TODAY)).sensitivity).toBe("restreint");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "document.update"), eq(schema.auditLog.entityId, bail)));
    expect(audit[0]!.before).toMatchObject({ sensitivity: "confidentiel" });
  });

  it("modification avec « Selon la catégorie » (vide) : le niveau de la nouvelle catégorie s'applique ; champ absent : niveau conservé", async () => {
    const bank = await addDocument(A.ctx, docBase({ category: "banque", title: "Classé en banque par erreur" }), null);
    expect((await getDocument(A.ctx, bank, TODAY)).sensitivity).toBe("restreint");
    await updateDocument(A.ctx, bank, docBase({ category: "assurance", title: "Classé en banque par erreur" }), null);
    expect((await getDocument(A.ctx, bank, TODAY)).sensitivity).toBe("restreint");
    await updateDocument(
      A.ctx,
      bank,
      docBase({ category: "assurance", title: "Classé en banque par erreur", sensitivity: "" }),
      null,
    );
    expect((await getDocument(A.ctx, bank, TODAY)).sensitivity).toBe("normal");
    await updateDocument(
      A.ctx,
      bank,
      docBase({ category: "bail", title: "Classé en banque par erreur", sensitivity: null }),
      null,
    );
    expect((await getDocument(A.ctx, bank, TODAY)).sensitivity).toBe("confidentiel");
  });
});

describe("coffre : journal des téléchargements", () => {
  const logs = (entityId: string) =>
    db.select().from(schema.fileDownloads).where(eq(schema.fileDownloads.entityId, entityId));
  it("bail (confidentiel) : une ligne avec l'utilisateur, le fichier et la disposition ; assurance (normal) : aucune", async () => {
    const bail = await addDocument(A.ctx, docBase({ category: "bail", title: "Bail commercial (journal)" }), {
      fileName: "bail.pdf",
      bytes: file("bail-journal"),
    });
    await readDocumentFile(A.ctx, bail, { disposition: "attachment", ip: "203.0.113.5" });
    const rows = await logs(bail);
    expect(
      rows.map((r) => [r.userId, r.fileName, r.disposition, r.sensitivity, r.source, r.ip, r.organizationId]),
    ).toEqual([[A.userId, "bail.pdf", "attachment", "confidentiel", "business_document", "203.0.113.5", A.org.id]]);
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.action, "document.download"), eq(schema.auditLog.entityId, bail))),
    ).toHaveLength(0);
    expect((await getDocument(A.ctx, bail, TODAY)).downloads.map((d) => [d.user, d.disposition])).toEqual([
      ["Docs", "attachment"],
    ]);
    const ins = await addDocument(A.ctx, docBase({ title: "Assurance (journal)" }), {
      fileName: "a.pdf",
      bytes: file("assurance-journal"),
    });
    await readDocumentFile(A.ctx, ins);
    expect(await logs(ins)).toHaveLength(0);
    // Fichier remplacé : la ligne vise la version.
    const r = await updateDocumentDetailed(
      A.ctx,
      bail,
      docBase({ category: "bail", title: "Bail commercial (journal)" }),
      { fileName: "bail-2.pdf", bytes: file("bail-journal-2") },
    );
    await readDocumentFile(A.ctx, bail, { versionId: r.versionId });
    expect((await logs(r.versionId!)).map((x) => [x.source, x.fileName, x.disposition])).toEqual([
      ["business_document_version", "bail.pdf", "inline"],
    ]);
    // Après le remplacement, l'ancienne ligne (fichier alors en cours) est rattachée à v1 par son empreinte, pas au fichier en cours.
    await readDocumentFile(A.ctx, bail);
    const shown = (await getDocument(A.ctx, bail, TODAY)).downloads.map((x) => [
      x.source,
      x.file.kind,
      x.file.versionNo,
    ]);
    expect(shown).toEqual(
      expect.arrayContaining([
        ["business_document", "version", 1],
        ["business_document_version", "version", 1],
        ["business_document", "current", 2],
      ]),
    );
    expect(shown).toHaveLength(3);
  });
  it("restreint : journal ET audit « document.download »", async () => {
    const id = await addDocument(A.ctx, docBase({ category: "fiscal", title: "Avis CFE" }), {
      fileName: "cfe.pdf",
      bytes: file("cfe"),
    });
    await readDocumentFile({ ...A.ctx, role: "accountant" }, id);
    expect(await logs(id)).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.action, "document.download"), eq(schema.auditLog.entityId, id))),
    ).toHaveLength(1);
  });
});

describe("coffre : export ZIP", () => {
  let est2: string;
  it("gérant limité à un établissement : ce seul établissement, sans banque ni impôts ; autre organisation : rien de A ; chef refusé", async () => {
    const co = await createCompany(A.ctx, { legalName: "Bistrot Lyon SAS" });
    est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Lyon" })).id;
    await addDocument(
      A.ctx,
      { establishmentId: est2, category: "assurance", title: "Assurance Lyon" },
      { fileName: "lyon.pdf", bytes: file("lyon") },
    );
    const manager: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est] };
    const plan = await planVaultExport(manager, { selection: "all", includeArchived: true, includeVersions: true });
    const docs = await db
      .select()
      .from(schema.businessDocuments)
      .where(inArray(schema.businessDocuments.id, [...new Set(plan.entries.map((e) => e.docId))]));
    expect(plan.entries.length).toBeGreaterThan(0);
    expect(
      docs.every(
        (d) =>
          d.establishmentId === est &&
          d.organizationId === A.org.id &&
          !["banque", "fiscal"].includes(d.category) &&
          d.sensitivity !== "restreint",
      ),
    ).toBe(true);
    await expect(planVaultExport(manager, { selection: est2 })).rejects.toThrow(PermissionDeniedError);
    const planB = await planVaultExport(B.ctx, { selection: "all" });
    const docsB = await db
      .select()
      .from(schema.businessDocuments)
      .where(
        inArray(schema.businessDocuments.id, [
          ...new Set(planB.entries.map((e) => e.docId)),
          "00000000-0000-0000-0000-000000000000",
        ]),
      );
    expect(docsB.every((d) => d.organizationId === B.org.id)).toBe(true);
    await expect(planVaultExport({ ...A.ctx, role: "chef" }, { selection: "all" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(planVaultExport({ ...A.ctx, role: "viewer" }, { selection: "all" })).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("le ZIP contient exactement les fichiers prévus et index.csv ; export audité et tracé (vault_zip)", async () => {
    const manager: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est] };
    const before = (await db.select().from(schema.fileDownloads).where(eq(schema.fileDownloads.source, "vault_zip")))
      .length;
    const { plan, entries } = await exportVault(manager, { selection: est, includeVersions: true, ip: "198.51.100.7" });
    const zip = unzipSync(await collectStream(zipStream(entries)));
    expect(Object.keys(zip).sort()).toEqual([...plan.entries.map((e) => e.path), "index.csv"].sort());
    expect(plan.entries.some((e) => e.versionId)).toBe(true);
    expect(Object.keys(zip).every((k) => !k.startsWith("/") && !k.includes(".."))).toBe(true);
    const one = plan.entries.find((e) => !e.versionId)!;
    expect(Buffer.from(zip[one.path]!).equals(Buffer.from((await readDocumentFile(A.ctx, one.docId)).data))).toBe(true);
    expect(strFromU8(zip["index.csv"]!)).toContain("SHA-256");
    const logged =
      (await db.select().from(schema.fileDownloads).where(eq(schema.fileDownloads.source, "vault_zip"))).length -
      before;
    expect(logged).toBe(plan.entries.filter((e) => e.sensitivity !== "normal").length);
    expect(logged).toBeGreaterThan(0);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "document.vault_export"), eq(schema.auditLog.userId, A.userId)));
    expect(audit!.after).toMatchObject({ count: plan.entries.length, selection: est, includeVersions: true });
  });

  it("index.csv ne cite que les fichiers réellement mis dans l'archive (niveau relevé entre le plan et l'envoi)", async () => {
    const manager: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est] };
    const id = await addDocument(A.ctx, docBase({ title: "Assurance bientôt restreinte" }), {
      fileName: "r.pdf",
      bytes: file("bientot-restreint"),
    });
    const plan = await planVaultExport(manager, { selection: est });
    const gone = plan.entries.find((e) => e.docId === id)!;
    expect(gone).toBeTruthy();
    await db
      .update(schema.businessDocuments)
      .set({ sensitivity: "restreint" })
      .where(eq(schema.businessDocuments.id, id));
    const { streamVault } = await import("@/lib/services/finance/business-docs-export");
    const zip = unzipSync(await collectStream(zipStream(streamVault(manager, plan))));
    expect(Object.keys(zip)).not.toContain(gone.path);
    const index = strFromU8(zip["index.csv"]!);
    expect(index).not.toContain("Assurance bientôt restreinte");
    expect(index).not.toContain(gone.sha256!);
    for (const k of Object.keys(zip).filter((k) => k !== "index.csv")) expect(index).toContain(k);
  });

  it("la contrainte RESTRICT des versions n'empêche pas la cascade depuis l'organisation (lignes insérées sans journal)", async () => {
    const [org] = await db
      .insert(schema.organizations)
      .values({ name: "Temporaire", slug: "temporaire-versions" })
      .returning();
    const [co] = await db
      .insert(schema.companies)
      .values({ organizationId: org!.id, legalName: "Temp SAS" })
      .returning();
    const [e] = await db
      .insert(schema.establishments)
      .values({ organizationId: org!.id, companyId: co!.id, name: "Temp" })
      .returning();
    const [d] = await db
      .insert(schema.businessDocuments)
      .values({
        organizationId: org!.id,
        establishmentId: e!.id,
        category: "bail",
        title: "Bail temp",
        sensitivity: "confidentiel",
        createdBy: A.userId,
      })
      .returning();
    await db.insert(schema.businessDocumentVersions).values({
      organizationId: org!.id,
      documentId: d!.id,
      versionNo: 1,
      fileName: "a.pdf",
      mime: "application/pdf",
      size: 3,
      data: Buffer.from("abc"),
      sha256: "x",
    });
    await db.delete(schema.organizations).where(eq(schema.organizations.id, org!.id));
    expect(
      await db
        .select()
        .from(schema.businessDocumentVersions)
        .where(eq(schema.businessDocumentVersions.organizationId, org!.id)),
    ).toHaveLength(0);
  });
});

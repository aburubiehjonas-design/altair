import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addAccident } from "@/lib/services/administratif/administratif-registre-accidents";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { addDocument } from "@/lib/services/finance/business-docs";
import { importEmployeesFile } from "@/lib/services/account/setup-autofill";
import { createEmployee } from "@/lib/services/team/team";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { collectStream, zipStream } from "@/lib/files/zip";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { exportOrganizationData, extensionFromHeader } from "@/lib/services/account/organization-export";
import { ArchiveRequiredError, hasRecentExport } from "@/lib/services/account/export-archive-gate";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import {
  AccountClosureError,
  cancelAccountClosure,
  remindAccountClosures,
  requestAccountClosure,
  runAccountClosures,
} from "@/lib/services/account/account-closure";
import { removeMember } from "@/lib/services/account/members";
import { insertUser } from "@/lib/services/core/auth";
import { tabletPersonEmail } from "@/lib/services/account/tablet-people";
import { makeTenant, resetTestDatabase } from "./helpers";

const PDF = new TextEncoder().encode("%PDF-1.4\n% document de test\n");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estA2: string;

async function setup(t: typeof A, name: string) {
  const company = await createCompany(t.ctx, { legalName: `${name} SAS` });
  const est = await createEstablishment(t.ctx, { companyId: company.id, name: `${name} Paris`, kind: "restaurant" });
  return est.id;
}

async function unzip(t: typeof A) {
  const out = await exportOrganizationData(t.ctx, { ip: "203.0.113.9" });
  return { fileName: out.fileName, files: unzipSync(await collectStream(zipStream(out.entries))) };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Exportee");
  B = await makeTenant("Voisine");
  estA = await setup(A, "Exportee");
  estA2 = (
    await createEstablishment(A.ctx, {
      companyId: (await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id)))[0]!.id,
      name: "Exportee Lyon",
      kind: "restaurant",
    })
  ).id;
  await setup(B, "Voisine");
  await addDocument(
    A.ctx,
    { establishmentId: estA, category: "controle", title: "Contrôle extincteurs (fictif)" },
    { fileName: "extincteurs.pdf", bytes: PDF },
  );
  const lina = await createEmployee(A.ctx, {
    establishmentId: estA,
    team: "Salle",
    firstName: "Lina",
    birthName: "Exemple",
    iban: "FR7630006000011234567890189",
    contract: {
      kind: "cdi",
      startDate: "2026-01-05",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "12.50",
    },
  });
  // Pièce chiffrée dans la base (N-06) : l'archive doit la rendre lisible.
  await uploadEmployeeFile(A.ctx, lina.id, {
    category: "identite",
    fileName: "piece.pdf",
    bytes: new TextEncoder().encode("%PDF-1.4\n% PIECE-FICTIVE-EXPORT\n"),
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Export complet du compte (AUTONOMIE-001)", () => {
  it("la dernière connexion d'une personne qui vient d'une autre organisation n'est pas dans l'archive (C13-186)", async () => {
    const vu = (jour: string) => new Date(`${jour}T10:00:00Z`);
    await db
      .update(schema.users)
      .set({ lastLoginAt: vu("2026-10-05") })
      .where(eq(schema.users.id, A.userId));
    await db
      .update(schema.users)
      .set({ lastLoginAt: vu("2026-10-06"), createdByOrganizationId: B.org.id })
      .where(eq(schema.users.id, B.userId));
    await db.insert(schema.memberships).values({ organizationId: A.org.id, userId: B.userId, role: "staff" });
    try {
      const csv = strFromU8((await unzip(A)).files["Compte/Membres.csv"]!);
      expect(csv).toContain("voisine-");
      expect(csv).toContain("2026-10-05");
      expect(csv).not.toContain("2026-10-06");
    } finally {
      await db
        .delete(schema.memberships)
        .where(and(eq(schema.memberships.userId, B.userId), eq(schema.memberships.organizationId, A.org.id)));
    }
  });

  it("donne un ZIP lisible : lisez-moi, membres, CSV par thème, fichiers ; rien d'une autre organisation ni aucun secret", async () => {
    const { fileName, files } = await unzip(A);
    expect(fileName).toMatch(/^altair-export-exportee-.*\.zip$/);
    const names = Object.keys(files);
    expect(names).toContain("LISEZ-MOI.txt");
    expect(strFromU8(files["Compte/Membres.csv"]!)).toContain("exportee-");
    const est = names.find((n) => n.endsWith("/établissements.csv"))!;
    expect(strFromU8(files[est]!)).toContain("Exportee Paris");
    expect(strFromU8(files[est]!)).not.toContain("Voisine");
    // IBAN déchiffré pour le restaurant ; aucun mot de passe, jeton ni code.
    const emp = strFromU8(files[names.find((n) => n.endsWith("/salariés.csv"))!]!);
    // C07-063 : titres de colonnes en français, avec le nom d'origine pour reprendre les données.
    expect(emp.split("\n")[0]).toContain("prénom (first_name)");
    expect(emp.split("\n")[0]).toContain("date de naissance (birth_date)");
    expect(emp).toContain("FR7630006000011234567890189");
    expect(emp.split("\r\n")[0]).not.toMatch(/_enc|password|token/);
    // Montants : aucun flottant, virgule décimale.
    expect(strFromU8(files[names.find((n) => n.endsWith("/contrats.csv"))!]!)).toContain("12,50");
    // Fichier rangé à part, chemin noté dans le CSV.
    const pdf = names.find((n) => n.startsWith("Fichiers/") && n.endsWith(".pdf"))!;
    expect(strFromU8(files[pdf]!)).toContain("%PDF-1.4");
    expect(strFromU8(files[names.find((n) => n.includes("documents (factures clients"))!]!)).toContain(pdf);
    for (const n of names) expect(strFromU8(files[n]!)).not.toContain("Voisine Paris");
    // Pièce de salarié chiffrée en base : rendue en clair dans l'archive (audit sécurité N-06).
    expect(names.some((n) => n.startsWith("Fichiers/") && strFromU8(files[n]!).includes("PIECE-FICTIVE-EXPORT"))).toBe(
      true,
    );
    for (const n of names) expect(strFromU8(files[n]!)).not.toContain("ALTAIR-CHIFFRE-1:");
  });

  it("les vidéos des réseaux sociaux sortent entières, morceaux remis bout à bout (C07-246)", async () => {
    const video = async (status: string) => {
      const [v] = await db
        .insert(schema.socialVideos)
        .values({
          organizationId: A.org.id,
          establishmentId: estA,
          fileName: "terrasse.mp4",
          mime: "video/mp4",
          size: 9,
          parts: 3,
          status,
          publicToken: `jeton-video-${status}`,
          createdBy: A.userId,
        })
        .returning();
      for (const [idx, morceau] of ["ftyp-a", "-b", "-c"].entries())
        await db
          .insert(schema.socialVideoParts)
          .values({ videoId: v!.id, organizationId: A.org.id, idx, data: Buffer.from(morceau) });
      return v!.id;
    };
    const prete = await video("pret"),
      enCours = await video("envoi");
    const { files } = await unzip(A);
    expect(strFromU8(files[`Fichiers/vidéos/${prete}.mp4`]!)).toBe("ftyp-a-b-c");
    expect(Object.keys(files).some((n) => n.includes(enCours))).toBe(false);
    for (const n of Object.keys(files)) expect(strFromU8(files[n]!)).not.toContain("fichier non exporté");
  });

  it("les salariés de l'archive se reprennent dans un nouveau compte, sans les fiches archivées (C07-244)", async () => {
    const parti = await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Cuisine",
      firstName: "Zoé",
      birthName: "Partie",
      phone: "+33612345678",
    });
    const actif = await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Cuisine",
      firstName: "Maël",
      birthName: "Élan",
      phone: "+33612345679",
    });
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, parti.id));
    const { files } = await unzip(A);
    const bytes = files["Équipe et paie/salariés.csv"]!;
    expect(strFromU8(bytes)).toContain("Partie");
    const C = await makeTenant("Reprise");
    const r = await importEmployeesFile(C.ctx, {
      establishmentId: await setup(C, "Reprise"),
      fileName: "salariés.csv",
      bytes,
      dryRun: false,
    });
    expect(r.created).toBe(2);
    const repris = await db.select().from(schema.employees).where(eq(schema.employees.organizationId, C.org.id));
    expect(repris.map((e) => e.birthName).sort()).toEqual(["Exemple", "Élan"].sort());
    const mael = repris.find((e) => e.firstName === "Maël")!;
    const [source] = await db.select().from(schema.employees).where(eq(schema.employees.id, actif.id));
    expect([mael.phone, mael.team]).toEqual([source!.phone, "Cuisine"]);
  });

  it("registre des accidents bénins et allergies : chiffrés dans la base, lisibles dans l'archive (C06-133)", async () => {
    await addAccident(
      A.ctx,
      {
        establishmentId: estA,
        personName: "Camille Fictif",
        occurredOn: "2026-12-01",
        occurredTime: "11:30",
        place: "Cuisine",
        circumstances: "Coupure en épluchant (fictif)",
        injury: "Index gauche",
        care: "Pansement",
      },
      "2026-12-02",
    );
    await db.insert(schema.customers).values({
      organizationId: A.org.id,
      establishmentId: estA,
      lastName: "Fictif",
      allergies: "Arachide (fictif)",
    } as never);
    const { files } = await unzip(A);
    const csv = (end: string) => strFromU8(files[Object.keys(files).find((n) => n.endsWith(end))!]!);
    const register = csv("/accidents bénins.csv");
    for (const x of ["Camille Fictif", "Coupure en épluchant (fictif)", "Index gauche", "Pansement"])
      expect(register).toContain(x);
    expect(register.split("\r\n")[0]).toContain("personne concernée (person_name)");
    const all = Object.keys(files).filter((n) => n.endsWith(".csv"));
    expect(all.some((n) => strFromU8(files[n]!).includes("Arachide (fictif)"))).toBe(true);
    for (const n of all) expect(strFromU8(files[n]!)).not.toMatch(/(^|[;"\n])v[12]\.[\w-]+\.[\w-]+\.[\w-]+/);
  });

  it("document unique, registre de sécurité et accidents sortent en PDF lisibles, toutes versions (C06-138)", async () => {
    const unit = await saveDuerpUnit(A.ctx, { establishmentId: estA, name: "Cuisine fictive" });
    const risk = await saveDuerpRisk(A.ctx, { unitId: unit.id, hazard: "coupure", situation: "Découpe fictive une" });
    await publishDuerp(A.ctx, estA, { note: "Création", authorName: "Direction Fictive" });
    await saveDuerpRisk(A.ctx, { id: risk.id, unitId: unit.id, hazard: "coupure", situation: "Découpe fictive deux" });
    await publishDuerp(A.ctx, estA, { note: "Mise à jour", authorName: "Direction Fictive" });
    // Équipement remis à un salarié : sa fiche part aussi (C06-145).
    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.organizationId, A.org.id));
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: estA,
        kind: "epi",
        topic: "gants_coupure",
        title: "Gants anticoupure fictifs",
        performedOn: "2026-12-01",
        employeeId: emp!.id,
      },
      "2026-12-02",
    );
    const { files } = await unzip(A);
    const names = Object.keys(files).filter((n) => n.startsWith("Registres de"));
    // L'établissement de Lyon n'a rien : aucun fichier vide.
    expect(names.every((n) => n.includes("/Exportee Paris/"))).toBe(true);
    const text = async (end: string) => {
      const pdf = await getDocumentProxy(files[names.find((n) => n.endsWith(end))!]!.slice());
      return (await extractText(pdf, { mergePages: true })).text;
    };
    expect(await text("document-unique-version-1.pdf")).toContain("Découpe fictive une");
    expect(await text("document-unique-version-2.pdf")).toContain("Découpe fictive deux");
    expect(names.some((n) => n.endsWith("registre-des-accidents-benins.pdf"))).toBe(true);
    const gear = await text("equipements-remis-aux-salaries.pdf");
    expect(gear).toContain("Gants anticoupure fictifs");
    expect(gear).toContain(emp!.lastName);
    expect(strFromU8(files["LISEZ-MOI.txt"]!)).toContain("Registres de sécurité");
    expect(files["FICHIERS-ILLISIBLES.txt"]).toBeUndefined();
  });

  it("est tracé (audit + téléchargements) et réservé au propriétaire", async () => {
    expect(await hasRecentExport(A.org.id)).toBe(true);
    expect(await hasRecentExport(B.org.id)).toBe(false);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "organization.export")));
    expect(audit).toBeTruthy();
    await expect(exportOrganizationData({ ...A.ctx, role: "manager" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(exportOrganizationData({ ...A.ctx, establishmentIds: [estA] })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("garde le format d'une pièce chiffrée et signale une pièce illisible sans perdre le reste (C07-030)", async () => {
    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.organizationId, A.org.id));
    const [bad] = await db
      .insert(schema.employeeFiles)
      .values({
        organizationId: A.org.id,
        employeeId: emp!.id,
        category: "autre",
        title: "Abîmée (fictive)",
        fileName: "abimee.pdf",
        mime: "application/pdf",
        size: 3,
        data: Buffer.from("ALTAIR-CHIFFRE-1:contenu-abime"),
        uploadedBy: A.userId,
      })
      .returning({ id: schema.employeeFiles.id });
    const { files } = await unzip(A);
    const names = Object.keys(files);
    const piece = names.find(
      (n) => n.startsWith("Fichiers/") && strFromU8(files[n]!).includes("PIECE-FICTIVE-EXPORT"),
    )!;
    expect(piece).toMatch(/\.pdf$/);
    expect(strFromU8(files["FICHIERS-ILLISIBLES.txt"]!)).toContain(bad!.id);
    expect(names.some((n) => n.endsWith("/salariés.csv"))).toBe(true);
    await db.delete(schema.employeeFiles).where(eq(schema.employeeFiles.id, bad!.id));
  });

  it("un téléchargement coupé ne vaut pas archive (C07-029)", async () => {
    const D = await makeTenant("Coupee");
    await setup(D, "Coupee");
    const out = await exportOrganizationData(D.ctx);
    const reader = zipStream(out.entries).getReader();
    await reader.read();
    await reader.cancel();
    expect(await hasRecentExport(D.org.id)).toBe(false);
    await unzip(D);
    expect(await hasRecentExport(D.org.id)).toBe(true);
  });

  it("reconnaît les formats de fichiers courants", () => {
    expect(extensionFromHeader("255044462d")).toBe("pdf");
    expect(extensionFromHeader("89504e470d0a")).toBe("png");
    expect(extensionFromHeader("ffd8ffe0")).toBe("jpg");
    expect(extensionFromHeader("524946462a0000005745425056")).toBe("webp");
    expect(extensionFromHeader("00010203")).toBe("bin");
  });
});

describe("Archive avant suppression (REG-013)", () => {
  it("refuse de supprimer un établissement sans archive des 7 derniers jours ; rien n'est effacé", async () => {
    await expect(
      deleteEstablishment(B.ctx, {
        establishmentId: (
          await db.select().from(schema.establishments).where(eq(schema.establishments.organizationId, B.org.id))
        )[0]!.id,
        confirmName: "Voisine Paris",
      }),
    ).rejects.toBeInstanceOf(ArchiveRequiredError);
    expect(
      (await db.select().from(schema.establishments).where(eq(schema.establishments.organizationId, B.org.id))).length,
    ).toBe(1);
  });

  it("accepte la suppression une fois l'archive prise", async () => {
    await deleteEstablishment(A.ctx, { establishmentId: estA2, confirmName: "Exportee Lyon" });
    expect((await db.select().from(schema.establishments).where(eq(schema.establishments.id, estA2))).length).toBe(0);
  });
});

describe("Fermer mon compte (AUTONOMIE-004)", () => {
  const tabletAccount = async (organizationId: string) =>
    (
      await insertUser(db, {
        email: tabletPersonEmail(crypto.randomUUID(), crypto.randomUUID()),
        displayName: "Tom F. · Tablette HACCP Cuisine",
        disabled: true,
        createdByOrganizationId: organizationId,
      })
    ).id;
  it("le propriétaire est prévenu : demande, rappel une semaine avant (une fois), annulation, restaurant supprimé (C07-055)", async () => {
    const R = await makeTenant("Rappelee");
    const est = await setup(R, "Rappelee");
    await unzip(R);
    const bell = async () =>
      (
        await db
          .select({ kind: schema.notifications.kind })
          .from(schema.notifications)
          .where(and(eq(schema.notifications.organizationId, R.org.id), eq(schema.notifications.userId, R.userId)))
          .orderBy(schema.notifications.createdAt)
      ).map((n) => n.kind);
    const t0 = new Date("2026-12-13T10:00:00Z");
    const at = (days: number) => new Date(t0.getTime() + days * 86_400_000);
    await requestAccountClosure(R.ctx, { confirmName: "Rappelee" }, undefined, t0);
    expect(await bell()).toEqual(["archive_telechargee", "fermeture_demandee"]);
    expect(await remindAccountClosures(at(22))).toBe(0);
    expect(await remindAccountClosures(at(23.5))).toBe(1);
    expect(await remindAccountClosures(at(24))).toBe(0);
    expect(await bell()).toEqual(["archive_telechargee", "fermeture_demandee", "fermeture_rappel"]);
    await cancelAccountClosure(R.ctx);
    expect(await remindAccountClosures(at(25))).toBe(0);
    // Redemandée plus tard : nouveau rappel. Compte suspendu : aucun.
    await requestAccountClosure(R.ctx, { confirmName: "Rappelee" }, undefined, at(30));
    const suspend = (d: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt: d }).where(eq(schema.organizations.id, R.org.id));
    await suspend(t0);
    expect(await remindAccountClosures(at(54))).toBe(0);
    await suspend(null);
    expect(await remindAccountClosures(at(54))).toBe(1);
    await cancelAccountClosure(R.ctx);
    await deleteEstablishment(R.ctx, { establishmentId: est, confirmName: "Rappelee Paris" });
    expect((await bell()).slice(3)).toEqual([
      "fermeture_annulee",
      "fermeture_demandee",
      "fermeture_rappel",
      "fermeture_annulee",
      "restaurant_supprime",
    ]);
  });

  it("exige l'archive, le nom exact et le propriétaire", async () => {
    await expect(requestAccountClosure(B.ctx, { confirmName: "Voisine" })).rejects.toBeInstanceOf(ArchiveRequiredError);
    await expect(requestAccountClosure(A.ctx, { confirmName: "Autre nom" })).rejects.toBeInstanceOf(
      AccountClosureError,
    );
    await expect(
      requestAccountClosure({ ...A.ctx, role: "admin" }, { confirmName: "Exportee" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("programme la fermeture à 30 jours, annulable", async () => {
    const t0 = new Date("2026-12-13T10:00:00Z");
    const r = await requestAccountClosure(A.ctx, { confirmName: "Exportee" }, undefined, t0);
    expect(r.eraseOn.toISOString()).toBe("2027-01-12T10:00:00.000Z");
    await expect(requestAccountClosure(A.ctx, { confirmName: "Exportee" })).rejects.toBeInstanceOf(AccountClosureError);
    expect((await cancelAccountClosure(A.ctx)).cancelled).toBe(true);
    const [o] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, A.org.id));
    expect(o!.closureRequestedAt).toBeNull();
  });

  it("le planificateur efface tout au 31e jour, pas avant ; l'autre organisation reste", async () => {
    const t0 = new Date("2026-12-13T10:00:00Z");
    await requestAccountClosure(A.ctx, { confirmName: "Exportee" }, undefined, t0);
    expect((await runAccountClosures(new Date("2027-01-10T10:00:00Z"))).closed).toBe(0);
    expect((await runAccountClosures(new Date("2027-01-12T10:00:01Z"))).closed).toBe(1);
    const [o] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, A.org.id));
    expect(o!.deletedAt).not.toBeNull();
    expect(
      (await db.select().from(schema.establishments).where(eq(schema.establishments.organizationId, A.org.id))).length,
    ).toBe(0);
    expect((await db.select().from(schema.employees).where(eq(schema.employees.organizationId, A.org.id))).length).toBe(
      0,
    );
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, A.userId));
    expect(u!.disabledAt).not.toBeNull();
    expect(u!.email).toMatch(/@altair\.invalid$/);
    expect(
      (await db.select().from(schema.establishments).where(eq(schema.establishments.organizationId, B.org.id))).length,
    ).toBe(1);
    const [n] = (
      await db.execute(
        sql`SELECT count(*)::int AS n FROM audit_log WHERE organization_id = ${A.org.id} AND action = 'organization.closed'`,
      )
    ).rows as { n: number }[];
    expect(n!.n).toBe(1);
  });

  it("effacement : un membre retiré avant la fermeture est effacé aussi, sauf s'il travaille ailleurs (C07-056)", async () => {
    const F = await makeTenant("Finie");
    await setup(F, "Finie");
    const add = async (email: string, organizationId = F.org.id) => {
      const [known] = await db.select().from(schema.users).where(eq(schema.users.email, email));
      const u =
        known ??
        (
          await db.insert(schema.users).values({ email, displayName: "Ancien Membre", passwordHash: "x" }).returning()
        )[0]!;
      const [m] = await db
        .insert(schema.memberships)
        .values({ userId: u.id, organizationId, role: "admin", allEstablishments: true })
        .returning();
      return { user: u.id, membership: m!.id };
    };
    const gone = await add("parti@test.local");
    const elsewhere = await add("ailleurs@test.local");
    await add("ailleurs@test.local", B.org.id);
    await removeMember(F.ctx, gone.membership);
    await removeMember(F.ctx, elsewhere.membership);
    // Prénom d'un salarié sur un compte de tablette : sans rattachement, il restait pour toujours (C14-129).
    const tablet = await tabletAccount(F.org.id);
    const other = await tabletAccount(B.org.id);
    await unzip(F);
    const t0 = new Date("2026-12-13T10:00:00Z");
    await requestAccountClosure(F.ctx, { confirmName: "Finie" }, undefined, t0);
    expect((await runAccountClosures(new Date(t0.getTime() + 31 * 86_400_000))).closed).toBe(1);
    const email = async (id: string) =>
      (await db.select({ e: schema.users.email }).from(schema.users).where(eq(schema.users.id, id)))[0]!.e;
    expect(await email(gone.user)).toMatch(/@altair\.invalid$/);
    expect(await email(elsewhere.user)).toBe("ailleurs@test.local");
    const shown = async (id: string) =>
      (await db.select({ n: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, id)))[0]!.n;
    expect(await shown(tablet)).toBe("Compte supprimé");
    expect(await shown(other)).toBe("Tom F. · Tablette HACCP Cuisine");
  });

  it("deux demandes en même temps : une seule programme la fermeture ; plus d'annulation après l'effacement (C07-031)", async () => {
    const D = await makeTenant("Double");
    await setup(D, "Double");
    await unzip(D);
    const twice = await Promise.allSettled([
      requestAccountClosure(D.ctx, { confirmName: "Double" }),
      requestAccountClosure(D.ctx, { confirmName: "Double" }),
    ]);
    expect(twice.filter((r) => r.status === "fulfilled").length).toBe(1);
    const lines = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, D.org.id), eq(schema.auditLog.action, "organization.closure_request")),
      );
    expect(lines.length).toBe(1);
    // L'effacement passe pendant que l'annulation attend : elle ne doit pas annoncer un compte resté ouvert.
    let cancel!: Promise<unknown>;
    await db.transaction(async (tx) => {
      await tx.update(schema.organizations).set({ deletedAt: new Date() }).where(eq(schema.organizations.id, D.org.id));
      cancel = cancelAccountClosure(D.ctx).then(
        () => "annulée",
        (e: unknown) => e,
      );
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(await cancel).toBeInstanceOf(AccountClosureError);
  });

  it("refuse la fermeture tant qu'un administrateur ALTAIR est membre, au lieu de promettre un effacement impossible (C14-127)", async () => {
    const G = await makeTenant("Accompagnee");
    await db
      .insert(schema.fileDownloads)
      .values({ organizationId: G.org.id, source: "organization_export", fileName: "g.zip", disposition: "zip" });
    const E = await makeTenant("Equipe");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, E.userId));
    await db.insert(schema.memberships).values({ organizationId: G.org.id, userId: E.userId, role: "admin" });
    await expect(requestAccountClosure(G.ctx, { confirmName: G.org.name })).rejects.toThrow(/administrateur ALTAIR/);
    await db
      .delete(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, G.org.id), eq(schema.memberships.userId, E.userId)));
    expect((await requestAccountClosure(G.ctx, { confirmName: G.org.name })).eraseOn).toBeInstanceOf(Date);
  });

  it("ne ferme jamais le compte de test interne", async () => {
    const T = await makeTenant("Interne");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    await db
      .insert(schema.fileDownloads)
      .values({ organizationId: T.org.id, source: "organization_export", fileName: "t.zip", disposition: "zip" });
    await expect(requestAccountClosure(T.ctx, { confirmName: "Interne" })).rejects.toBeInstanceOf(AccountClosureError);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { db, pool, schema } from "@/lib/db/pool";
import * as tables from "@/lib/db/schema";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { loadAccessContext } from "@/lib/services/core/access";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { createCustomer } from "@/lib/services/reservations/customers";
import { CUSTOMER_EXPORT_TABLES, EMPLOYEE_EXPORT_TABLES } from "@/lib/services/compliance/privacy-export-commun";
import { PrivacyError } from "@/lib/services/compliance/privacy-commun";
import {
  createPrivacyRequest,
  listPrivacyRequests,
  privacyTemplate,
  updatePrivacyRequest,
} from "@/lib/services/compliance/privacy";
import { exportCustomerData } from "@/lib/services/compliance/privacy-export-client";
import { exportEmployeeData } from "@/lib/services/compliance/privacy-export-salarie";
import { collectStream, zipStream, type ZipEntry } from "@/lib/files/zip";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { testJpeg, testPng } from "../fixtures/png";
import { abimer, makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string, estB: string, X: string, Y: string, Z: string, xCtx: AccessContext, yCtx: AccessContext;
const NIR = "185057800608491";
const META = { ip: "203.0.113.9", userAgent: "vitest" };
const PDF = (tag: string) => new Uint8Array([...new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`)]);

async function unzip(entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>) {
  const z = unzipSync(await collectStream(zipStream(entries)));
  return Object.fromEntries(Object.entries(z).map(([k, v]) => [k, v]));
}
const allText = (z: Record<string, Uint8Array>) =>
  Object.entries(z)
    .map(([k, v]) => `${k}\n${strFromU8(v)}`)
    .join("\n");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rgpd");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Rgpd Restauration SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rgpd Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rgpd Lyon" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre resto" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-01-05",
    position: "Serveur",
    weeklyHours: "35",
    hourlyRateGross: "12,5",
  } as const;
  X = (
    await createEmployee(A.ctx, {
      establishmentId: est1,
      team: "Salle",
      firstName: "Xavière",
      birthName: "Xunique",
      email: "xaviere@test.local",
      socialSecurity: NIR,
      contract,
    })
  ).id;
  Y = (
    await createEmployee(A.ctx, {
      establishmentId: est1,
      team: "Salle",
      firstName: "Yannick",
      birthName: "Ysecond",
      email: "yannick@test.local",
      contract,
    })
  ).id;
  Z = (
    await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Cuisine",
      firstName: "Zélie",
      birthName: "Ztroisieme",
      contract,
    })
  ).id;
  await createEmployee(B.ctx, {
    establishmentId: estB,
    team: "Salle",
    firstName: "Bertrand",
    birthName: "Bautreorga",
    contract,
  });
  for (const [emp, tag] of [
    [X, "x"],
    [Y, "y"],
  ] as const) {
    await createShift(A.ctx, {
      establishmentId: est1,
      employeeId: emp,
      date: "2026-11-23",
      startTime: "10:00",
      endTime: "15:00",
      note: `note planning ${tag}`,
    });
    await setAbsence(A.ctx, { employeeId: emp, date: "2026-11-25", kind: "conge_paye" });
    await uploadEmployeeFile(A.ctx, emp, {
      category: "bulletin",
      period: "2026-10",
      fileName: `bulletin-${tag}.xyz`,
      bytes: PDF(`bulletin ${tag}`),
    });
  }
  // Code PIN d'avant v0.598 (plus créé par ALTAIR, RHP-11) : toujours rendu dans l'export RGPD s'il en reste un.
  await db
    .insert(schema.clockPins)
    .values({ organizationId: A.org.id, employeeId: X, pinHash: "ancien-code-hache", updatedBy: A.userId });
  const act = async (emp: string, pw: string) => {
    const r = await grantEmployeeAccess(A.ctx, emp);
    const s = await acceptInvite(r.token!, pw, META);
    return (await loadAccessContext(s.userId, A.org.id))!;
  };
  xCtx = await act(X, "MotDePasseXav-2026");
  yCtx = await act(Y, "MotDePasseYan-2026");
});
afterAll(async () => {
  await pool.end();
});

describe("registre des demandes RGPD", () => {
  let req: string, orgLevel: string;
  it("création par la direction ; gérant et lecture seule refusés ; audit sans donnée personnelle", async () => {
    req = await createPrivacyRequest(A.ctx, {
      subjectKind: "salarie",
      employeeId: X,
      requestType: "acces",
      channel: "email",
      receivedOn: "2026-11-02",
      targetOn: "2026-11-30",
    });
    orgLevel = await createPrivacyRequest(A.ctx, {
      subjectKind: "autre",
      subjectLabel: "Ancien candidat (fictif)",
      requestType: "effacement",
      channel: "courrier",
      receivedOn: "2026-11-10",
    });
    for (const role of ["manager", "viewer", "accountant", "chef"] as const) {
      await expect(
        createPrivacyRequest(
          { ...A.ctx, role },
          {
            subjectKind: "autre",
            subjectLabel: "Test",
            requestType: "acces",
            channel: "email",
            receivedOn: "2026-11-02",
          },
        ),
      ).rejects.toThrow(PermissionDeniedError);
    }
    await expect(listPrivacyRequests({ ...A.ctx, role: "manager" })).rejects.toThrow(PermissionDeniedError);
    const rows = await listPrivacyRequests(A.ctx);
    expect(rows.find((r) => r.id === req)).toMatchObject({
      subjectLabel: "Xavière Xunique",
      establishmentId: est1,
      status: "recue",
      targetOn: "2026-11-30",
    });
    await expect(
      createPrivacyRequest(A.ctx, {
        subjectKind: "salarie",
        requestType: "acces",
        channel: "email",
        receivedOn: "2026-11-02",
      }),
    ).rejects.toThrow(/salarié/);
    await expect(
      createPrivacyRequest(A.ctx, {
        subjectKind: "autre",
        requestType: "acces",
        channel: "email",
        receivedOn: "2026-11-02",
      }),
    ).rejects.toThrow(/nom/);
    await expect(
      createPrivacyRequest(A.ctx, {
        subjectKind: "autre",
        subjectLabel: "x",
        requestType: "acces",
        channel: "email",
        receivedOn: "2026-11-02",
        targetOn: "2026-11-01",
      }),
    ).rejects.toThrow(/date visée/);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "privacy_request.create"), eq(schema.auditLog.entityId, req)));
    expect(JSON.stringify(audit!.after)).not.toContain("Xavière");
  });

  it("isolement : autre organisation et établissement non accessible", async () => {
    expect((await listPrivacyRequests(B.ctx)).map((r) => r.id)).toEqual([]);
    const lyon: AccessContext = { ...A.ctx, role: "director", establishmentIds: [est2] };
    const seen = (await listPrivacyRequests(lyon)).map((r) => r.id);
    expect(seen).not.toContain(req);
    expect(seen).not.toContain(orgLevel);
    expect((await listPrivacyRequests(A.ctx)).map((r) => r.id)).toEqual(expect.arrayContaining([req, orgLevel]));
    await expect(updatePrivacyRequest(lyon, req, { status: "en_cours" })).rejects.toThrow();
    await expect(updatePrivacyRequest(B.ctx, req, { status: "en_cours" })).rejects.toThrow(PrivacyError);
    await expect(
      createPrivacyRequest(lyon, {
        subjectKind: "autre",
        subjectLabel: "Sans établissement",
        requestType: "acces",
        channel: "oral",
        receivedOn: "2026-11-02",
      }),
    ).rejects.toThrow(/établissement/);
    await expect(
      createPrivacyRequest(lyon, {
        subjectKind: "salarie",
        employeeId: X,
        requestType: "acces",
        channel: "oral",
        receivedOn: "2026-11-02",
      }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("clôture : date de réponse obligatoire, « traitée par » posé automatiquement, refus motivé", async () => {
    await expect(updatePrivacyRequest(A.ctx, req, { status: "traitee" })).rejects.toThrow(/date de la réponse/);
    await expect(updatePrivacyRequest(A.ctx, req, { status: "traitee", respondedOn: "2026-10-01" })).rejects.toThrow(
      /précéder/,
    );
    await expect(
      updatePrivacyRequest(A.ctx, orgLevel, { status: "refusee", respondedOn: "2026-11-20" }),
    ).rejects.toThrow(/motif/);
    await updatePrivacyRequest(A.ctx, req, {
      status: "traitee",
      respondedOn: "2026-11-20",
      outcome: "Export remis en main propre",
    });
    const r = (await listPrivacyRequests(A.ctx, { status: "traitee" })).find((x) => x.id === req)!;
    expect(r).toMatchObject({ handledBy: A.userId, handledByName: "Rgpd", respondedOn: "2026-11-20" });
    await updatePrivacyRequest(A.ctx, orgLevel, {
      status: "refusee",
      respondedOn: "2026-11-21",
      outcome: "Aucune donnée détenue",
    });
    expect(
      await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "privacy_request.update")),
    ).toHaveLength(2);
    // La base refuse aussi une demande traitée sans date de réponse.
    await expect(
      db.insert(schema.privacyRequests).values({
        organizationId: A.org.id,
        subjectKind: "autre",
        subjectLabel: "x",
        requestType: "acces",
        channel: "email",
        receivedOn: "2026-11-01",
        status: "traitee",
      }),
    ).rejects.toThrow();
  });
});

describe("registre : cohérence statut, date de réponse, auteur", () => {
  it("rouvrir efface date de réponse et auteur ; modifier une demande close garde son auteur ; pas de réponse future ; date visée effaçable", async () => {
    const id = await createPrivacyRequest(A.ctx, {
      subjectKind: "autre",
      subjectLabel: "Cohérence (fictif)",
      requestType: "rectification",
      channel: "email",
      receivedOn: "2026-11-02",
      targetOn: "2026-11-25",
    });
    const row = async () =>
      (await db.select().from(schema.privacyRequests).where(eq(schema.privacyRequests.id, id)))[0]!;
    await expect(updatePrivacyRequest(A.ctx, id, { status: "traitee", respondedOn: "2099-01-01" })).rejects.toThrow(
      /futur/,
    );
    await updatePrivacyRequest(A.ctx, id, {
      status: "traitee",
      respondedOn: "2026-11-20",
      outcome: "Adresse corrigée",
    });
    const other: AccessContext = { ...A.ctx, userId: xCtx.userId, role: "owner" };
    await updatePrivacyRequest(other, id, {
      status: "traitee",
      respondedOn: "2026-11-20",
      outcome: "Adresse corrigée (précision)",
    });
    expect(await row()).toMatchObject({ handledBy: A.userId, outcome: "Adresse corrigée (précision)" });
    // Rouverte avec la date pré-remplie du formulaire : ni date de réponse, ni auteur.
    await updatePrivacyRequest(A.ctx, id, { status: "en_cours", respondedOn: "2026-11-20", targetOn: "2026-11-25" });
    expect(await row()).toMatchObject({
      status: "en_cours",
      respondedOn: null,
      handledBy: null,
      targetOn: "2026-11-25",
    });
    await updatePrivacyRequest(A.ctx, id, { status: "en_cours", targetOn: "" });
    expect((await row()).targetOn).toBeNull();
    await updatePrivacyRequest(A.ctx, id, { status: "en_cours", targetOn: "2026-11-28" });
    await updatePrivacyRequest(A.ctx, id, { status: "en_cours" });
    expect((await row()).targetOn).toBe("2026-11-28");
  });

  it("demande d'un salarié : toujours rangée sous l'établissement du salarié", async () => {
    const id = await createPrivacyRequest(A.ctx, {
      subjectKind: "salarie",
      employeeId: Z,
      establishmentId: est1,
      requestType: "acces",
      channel: "email",
      receivedOn: "2026-11-02",
    });
    expect(
      (await db.select().from(schema.privacyRequests).where(eq(schema.privacyRequests.id, id)))[0]!.establishmentId,
    ).toBe(est2);
    const paris: AccessContext = { ...A.ctx, role: "director", establishmentIds: [est1] };
    expect((await listPrivacyRequests(paris)).map((r) => r.id)).not.toContain(id);
  });
});

describe("export RGPD d'un salarié", () => {
  it("contient toutes SES données (NIR déchiffré), rien sur un collègue ni sur une autre organisation, aucune empreinte secrète", async () => {
    const [req] = (await listPrivacyRequests(A.ctx)).filter((r) => r.employeeId === X);
    const out = await exportEmployeeData(A.ctx, X, { requestId: req!.id, ip: "198.51.100.1" });
    expect(out.fileName).toMatch(/^rgpd-salarie-xaviere-xunique-\d{4}-\d{2}-\d{2}\.zip$/);
    const z = await unzip(out.entries);
    for (const f of [
      "LISEZMOI.txt",
      "fiche.json",
      "contrats.json",
      "contrats.csv",
      "planning.csv",
      "absences.csv",
      "pointages.csv",
      "code_pin.json",
      "fichiers.csv",
      "signatures.csv",
      "compte.json",
      "journal.csv",
      "demandes_rgpd.csv",
    ])
      expect(Object.keys(z), f).toContain(f);
    const fiche = JSON.parse(strFromU8(z["fiche.json"]!));
    expect(fiche).toMatchObject({ id: X, firstName: "Xavière", socialSecurityNumber: NIR, iban: null });
    expect(fiche.socialSecurityEnc).toBeUndefined();
    expect(Object.keys(z).filter((k) => k.startsWith("fichiers/"))).toEqual([expect.stringMatching(/\.pdf$/)]);
    expect(JSON.parse(strFromU8(z["code_pin.json"]!)).codePinDefini).toBe(true);
    expect(JSON.parse(strFromU8(z["compte.json"]!))).toMatchObject({
      email: "xaviere@test.local",
      roleDansOrganisation: "Salarié",
    });
    expect(strFromU8(z["LISEZMOI.txt"]!)).toContain("à vérifier avant transmission");
    const text = allText(z);
    for (const forbidden of [
      "Yannick",
      "Ysecond",
      Y,
      yCtx.userId,
      "Réponse secrète",
      "Zélie",
      Z,
      "Bertrand",
      "Bautreorga",
      B.org.id,
      "$argon2",
      "pinHash",
      "passwordHash",
      "pin_hash",
      "password_hash",
      "note planning",
    ]) {
      expect(text, forbidden).not.toContain(forbidden);
    }
    // Journal sans contenu avant/après.
    expect(strFromU8(z["journal.csv"]!)).not.toContain("{");
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.action, "privacy.export_employee"), eq(schema.auditLog.entityId, X))),
    ).toHaveLength(1);
    const [log] = await db
      .select()
      .from(schema.fileDownloads)
      .where(and(eq(schema.fileDownloads.source, "privacy_export"), eq(schema.fileDownloads.entityId, X)));
    expect(log).toMatchObject({ userId: A.userId, disposition: "zip", ip: "198.51.100.1" });
  });

  it("compte qui sert aussi ailleurs : ni appareils, ni adresse IP, ni dernière connexion (C13-186)", async () => {
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, X));
    const uid = e!.userId!;
    const vuLe = new Date("2026-10-07T21:14:00Z");
    await db.update(schema.users).set({ lastLoginAt: vuLe }).where(eq(schema.users.id, uid));
    await db.insert(schema.knownDevices).values({
      userId: uid,
      tokenHash: "empreinte-appareil-fictive",
      label: "Téléphone fictif",
      lastIp: "203.0.113.77",
    });
    const compte = async () => {
      const z = await unzip((await exportEmployeeData(A.ctx, X)).entries);
      return { texte: strFromU8(z["compte.json"]!), lisezMoi: strFromU8(z["LISEZMOI.txt"]!) };
    };
    // Compte de cette seule organisation : tout est joint.
    const seul = await compte();
    expect(seul.texte).toContain("203.0.113.77");
    expect(seul.texte).toContain("2026-10-07T21:14");
    // La même personne travaille aussi dans une autre organisation.
    await db.insert(schema.memberships).values({ organizationId: B.org.id, userId: uid, role: "staff" });
    try {
      const partage = await compte();
      for (const interdit of ["203.0.113.77", "Téléphone fictif", "2026-10-07", "doubleAuthentification"])
        expect(partage.texte, interdit).not.toContain(interdit);
      expect(partage.texte).toContain("roleDansOrganisation");
      expect(partage.lisezMoi).toContain("sert aussi dans une autre organisation");
    } finally {
      await db
        .delete(schema.memberships)
        .where(and(eq(schema.memberships.userId, uid), eq(schema.memberships.organizationId, B.org.id)));
      await db.delete(schema.knownDevices).where(eq(schema.knownDevices.userId, uid));
    }
  });

  it("remet ses photos et signatures de pointage, jamais celles d'un collègue (C12-135) ; sa photo de profil reste à elle (C13-187)", async () => {
    const at = new Date("2026-12-20T09:00:00Z");
    const pointer = async (employeeId: string, photo: Uint8Array, signature: Uint8Array) => {
      const [k] = await db
        .insert(schema.clockEvents)
        .values({
          organizationId: A.org.id,
          establishmentId: est1,
          employeeId,
          kind: "out",
          at,
          day: "2026-12-20",
          source: "borne",
          createdBy: A.userId,
          mealTaken: true,
        })
        .returning();
      const ligne = { eventId: k!.id, organizationId: A.org.id };
      await db.insert(schema.clockEventPhotos).values({ ...ligne, mime: "image/jpeg", data: Buffer.from(photo) });
      await db
        .insert(schema.clockEventSignatures)
        .values({ ...ligne, mime: "image/png", data: Buffer.from(signature) });
    };
    const photo = testJpeg(),
      signature = testPng(130, 41),
      collegue = testPng(77, 33);
    await pointer(X, photo, signature);
    await pointer(Y, photo, collegue);
    await db.insert(schema.userPhotos).values({ userId: xCtx.userId, data: Buffer.from(photo) });

    const out = await exportEmployeeData(A.ctx, X);
    const z = await unzip(out.entries);
    expect(Object.keys(z)).toHaveLength(out.count);
    expect(Object.keys(z).filter((n) => n.startsWith("pointages/"))).toEqual([
      "pointages/2026-12-20 photo.jpg",
      "pointages/2026-12-20 signature.png",
    ]);
    expect(Buffer.from(z["pointages/2026-12-20 photo.jpg"]!).equals(Buffer.from(photo))).toBe(true);
    expect(Buffer.from(z["pointages/2026-12-20 signature.png"]!).equals(Buffer.from(signature))).toBe(true);
    // « Vous seul la voyez » : l'archive passe par le responsable, elle dit où la personne la retrouve.
    expect(Object.keys(z).some((n) => n.startsWith("photo_de_profil"))).toBe(false);
    expect(strFromU8(z["LISEZMOI.txt"]!)).toContain("photo de profil, vue par la personne seule");
    expect(strFromU8(z["pointages_images.csv"]!)).toContain("2026-12-20T09:00:00.000Z");
    expect(strFromU8(z["pointages.csv"]!)).toMatch(/Repas pris sur place[\s\S]*oui/);
    expect(strFromU8(z["LISEZMOI.txt"]!)).toContain("pointages_images.csv");
    const chezY = await unzip((await exportEmployeeData(A.ctx, Y)).entries);
    expect(Buffer.from(chezY["pointages/2026-12-20 signature.png"]!).equals(Buffer.from(collegue))).toBe(true);
  });

  it("un fichier illisible (clé changée) est remplacé par un avis, le reste de l'archive est remis (C13-153)", async () => {
    await uploadEmployeeFile(A.ctx, Y, {
      category: "autre",
      title: "Lisible",
      fileName: "ok.pdf",
      bytes: PDF("lisible y"),
    });
    await abimer(and(eq(schema.employeeFiles.employeeId, Y), eq(schema.employeeFiles.category, "bulletin"))!);
    const z = await unzip((await exportEmployeeData(A.ctx, Y)).entries);
    const avis = Object.keys(z).filter((n) => n.endsWith("-illisible.txt"));
    expect(avis).toHaveLength(1);
    expect(strFromU8(z[avis[0]!]!)).toContain("n'a pas pu être relu");
    expect(allText(z)).toContain("lisible y");
    expect(z["fiche.json"]).toBeTruthy();
  });

  it("réservé à privacy.manage + team.sensitive, dans l'organisation et l'établissement", async () => {
    for (const role of ["manager", "accountant", "viewer", "staff"] as const)
      await expect(exportEmployeeData({ ...A.ctx, role }, X)).rejects.toThrow(PermissionDeniedError);
    await expect(exportEmployeeData(B.ctx, X)).rejects.toThrow(PrivacyError);
    await expect(exportEmployeeData({ ...A.ctx, role: "director", establishmentIds: [est2] }, X)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect((await exportEmployeeData({ ...A.ctx, role: "director" }, Z)).count).toBeGreaterThan(5);
    const [orgLevel] = (await listPrivacyRequests(A.ctx)).filter((r) => r.subjectKind === "autre");
    await expect(exportEmployeeData(A.ctx, X, { requestId: orgLevel!.id })).rejects.toThrow(/ne concerne pas/);
  });
});

describe("export RGPD d'un client", () => {
  let c1: string, c2: string;
  it("seulement les réservations, devis, demandes et campagnes de ce client ; montants repris tels qu'en base", async () => {
    c1 = (await createCustomer(A.ctx, { lastName: "Clientun", firstName: "Camille", email: "camille@test.local" })).id;
    c2 = (await createCustomer(A.ctx, { lastName: "Autreclient", firstName: "Dominique" })).id;
    const day = "2026-12-12",
      startsAt = new Date("2026-12-12T19:00:00Z"),
      endsAt = new Date("2026-12-12T21:00:00Z");
    for (const [cid, name] of [
      [c1, "Camille Clientun"],
      [c2, "Dominique Autreclient"],
    ] as const) {
      await db.insert(schema.reservations).values({
        organizationId: A.org.id,
        establishmentId: est1,
        customerId: cid,
        day,
        time: "20:00",
        startsAt,
        endsAt,
        covers: 2,
        name,
        createdBy: A.userId,
      });
      await db.insert(schema.leads).values({
        organizationId: A.org.id,
        establishmentId: est1,
        title: `Anniversaire ${name}`,
        contactName: name,
        customerId: cid,
        budgetTtc: "800.0000",
        createdBy: A.userId,
      });
    }
    await db.insert(schema.quotes).values({
      organizationId: A.org.id,
      establishmentId: est1,
      number: "DEV-2026-0001",
      title: "Repas de groupe",
      customerId: c1,
      clientName: "Camille Clientun",
      issuedOn: "2026-11-01",
      validUntil: "2026-12-01",
      totalHt: "1136.8182",
      totalVat: "113.6818",
      totalTtc: "1250.5000",
      createdBy: A.userId,
    });
    await db.insert(schema.quotes).values({
      organizationId: A.org.id,
      establishmentId: est1,
      number: "DEV-2026-0002",
      title: "Autre devis",
      customerId: c2,
      clientName: "Dominique Autreclient",
      issuedOn: "2026-11-01",
      validUntil: "2026-12-01",
      totalHt: "10.0000",
      totalVat: "1.0000",
      totalTtc: "11.0000",
      createdBy: A.userId,
    });
    const [camp] = await db
      .insert(schema.marketingCampaigns)
      .values({
        organizationId: A.org.id,
        establishmentId: est1,
        title: "Menu de fêtes",
        segment: "tous",
        subject: "Nos menus",
        body: "Bonjour",
      })
      .returning();
    await db.insert(schema.campaignRecipients).values([
      {
        organizationId: A.org.id,
        campaignId: camp!.id,
        customerId: c1,
        email: "camille@test.local",
        unsubscribeTokenHash: "h1-secret-token",
      },
      {
        organizationId: A.org.id,
        campaignId: camp!.id,
        customerId: c2,
        email: "dominique@test.local",
        unsubscribeTokenHash: "h2-secret-token",
      },
    ]);
    const out = await exportCustomerData(A.ctx, c1);
    const z = await unzip(out.entries);
    expect(Object.keys(z).sort()).toEqual([
      "LISEZMOI.txt",
      "campagnes.csv",
      "carte_fidelite.csv",
      "demandes_commerciales.csv",
      "demandes_rgpd.csv",
      "demandes_suivi.csv",
      "devis.csv",
      "devis.json",
      "fiche.json",
      "fidelite.csv",
      "liste_attente.csv",
      "reservations.csv",
      "whatsapp.csv",
    ]);
    const text = allText(z);
    for (const s of ["Camille Clientun", "DEV-2026-0001", "Menu de fêtes", "camille@test.local"])
      expect(text).toContain(s);
    for (const s of ["Dominique", "Autreclient", "DEV-2026-0002", c2, "h1-secret-token", "dominique@test.local"])
      expect(text, s).not.toContain(s);
    const [stored] = await db
      .select({ ttc: schema.quotes.totalTtc, ht: schema.quotes.totalHt })
      .from(schema.quotes)
      .where(eq(schema.quotes.number, "DEV-2026-0001"));
    expect(strFromU8(z["devis.csv"]!)).toContain(`;${stored!.ht};`);
    expect(strFromU8(z["devis.csv"]!)).toContain(`;${stored!.ttc};`);
    expect(JSON.parse(strFromU8(z["devis.json"]!))[0].totalTtc).toBe(stored!.ttc);
    expect(typeof JSON.parse(strFromU8(z["devis.json"]!))[0].totalTtc).toBe("string");
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.action, "privacy.export_customer"), eq(schema.auditLog.entityId, c1))),
    ).toHaveLength(1);
  });

  it("remet les notes de l'équipe, le suivi des demandes et la liste d'attente, retrouvées par le numéro aussi (C12-136)", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Clienttrois", firstName: "Sacha", phone: "0612345678" });
    const lead = (contactName: string, phone: string) =>
      db
        .insert(schema.leads)
        .values({
          organizationId: A.org.id,
          establishmentId: est1,
          title: `Groupe ${contactName}`,
          contactName,
          phone,
          notes: `note de ${contactName}`,
          createdBy: A.userId,
        })
        .returning();
    const [sien] = await lead("Sacha", "+33 6 12 34 56 78");
    const [autre] = await lead("Voisinage", "0698765432");
    const activite = { organizationId: A.org.id, kind: "appel", createdBy: A.userId } as const;
    await db.insert(schema.leadActivities).values([
      { ...activite, leadId: sien!.id, text: "préfère une table au calme" },
      { ...activite, leadId: autre!.id, text: "appel du voisinage" },
    ]);
    const attente = {
      organizationId: A.org.id,
      establishmentId: est1,
      day: "2026-12-30",
      covers: 2,
      createdBy: A.userId,
    };
    await db.insert(schema.reservationWaitlist).values([
      { ...attente, timeFrom: "19:00", timeTo: "21:00", name: "Sacha C.", phone: "06 12 34 56 78", note: "poussette" },
      { ...attente, timeFrom: "19:00", timeTo: "21:00", name: "Voisinage", phone: "0698765432", note: "fauteuil" },
    ]);
    const text = allText(await unzip((await exportCustomerData(A.ctx, c.id)).entries));
    for (const s of ["note de Sacha", "préfère une table au calme", "poussette"]) expect(text, s).toContain(s);
    for (const s of ["Voisinage", "voisinage", "fauteuil", "tokenHash"]) expect(text, s).not.toContain(s);
  });

  it("périmètre limité refusé ; gérant refusé ; client anonymisé : ce qui reste et la date d'anonymisation", async () => {
    await expect(exportCustomerData({ ...A.ctx, role: "director", establishmentIds: [est1] }, c1)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(exportCustomerData({ ...A.ctx, role: "manager" }, c1)).rejects.toThrow(PermissionDeniedError);
    await expect(exportCustomerData(B.ctx, c1)).rejects.toThrow(PrivacyError);
    await anonymizeCustomer(A.ctx, c2);
    const z = await unzip((await exportCustomerData(A.ctx, c2)).entries);
    const fiche = JSON.parse(strFromU8(z["fiche.json"]!));
    expect(fiche.anonymizedAt).toBeTruthy();
    expect(fiche.lastName).toBe("Client anonymisé");
    expect(strFromU8(z["LISEZMOI.txt"]!)).toContain("anonymisée");
    expect(strFromU8(z["devis.csv"]!)).toContain("DEV-2026-0002");
  });
});

describe("modèles et couverture", () => {
  it("modèles : bandeau « à valider », nom de l'organisation, réservés à privacy.view", async () => {
    const t = await privacyTemplate(A.ctx, "registre");
    expect(t.text).toContain("Modèle à valider par un professionnel");
    expect(t.text).toContain("Rgpd Paris");
    await expect(privacyTemplate({ ...A.ctx, role: "manager" }, "registre")).rejects.toThrow(PermissionDeniedError);
    await expect(privacyTemplate(A.ctx, "inconnu")).rejects.toThrow(PrivacyError);
  });

  it("toute table liée à un salarié ou à un client est incluse dans l'export ou exclue avec un motif", () => {
    for (const t of Object.values(tables as Record<string, unknown>).filter(
      (v): v is PgTable => v instanceof PgTable,
    )) {
      const c = getTableConfig(t);
      const cols = c.columns.map((x) => x.name);
      // Rattachée directement, ou par une autre ligne du salarié (photo d'un pointage…) : C12-135.
      const parLien = (fiche: string, colonne: string) =>
        c.foreignKeys.some((k) => {
          const cible = getTableConfig(k.reference().foreignTable);
          return cible.name === fiche || cible.columns.some((x) => x.name === colonne);
        });
      if (cols.includes("employee_id") || parLien("employees", "employee_id"))
        expect(EMPLOYEE_EXPORT_TABLES, `${c.name} (employee_id)`).toHaveProperty([c.name]);
      if (cols.includes("customer_id") || parLien("customers", "customer_id"))
        expect(CUSTOMER_EXPORT_TABLES, `${c.name} (customer_id)`).toHaveProperty([c.name]);
    }
    for (const x of [...Object.values(EMPLOYEE_EXPORT_TABLES), ...Object.values(CUSTOMER_EXPORT_TABLES)])
      expect(x.included ? x.file : x.reason).toBeTruthy();
  });
});

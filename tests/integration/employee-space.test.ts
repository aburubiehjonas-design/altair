import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { updateEmployer, generateOwnDocument } from "@/lib/services/team/hr-documents";
import { loadAccessContext } from "@/lib/services/core/access";
import { login } from "@/lib/services/core/auth";
import { SpaceError, sniffMime } from "@/lib/services/team/employee-commun";
import { acceptInvite, inviteInfo, inviteLinkStatus } from "@/lib/services/team/employee-invitations";
import {
  cancelAbsenceRequest,
  decideAbsenceRequest,
  listAbsenceRequests,
  myAbsenceRequests,
  pendingRequestCount,
  requestAbsence,
  requestProfileCorrection,
} from "@/lib/services/team/employee-demandes";
import {
  deleteEmployeeFile,
  myFiles,
  readEmployeeFile,
  uploadEmployeeFile,
  uploadEmployeeFileDetailed,
  listEmployeeFilesDetailed,
} from "@/lib/services/team/employee-fichiers";
import { directory, publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { employeeAccess, grantEmployeeAccess, revokeEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myProfile, updateMyContact } from "@/lib/services/team/employee-space";
import { CONTACT_FIELDS, readShownContact, shownContact, type ContactValues } from "@/lib/team/contact-shown";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { removeMember } from "@/lib/services/account/members";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, cook: string, waiter: string, other: string;
let cookCtx: AccessContext, waiterCtx: AccessContext;
const META = { ip: "203.0.113.9", userAgent: "vitest" };
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

const selfInput = (v: ContactValues) => Object.fromEntries(CONTACT_FIELDS.map((k) => [k, v[k] ?? ""]));

async function activate(employeeId: string, password: string) {
  const r = await grantEmployeeAccess(A.ctx, employeeId);
  expect(r.token).toBeTruthy();
  const s = await acceptInvite(r.token!, password, META);
  const ctx = await loadAccessContext(s.userId, A.org.id);
  return ctx!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Espace");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Espace Restauration SAS", legalForm: "SAS" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Espace Paris",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    })
  ).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Espace Lyon" })).id;
  const mk = (firstName: string, team: string, email: string | null, e = est) =>
    createEmployee(A.ctx, {
      establishmentId: e,
      team,
      gender: "F",
      firstName,
      birthName: "Exemple",
      email,
      birthDate: "1995-03-01",
      addressLine: "2 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: team === "Cuisine" ? "Commis" : "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    }).then((r) => r.id);
  cook = await mk("Inès", "Cuisine", "ines@test.local");
  waiter = await mk("Lou", "Salle", "lou@test.local");
  other = await mk("Zoé", "Salle", "zoe@test.local", est2);
});
afterAll(async () => {
  await pool.end();
});

describe("Accès salarié", () => {
  it("refuse sans e-mail et pour un rôle sans team.manage", async () => {
    const noMail = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Sans", birthName: "Mail" })
    ).id;
    await expect(grantEmployeeAccess(A.ctx, noMail)).rejects.toThrow(/e-mail/);
    await expect(grantEmployeeAccess({ ...A.ctx, role: "chef" }, cook)).rejects.toThrow(PermissionDeniedError);
    await expect(grantEmployeeAccess(B.ctx, cook)).rejects.toThrow(SpaceError);
  });

  it("crée le compte « Employé » limité à son établissement, lien d'invitation à usage unique", async () => {
    const r = await grantEmployeeAccess(A.ctx, cook);
    expect(r.token).toMatch(/^[\w-]{40,}$/);
    expect(await inviteInfo(r.token!)).toMatchObject({ email: "ines@test.local", organization: "Espace" });
    // Un nouveau lien (accès renvoyé, modules changés) ne casse pas le premier e-mail tant que le compte n'est pas créé (v0.530).
    const r2 = await grantEmployeeAccess(A.ctx, cook);
    expect(await inviteInfo(r.token!)).toMatchObject({ email: "ines@test.local" });
    expect(await inviteLinkStatus("jeton-inconnu")).toEqual({ status: "invalid" });
    // C07-069 : une invitation dépassée garde sa date, la fiche dit de la renvoyer au lieu de « Pas encore connecté ».
    const open = and(eq(schema.accountInvites.organizationId, A.org.id), isNull(schema.accountInvites.usedAt));
    const until = ((await employeeAccess(A.ctx, cook)) as { inviteUntil: Date }).inviteUntil;
    expect(until.getTime()).toBeGreaterThan(Date.now());
    const past = new Date(Date.now() - 3_600_000);
    await db.update(schema.accountInvites).set({ expiresAt: past }).where(open);
    expect(await employeeAccess(A.ctx, cook)).toMatchObject({ inviteUntil: past, lastLoginAt: null });
    await db.update(schema.accountInvites).set({ expiresAt: until }).where(open);
    await expect(acceptInvite(r2.token!, "court", META)).rejects.toThrow(/12 caractères/);
    const s = await acceptInvite(r.token!, "Marmite-Cuisine-26", META);
    expect(s.ok).toBe(true);
    // Accès créé : chaque lien de ce compte mène désormais à la connexion, aucun ne refixe le mot de passe.
    await expect(acceptInvite(r.token!, "Marmite-Cuisine-26", META)).rejects.toThrow(SpaceError);
    await expect(acceptInvite(r2.token!, "AutreMotDePasse-2026", META)).rejects.toThrow(SpaceError);
    expect(await inviteLinkStatus(r.token!)).toEqual({ status: "active" });
    expect(await inviteLinkStatus(r2.token!)).toEqual({ status: "active" });
    cookCtx = (await loadAccessContext(s.userId, A.org.id))!;
    expect(cookCtx.role).toBe("staff");
    expect(cookCtx.establishmentIds).toEqual([est]);
    expect((await login("ines@test.local", "Marmite-Cuisine-26", META)).ok).toBe(true);
    // Compte déjà utilisé : plus jamais de lien (pas de prise de contrôle).
    expect(await grantEmployeeAccess(A.ctx, cook)).toMatchObject({ token: null, reason: "existing" });
    expect(await employeeAccess(A.ctx, cook)).toMatchObject({
      linked: true,
      role: "staff",
      active: true,
      inviteUntil: null,
    });
  });

  it("ne génère jamais de lien pour un compte existant (ex. le gérant)", async () => {
    const boss = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Direction",
        firstName: "Patron",
        birthName: "Exemple",
        email: "espace-1@test.local",
      })
    ).id;
    const r = await grantEmployeeAccess(A.ctx, boss);
    expect(r.token).toBeNull();
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, A.userId));
    expect(m!.role).toBe("owner");
    await expect(revokeEmployeeAccess(A.ctx, boss)).rejects.toThrow(/propre accès/);
  });

  it("compte invité par une autre organisation : pas de lien, et retirer l'accès n'annule pas son invitation", async () => {
    // A invite Dan comme directeur ; il n'a pas encore cliqué. B a une fiche salarié avec la même adresse.
    const invA = await inviteMember(A.ctx, {
      name: "Dan",
      email: "dan-partage@test.local",
      role: "director",
      allEstablishments: true,
    });
    const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
    const estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre resto" })).id;
    const danB = (
      await createEmployee(B.ctx, {
        establishmentId: estB,
        team: "Salle",
        firstName: "Dan",
        birthName: "Exemple",
        email: "dan-partage@test.local",
      })
    ).id;
    // Compte d'une autre organisation : B ne peut pas le rattacher.
    await expect(grantEmployeeAccess(B.ctx, danB)).rejects.toThrow(/autre organisation/);
    // Compte partagé d'avant cette règle (donnée existante) : fiche reliée, pas de lien pour B.
    const [danU] = await db.select().from(schema.users).where(eq(schema.users.email, "dan-partage@test.local"));
    const [mB] = await db
      .insert(schema.memberships)
      .values({ userId: danU!.id, organizationId: B.org.id, role: "staff", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: mB!.id, establishmentId: estB });
    const g = await grantEmployeeAccess(B.ctx, danB);
    expect(g.token).toBeNull();
    expect(g.reason).toBe("shared_pending"); // jamais connecté et invité ailleurs : « mot de passe oublié »
    expect((await grantEmployeeAccess(B.ctx, danB)).token).toBeNull();
    expect(await employeeAccess(B.ctx, danB)).toMatchObject({
      linked: true,
      inviteUntil: null,
      shared: true,
      lastLoginAt: null,
    });
    await revokeEmployeeAccess(B.ctx, danB);
    // L'invitation de A n'a pas été annulée par B.
    expect(await inviteInfo(invA.token!)).toMatchObject({ email: "dan-partage@test.local" });
    expect((await acceptInvite(invA.token!, "MotDePasseDan-2026", META)).ok).toBe(true);
  });

  it("un salarié n'accède à rien de la direction", async () => {
    await expect(
      createShift(cookCtx, {
        establishmentId: est,
        employeeId: cook,
        date: "2026-11-23",
        startTime: "09:00",
        endTime: "15:00",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(listAbsenceRequests(cookCtx, [est])).rejects.toThrow(PermissionDeniedError);
    await expect(
      uploadEmployeeFile(cookCtx, cook, { category: "autre", fileName: "x.pdf", bytes: PDF }),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("Planning publié et annuaire", () => {
  it("rien tant que la semaine n'est pas publiée, puis tout le planning sans coût", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-11-23",
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: "30",
      tag: "Matin",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: waiter,
      date: "2026-11-23",
      startTime: "18:00",
      endTime: "23:30",
    });
    const draft = await publishedWeek(cookCtx, "2026-11-25");
    expect(draft.published).toBe(false);
    expect(draft.people).toEqual([]);
    await setWeekPublished(A.ctx, est, "2026-11-23", true);
    await db
      .update(schema.shifts)
      .set({ note: "Mot du responsable", noShow: true, validatedAt: new Date() })
      .where(eq(schema.shifts.organizationId, A.org.id));
    const w = await publishedWeek(cookCtx, "2026-11-25");
    expect(w.published).toBe(true);
    // Mot du responsable, « pas venu », heures validées d'un collègue : jamais transmis (tour 222).
    const seen = (me: boolean) => w.people.filter((p) => p.isMe === me).flatMap((p) => p.shifts);
    for (const s of seen(false))
      expect(s).toMatchObject({ note: null, noShow: false, validated: false, realMinutes: null });
    expect(seen(true)[0]).toMatchObject({ note: "Mot du responsable", noShow: true, validated: true });
    await db
      .update(schema.shifts)
      .set({ note: null, noShow: false, validatedAt: null })
      .where(eq(schema.shifts.organizationId, A.org.id));
    expect(w.people.map((p) => [p.firstName, p.isMe, p.minutes])).toEqual([
      ["Inès", true, 330],
      ["Lou", false, 330],
    ]);
    // Motif d'absence d'un collègue : jamais transmis ; le sien, si ; le repos hebdomadaire reste écrit.
    await db.insert(schema.planningAbsences).values(
      [
        { employeeId: waiter, date: "2026-11-24", kind: "maladie" as const },
        { employeeId: waiter, date: "2026-11-25", kind: "repos_hebdo" as const },
        { employeeId: cook, date: "2026-11-24", kind: "conge_paye" as const },
      ].map((a) => ({ ...a, organizationId: A.org.id, part: "journee" as const, createdBy: A.ctx.userId })),
    );
    const withAbs = await publishedWeek(cookCtx, "2026-11-25");
    const kindsOf = (first: string) => withAbs.people.find((p) => p.firstName === first)!.absences.map((a) => a.kind);
    expect(kindsOf("Lou").sort()).toEqual(["absent", "repos_hebdo"]);
    expect(kindsOf("Inès")).toEqual(["conge_paye"]);
    expect(JSON.stringify(withAbs)).not.toContain("maladie");
    await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.organizationId, A.org.id));
    // Horodatages retirés (publishedAt, changedAt) : « …:12.5xxZ » faisait échouer le test au hasard des secondes.
    expect(JSON.stringify(w).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "")).not.toMatch(/hourlyRate|cost|12\.5/);
  });

  it("annuaire : collègues de son établissement seulement, sans coordonnées", async () => {
    const d = await directory(cookCtx);
    expect(d.map((p) => p.firstName)).toEqual(["Inès", "Lou"]);
    expect(d[1]).toMatchObject({ position: "Serveuse", team: "Salle", userId: null });
    expect(Object.keys(d[0]!)).not.toContain("phone");
    expect((await directory(A.ctx, "zoé")).map((p) => p.firstName)).toEqual(["Zoé"]);
    // Tour 46 : nom puis prénom, comme sur les listes de paie.
    const zoe = d.find((p) => p.firstName === "Zoé") ?? (await directory(A.ctx, "zoé"))[0]!;
    expect((await directory(A.ctx, `${zoe.lastName} zoe`)).map((p) => p.firstName)).toEqual(["Zoé"]);
  });
});

describe("Profil, fichiers, attestation", () => {
  it("profil masqué, coordonnées modifiables et tracées", async () => {
    await updateEmployee(A.ctx, cook, {
      establishmentId: est,
      team: "Cuisine",
      gender: "F",
      firstName: "Inès",
      birthName: "Exemple",
      email: "ines@test.local",
      iban: "FR76 3000 6000 0112 3456 7890 189",
      notes: "note interne",
    });
    const p = await myProfile(cookCtx);
    expect(p!.iban).toMatch(/^•+0189$/);
    expect(p!.employee).not.toHaveProperty("notes");
    expect(p!.current?.position).toBe("Commis");
    await updateMyContact(cookCtx, { phone: "06 00 00 00 00", city: "Paris", emergencyContact: "Contact fictif" });
    // Tour 8 de l'appli Planning : un numéro ou un code postal impossible n'est plus enregistré.
    await expect(updateMyContact(cookCtx, { phone: "12" })).rejects.toThrow("Téléphone incomplet");
    await expect(updateMyContact(cookCtx, { postalCode: "abc" })).rejects.toThrow("Code postal");
    expect((await myProfile(cookCtx))!.employee.phone).toBe("+33600000000"); // rangé par la base (v0.461), affiché 06 00 00 00 00
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "employee.self_update"));
    expect(logs).toHaveLength(1);
    expect(await myProfile(B.ctx)).toBeNull();
    expect((await myProfile(A.ctx))!.employee.firstName).toBe("Patron");
    // Audit ChatGPT PEO-14 : demande de correction, journal sans le message.
    expect(await requestProfileCorrection(cookCtx, { field: "iban", message: "Nouvel IBAN, je vous l'apporte" })).toBe(
      "IBAN",
    );
    const cor = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "employee.correction_request"));
    expect(cor).toHaveLength(1);
    expect(JSON.stringify(cor[0]!.after)).not.toContain("apporte");
    await expect(requestProfileCorrection(cookCtx, { field: "salaire" })).rejects.toThrow();
    expect(await requestProfileCorrection(B.ctx, { field: "nom" }).catch((e) => e)).toBeInstanceOf(Error);
  });

  it("avenant à venir : le contrat du salarié n'affiche pas de fin (C02-189)", async () => {
    const C = schema.employeeContracts;
    const now = (await myProfile(cookCtx))!.current!;
    await db.update(C).set({ endDate: "2099-01-31", endReason: "avenant" }).where(eq(C.id, now.id));
    const { id: _id, ...fields } = now;
    const [av] = await db
      .insert(C)
      .values({ ...fields, amendsId: now.id, startDate: "2099-02-01", endDate: null, endReason: null })
      .returning();
    const p = (await myProfile(cookCtx))!;
    expect(p.current?.id).toBe(now.id);
    expect(p.currentEnd).toBeNull();
    expect(p.nextAmendment?.startDate).toBe("2099-02-01");
    // Avenant pendant l'essai : la fin d'essai du contrat d'embauche reste affichée (C02-191).
    await db.update(C).set({ trialEndDate: "2099-01-15", endDate: now.startDate }).where(eq(C.id, now.id));
    await db.update(C).set({ startDate: todayParis(), trialEndDate: null }).where(eq(C.id, av!.id));
    const during = (await myProfile(cookCtx))!;
    expect(during.current?.id).toBe(av!.id);
    // L'ancienneté lue par le salarié part de l'embauche, pas de l'avenant (C12-159).
    expect(during.hiredOn).toBe(now.startDate);
    expect(during.trialEndDate).toBe("2099-01-15");
    await db.delete(C).where(eq(C.id, av!.id));
    await db
      .update(C)
      .set({ trialEndDate: now.trialEndDate, endDate: now.endDate, endReason: now.endReason })
      .where(eq(C.id, now.id));
  });

  it("coordonnées ouvertes sur deux écrans : seuls les champs changés sont enregistrés (appli Planning, tour 44)", async () => {
    const e = (await myProfile(cookCtx))!.employee;
    const seen = { ...e, phone: "06 00 00 00 00" };
    const shown = readShownContact(shownContact(seen));
    // Le responsable change le téléphone et la rue pendant que le salarié a la page ouverte.
    await db
      .update(schema.employees)
      .set({ phone: "0611111111", addressLine: "1 rue Neuve" })
      .where(eq(schema.employees.id, cook));
    await updateMyContact(cookCtx, { ...selfInput(seen), emergencyContact: "Autre contact" }, db, shown);
    let now = (await myProfile(cookCtx))!.employee;
    expect(now).toMatchObject({ phone: "+33611111111", addressLine: "1 rue Neuve", emergencyContact: "Autre contact" });
    // L'adresse va d'un bloc.
    await updateMyContact(cookCtx, { ...selfInput(seen), city: "Lyon", postalCode: "69001" }, db, shown);
    now = (await myProfile(cookCtx))!.employee;
    expect(now).toMatchObject({ city: "Lyon", postalCode: "69001", addressLine: seen.addressLine });
    expect(now.phone).toBe("+33611111111");
    // Le responsable est prévenu de ce qui a changé, sans la valeur (tour 80) ; le même numéro retapé ne prévient personne.
    const told = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.kind, "fiche_completee"), eq(schema.notifications.userId, A.ctx.userId)))
      ).map((n) => n.body ?? "");
    const bodies = await told();
    expect(bodies.some((b) => b.includes("Modifié sur sa fiche : adresse."))).toBe(true);
    expect(bodies.some((b) => b.includes("Modifié sur sa fiche : personne à prévenir."))).toBe(true);
    expect(bodies.join()).not.toMatch(/Lyon|69001|Autre contact/);
    await updateMyContact(cookCtx, { ...selfInput(now), phone: "06 11 11 11 11" });
    expect(await told()).toHaveLength(bodies.length);
    expect(readShownContact("[1,2]")).toBeNull();
    expect(readShownContact("abîmé")).toBeNull();
  });

  it("fichiers : format contrôlé, visibles par le salarié concerné uniquement", async () => {
    expect(sniffMime(PDF)).toBe("application/pdf");
    expect(sniffMime(new Uint8Array([0x4d, 0x5a, 0, 0]))).toBeNull();
    await expect(
      uploadEmployeeFile(A.ctx, cook, { category: "bulletin", fileName: "b.pdf", bytes: PDF }),
    ).rejects.toThrow(/mois/);
    await expect(
      uploadEmployeeFile(A.ctx, cook, {
        category: "autre",
        fileName: "x.exe",
        bytes: new Uint8Array([0x4d, 0x5a, 0, 0]),
      }),
    ).rejects.toThrow(/Format/);
    await expect(
      uploadEmployeeFile(A.ctx, cook, {
        category: "autre",
        fileName: "big.pdf",
        bytes: new Uint8Array(5 * 1024 * 1024 + 1).fill(0x25),
      }),
    ).rejects.toThrow(/5 Mo/);
    const f1 = await uploadEmployeeFile(A.ctx, cook, {
      category: "bulletin",
      period: "2026-10",
      fileName: "bulletin-octobre.pdf",
      bytes: PDF,
    });
    const hidden = await uploadEmployeeFile(A.ctx, cook, {
      category: "autre",
      title: "Note interne",
      fileName: "n.pdf",
      bytes: PDF,
      visibleToEmployee: false,
    });
    const mine = await myFiles(cookCtx);
    expect(mine.map((f) => f.title)).toEqual(["Bulletin de paie 10/2026"]);
    expect((await readEmployeeFile(cookCtx, f1)).mime).toBe("application/pdf");
    await expect(readEmployeeFile(cookCtx, hidden)).rejects.toThrow(SpaceError);
    const waiterCtxTmp = await activate(waiter, "MotDePasseLou-2026");
    waiterCtx = waiterCtxTmp;
    await expect(readEmployeeFile(waiterCtx, f1)).rejects.toThrow(SpaceError);
    await expect(readEmployeeFile(B.ctx, f1)).rejects.toThrow(SpaceError);
    await deleteEmployeeFile(A.ctx, hidden);
    await expect(readEmployeeFile(A.ctx, hidden)).rejects.toThrow(SpaceError);
  });

  it("le salarié télécharge son attestation employeur", async () => {
    await updateEmployer(A.ctx, est, {
      representativeName: "Alex Exemple",
      representativeTitle: "Président",
      siret: "12345678900007",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    });
    const r = await generateOwnDocument(cookCtx, "attestation");
    expect(Buffer.from(r.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(r.fileName).toMatch(/^attestation-employeur-ines-/);
    await expect(generateOwnDocument(cookCtx, "certificat")).rejects.toThrow(/fin du contrat/);
  });
});

describe("Fichiers salariés : empreinte, doublons, santé, journal (v0.87)", () => {
  const bytesOf = (tag: string) => new Uint8Array([...PDF, ...new TextEncoder().encode(tag)]);
  const logsOf = (fileId: string) =>
    db
      .select()
      .from(schema.fileDownloads)
      .where(eq(schema.fileDownloads.entityId, fileId))
      .orderBy(schema.fileDownloads.createdAt);
  it("SHA-256 renseigné ; doublon exact signalé (même organisation), jamais bloquant", async () => {
    const b = bytesOf("attestation-unique");
    const first = await uploadEmployeeFileDetailed(A.ctx, cook, {
      category: "attestation",
      fileName: "att.pdf",
      bytes: b,
    });
    expect(first.duplicate).toBeNull();
    const [row] = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.id, first.id));
    expect(row!.sha256).toBe(createHash("sha256").update(b).digest("hex"));
    const again = await uploadEmployeeFileDetailed(A.ctx, waiter, {
      category: "attestation",
      title: "Copie",
      fileName: "att2.pdf",
      bytes: b,
    });
    expect(again.duplicate).toEqual({ id: first.id, title: "Attestation", employeeId: cook });
    // Gérant limité à l'autre établissement : le doublon existe mais n'est pas nommé.
    const lyon: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    expect(
      (await uploadEmployeeFileDetailed(lyon, other, { category: "attestation", fileName: "z.pdf", bytes: b }))
        .duplicate,
    ).toEqual({ hidden: true });
  });

  it("santé : refusée au gérant (lecture, liste, dépôt), permise au directeur et au salarié lui-même", async () => {
    const sante = await uploadEmployeeFile(A.ctx, cook, {
      category: "sante",
      title: "Visite d'information",
      fileName: "vip.pdf",
      bytes: bytesOf("sante"),
    });
    const manager: AccessContext = { ...A.ctx, role: "manager" };
    await expect(readEmployeeFile(manager, sante)).rejects.toThrow(SpaceError);
    const seen = await listEmployeeFilesDetailed(manager, cook);
    expect(seen.files.some((f) => f.id === sante)).toBe(false);
    // v0.611.5 : les bulletins, contrats et pièces déposés plus haut sont aussi cachés au gérant.
    expect(seen.hiddenCount).toBeGreaterThanOrEqual(1);
    await expect(
      uploadEmployeeFile(manager, cook, { category: "sante", fileName: "x.pdf", bytes: bytesOf("sante-2") }),
    ).rejects.toThrow(/santé/);
    expect((await readEmployeeFile({ ...A.ctx, role: "director" }, sante)).mime).toBe("application/pdf");
    expect((await readEmployeeFile(cookCtx, sante)).mime).toBe("application/pdf");
    expect((await listEmployeeFilesDetailed({ ...A.ctx, role: "director" }, cook)).hiddenCount).toBe(0);
    expect((await logsOf(sante)).map((l) => l.sensitivity)).toEqual(["restreint", "restreint"]);
    // « restreint » : aussi au journal d'audit (ADR-096), sans le titre du fichier.
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "file.download"), eq(schema.auditLog.entityId, cook)));
    expect(audits.filter((x) => (x.after as { fileId?: string }).fileId === sante)).toHaveLength(2);
    expect(JSON.stringify(audits.map((x) => x.after))).not.toContain("Visite");
    // Le gérant ne peut pas non plus supprimer un fichier de santé qu'il ne voit pas.
    await expect(deleteEmployeeFile(manager, sante)).rejects.toThrow(SpaceError);
    expect((await readEmployeeFile({ ...A.ctx, role: "director" }, sante)).mime).toBe("application/pdf");
  });

  it("bulletin : téléchargement tracé pour la direction et pour le salarié ; attestation non tracée", async () => {
    const bul = await uploadEmployeeFile(A.ctx, cook, {
      category: "bulletin",
      period: "2026-09",
      fileName: "bulletin-septembre.pdf",
      bytes: bytesOf("bulletin-09"),
    });
    await readEmployeeFile(A.ctx, bul, { disposition: "attachment", ip: "203.0.113.1" });
    await readEmployeeFile(cookCtx, bul);
    expect((await logsOf(bul)).map((l) => [l.userId, l.disposition, l.source, l.fileName])).toEqual([
      [A.userId, "attachment", "employee_file", "bulletin-septembre.pdf"],
      [cookCtx.userId, "inline", "employee_file", "bulletin-septembre.pdf"],
    ]);
    const att = await uploadEmployeeFile(A.ctx, cook, {
      category: "attestation",
      fileName: "a.pdf",
      bytes: bytesOf("attestation-2"),
    });
    await readEmployeeFile(cookCtx, att);
    expect(await logsOf(att)).toHaveLength(0);
    // Suppression inchangée : physique, avec ses garde-fous.
    await expect(deleteEmployeeFile({ ...A.ctx, role: "viewer" }, att)).rejects.toThrow(PermissionDeniedError);
    await deleteEmployeeFile(A.ctx, att);
    await expect(readEmployeeFile(A.ctx, att)).rejects.toThrow(SpaceError);
  });
});

describe("Demandes d'absence", () => {
  it("demande, annulation, acceptation qui pose l'absence, refus motivé", async () => {
    await expect(requestAbsence(cookCtx, { kind: "maladie", startDate: future(3) })).rejects.toThrow();
    await expect(requestAbsence(cookCtx, { kind: "conge_paye", startDate: "2020-01-01" })).rejects.toThrow(/passée/);
    await expect(
      requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(5), endDate: future(3) }),
    ).rejects.toThrow(/avant le premier/);
    const r1 = await requestAbsence(cookCtx, {
      kind: "conge_paye",
      startDate: future(10),
      endDate: future(12),
      comment: "Vacances",
    });
    // Double appui : la même demande n'est pas envoyée deux fois.
    await expect(
      requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(10), endDate: future(12) }),
    ).rejects.toThrow(/déjà envoyé/);
    const r2 = await requestAbsence(cookCtx, { kind: "indisponibilite", startDate: future(20), part: "matin" });
    const r3 = await requestAbsence(cookCtx, { kind: "recuperation", startDate: future(30) });
    expect(await pendingRequestCount(A.ctx)).toBe(3);
    expect(await pendingRequestCount(cookCtx)).toBe(0);
    const unread = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.kind, "absence_demande"), isNull(schema.notifications.readAt)))
      ).length;
    const before = await unread();
    await cancelAbsenceRequest(cookCtx, r3);
    // Annulation renvoyée après une coupure de réseau (tour 172) : confirmée, sans deuxième trace.
    await cancelAbsenceRequest(cookCtx, r3);
    expect(
      await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "absence_request.cancel")),
    ).toHaveLength(1);
    await expect(cancelAbsenceRequest(waiterCtx, r1)).rejects.toThrow(SpaceError);
    await decideAbsenceRequest(A.ctx, r1, true);
    // Même réponse renvoyée après une coupure : confirmée, le salarié n'est pas prévenu deux fois. L'inverse est refusé.
    const told = () => db.select().from(schema.notifications).where(eq(schema.notifications.kind, "absence_reponse"));
    const toldBefore = (await told()).length;
    expect(await decideAbsenceRequest(A.ctx, r1, true)).toEqual({ kept: [], notTold: null });
    expect(await told()).toHaveLength(toldBefore);
    await expect(decideAbsenceRequest(A.ctx, r1, false)).rejects.toThrow(/déjà été acceptée/);
    // Acceptée pendant que le salarié l'annule : il sait que ses jours sont posés.
    await expect(cancelAbsenceRequest(cookCtx, r1)).rejects.toThrow(/a déjà accepté/);
    // Congé accepté et au planning : la même demande n'a plus rien à obtenir. Des jours de plus restent demandables.
    await expect(
      requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(10), endDate: future(12) }),
    ).rejects.toThrow(/déjà acceptés/);
    await expect(requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(11) })).rejects.toThrow(
      /déjà acceptés/,
    );
    const longer = await requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(12), endDate: future(13) });
    await cancelAbsenceRequest(cookCtx, longer);
    // Retiré du planning après l'accord : le planning fait foi, la demande peut repartir.
    const P = schema.planningAbsences;
    const [gone] = await db
      .delete(P)
      .where(and(eq(P.date, future(11)), eq(P.kind, "conge_paye")))
      .returning();
    const again = await requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(11) });
    await cancelAbsenceRequest(cookCtx, again);
    await db.insert(P).values(gone!);
    await decideAbsenceRequest(A.ctx, r2, false, "Service complet ce jour-là");
    // Demandes annulée, acceptée et refusée : plus « non lues » chez les deux responsables.
    expect([before, await unread()]).toEqual([6, 0]);
    // Annulée pendant que le responsable décide : la demande est verrouillée par l'annulation en cours, la décision lit encore
    // « en attente », puis l'annulation est validée. La décision doit être refusée et rien ne doit être posé au planning.
    const r4 = await requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(40) });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE absence_requests SET status = 'annulee' WHERE id = $1", [r4]);
      const decision = decideAbsenceRequest(A.ctx, r4, true).then(
        () => "ok",
        (e: Error) => e.message,
      );
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query(
          "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()",
        );
        if (rows.length) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await client.query("COMMIT");
      expect(await decision).toMatch(/déjà été annulée par le salarié/);
    } finally {
      client.release();
    }
    expect(
      await db
        .select()
        .from(schema.planningAbsences)
        .where(eq(schema.planningAbsences.date, future(40))),
    ).toHaveLength(0);
    const abs = await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, cook));
    expect(abs.map((a) => a.kind)).toEqual(["conge_paye", "conge_paye", "conge_paye"]);
    const mine = await myAbsenceRequests(cookCtx);
    expect(Object.fromEntries(mine.map((m) => [m.id, m.status]))).toEqual({
      [r1]: "acceptee",
      [r2]: "refusee",
      [r3]: "annulee",
      [r4]: "annulee",
      [longer]: "annulee",
      [again]: "annulee",
    });
    expect(mine.find((m) => m.id === r2)!.decisionNote).toBe("Service complet ce jour-là");
    const list = await listAbsenceRequests(A.ctx, [est]);
    expect(list.pending).toHaveLength(0);
    expect(list.decided).toHaveLength(6);
    // Un jour demandé garde l'arrêt déjà posé : la réponse le dit, sans nommer l'arrêt (tour 84).
    const r5 = await requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(50), endDate: future(51) });
    await db.insert(P).values({ ...gone!, id: undefined, date: future(50), kind: "maladie" });
    await decideAbsenceRequest(A.ctx, r5, true);
    const answers = await db
      .select({ body: schema.notifications.body })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "absence_reponse"), eq(schema.notifications.userId, cookCtx.userId)));
    expect(answers.filter((n) => n.body?.includes("1 jour garde l'absence déjà posée au planning"))).toHaveLength(1);
  });

  it("après la fin du contrat : refusée avec la date, acceptée jusqu'au dernier jour ou si un contrat suit", async () => {
    const C = schema.employeeContracts;
    const [c] = await db.select().from(C).where(eq(C.employeeId, cook));
    await db
      .update(C)
      .set({ endDate: future(60) })
      .where(eq(C.id, c!.id));
    const fr = future(60).split("-").reverse().join("/");
    await expect(
      requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(59), endDate: future(61) }),
    ).rejects.toThrow(`Votre contrat se termine le ${fr}`);
    await cancelAbsenceRequest(cookCtx, await requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(60) }));
    const { id: _id, ...copy } = c!;
    const [next] = await db
      .insert(C)
      .values({ ...copy, startDate: future(61), endDate: null })
      .returning({ id: C.id });
    await cancelAbsenceRequest(cookCtx, await requestAbsence(cookCtx, { kind: "conge_paye", startDate: future(61) }));
    await db.delete(C).where(eq(C.id, next!.id));
    await db.update(C).set({ endDate: c!.endDate }).where(eq(C.id, c!.id));
  });

  it("un congé sans solde de plusieurs mois se demande et s'accepte en une fois (C02-279)", async () => {
    const ask = (kind: string, days: number) =>
      requestAbsence(cookCtx, { kind, startDate: future(200), endDate: future(200 + days - 1) });
    await expect(ask("conge_paye", 100)).rejects.toThrow("C'est trop long : demandez 62 jours au maximum.");
    await expect(ask("sans_solde", 367)).rejects.toThrow("C'est trop long : demandez un an au maximum.");
    await decideAbsenceRequest(A.ctx, await ask("sans_solde", 100), true);
    const P = schema.planningAbsences;
    const posted = await db
      .select({ date: P.date })
      .from(P)
      .where(and(eq(P.employeeId, cook), eq(P.kind, "sans_solde")));
    expect(posted.map((x) => x.date).sort()).toEqual(Array.from({ length: 100 }, (_, i) => future(200 + i)));
  });
});

describe("Retrait d'accès", () => {
  it("retirer l'accès ferme la porte", async () => {
    await revokeEmployeeAccess(A.ctx, waiter);
    expect(await loadAccessContext(waiterCtx.userId, A.org.id)).toBeNull();
    expect(await employeeAccess(A.ctx, waiter)).toMatchObject({ linked: true, active: false });
    void other;
  });

  it("retirer l'accès annule aussi les liens remplacés, jamais d'impasse sans explication", async () => {
    const lea = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Léa",
        birthName: "Exemple",
        email: "lea-retrait@test.local",
      })
    ).id;
    const l1 = await grantEmployeeAccess(A.ctx, lea);
    const l2 = await grantEmployeeAccess(A.ctx, lea);
    expect((await inviteLinkStatus(l1.token!)).status).toBe("ok");
    await revokeEmployeeAccess(A.ctx, lea);
    expect(await inviteLinkStatus(l1.token!)).toEqual({ status: "expired" });
    expect(await inviteLinkStatus(l2.token!)).toEqual({ status: "expired" });
    await expect(acceptInvite(l1.token!, "MotDePasseLea-2026", META)).rejects.toThrow(/plus valable/);
  });
});

describe("compte Cuisine (HACCP seulement)", () => {
  it("accès limité à l'HACCP de son établissement, modifiable ensuite", async () => {
    const { setEmployeeAccessKind } = await import("@/lib/services/team/employee-acces");
    const chefDePartie = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: "Sam",
        birthName: "Exemple",
        email: "sam@test.local",
      })
    ).id;
    const r = await grantEmployeeAccess(A.ctx, chefDePartie, undefined, "cuisine");
    const s = await acceptInvite(r.token!, "Cuisine-Test-2026!", META);
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    expect(ctx.role).toBe("cuisine");
    expect(ctx.establishmentIds).toEqual([est]);
    await setEmployeeAccessKind(A.ctx, chefDePartie, "staff");
    expect((await loadAccessContext(s.userId, A.org.id))!.role).toBe("staff");
    await expect(setEmployeeAccessKind(A.ctx, chefDePartie, "admin" as "staff")).rejects.toThrow(/invalide/);
  });
});

describe("Compte invité puis retiré, jamais connecté", () => {
  it("une autre organisation peut lui envoyer un lien d'activation", async () => {
    const inv = await inviteMember(A.ctx, {
      name: "Eve",
      email: "eve-retiree@test.local",
      role: "viewer",
      allEstablishments: true,
    });
    expect(inv.token).not.toBeNull();
    const [m] = await db
      .select()
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.users.email, "eve-retiree@test.local"));
    await removeMember(A.ctx, m!.memberships.id);
    const coB = await createCompany(B.ctx, { legalName: "Troisième SAS" });
    const estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Troisième resto" })).id;
    const eveB = (
      await createEmployee(B.ctx, {
        establishmentId: estB,
        team: "Salle",
        firstName: "Eve",
        birthName: "Exemple",
        email: "eve-retiree@test.local",
      })
    ).id;
    const r = await grantEmployeeAccess(B.ctx, eveB);
    expect(r.token).not.toBeNull();
  });

  it("une demande en attente reste en tête après des dizaines de demandes traitées (appli Planning, tour 34)", async () => {
    const [old] = await db
      .insert(schema.absenceRequests)
      .values({
        organizationId: A.org.id,
        employeeId: cook,
        kind: "conge_paye",
        startDate: future(300),
        endDate: future(301),
        createdBy: cookCtx.userId,
        createdAt: new Date("2020-01-01T10:00:00Z"),
      })
      .returning();
    await db.insert(schema.absenceRequests).values(
      Array.from({ length: 40 }, (_, i) => ({
        organizationId: A.org.id,
        employeeId: cook,
        kind: "repos_hebdo" as const,
        startDate: future(100 + i),
        endDate: future(100 + i),
        status: "acceptee" as const,
        createdBy: cookCtx.userId,
      })),
    );
    const mine = await myAbsenceRequests(cookCtx);
    const pending = mine.findIndex((m) => m.id === old!.id);
    expect(pending).toBeGreaterThanOrEqual(0);
    expect(mine.slice(0, pending).every((m) => m.status === "en_attente")).toBe(true);
    expect(mine.length).toBeGreaterThan(40);
  });
});

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { employeeAccess, grantEmployeeAccess, setEmployeePassword } from "@/lib/services/team/employee-acces";
import { myNightShiftOver, myPlanningWeek, publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { login } from "@/lib/services/core/auth";
import { loadAccessContext } from "@/lib/services/core/access";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const ids: Record<string, string> = {};
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12",
};
const MON = "2026-12-07";
const meta = { ip: "203.0.113.9", userAgent: "test" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MonPlanning");
  B = await makeTenant("AutreResto");
  const co = await createCompany(A.ctx, { legalName: "Planning SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Planning Paris" })).id;
  for (const [k, first, email] of [
    ["eva", "Eva", "eva@test.local"],
    ["leo", "Léo", "leo@test.local"],
    ["mia", "Mia", "mia@test.local"],
  ] as const) {
    ids[k] = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: first,
        birthName: "Exemple",
        email,
        contract,
      })
    ).id;
  }
});
afterAll(async () => {
  await pool.end();
});

async function ctxOf(employeeId: string): Promise<AccessContext> {
  const [e] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
}

describe("Application salarié « Mon planning » : accès créé par le responsable", () => {
  it("e-mail + mot de passe choisis par le responsable : connexion immédiate, sans lien d'invitation, planning seul", async () => {
    await expect(grantEmployeeAccess(A.ctx, ids.eva!, undefined, ["planning"], "12345")).rejects.toThrow(
      /12 caractères/,
    );
    const r = await grantEmployeeAccess(A.ctx, ids.eva!, undefined, ["planning"], "soleil75-paris");
    expect(r).toMatchObject({ token: null, reason: "password", passwordSet: true });
    expect((await login("eva@test.local", "soleil75-paris", meta)).ok).toBe(true);
    const c = await ctxOf(ids.eva!);
    expect(isPlanningOnly(c)).toBe(true);
    for (const p of ["haccp.view", "tasks.do", "cash.count", "feedback.use", "team.view"] as const)
      expect(hasPermission(c, p)).toBe(false);
    const acc = await employeeAccess(A.ctx, ids.eva!);
    expect(acc.linked && acc.parts).toEqual(["planning"]);
    const invites = await db
      .select()
      .from(schema.accountInvites)
      .where(eq(schema.accountInvites.organizationId, A.org.id));
    expect(invites.filter((i) => !i.usedAt)).toHaveLength(0);
  });

  it("le salarié ne voit que ses propres shifts, une fois la semaine publiée", async () => {
    await grantEmployeeAccess(A.ctx, ids.leo!, undefined, ["planning"], "leo-planning-2026");
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ids.eva!,
      date: MON,
      startTime: "10:00",
      endTime: "15:00",
      team: "Salle",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ids.leo!,
      date: MON,
      startTime: "18:00",
      endTime: "23:00",
      team: "Salle",
    });
    const eva = await ctxOf(ids.eva!);
    expect((await myPlanningWeek(eva, MON)).published).toBe(false);
    await setWeekPublished(A.ctx, est, MON, true);
    // Jours fériés de la semaine, selon le département du restaurant (26 décembre en Alsace-Moselle seulement).
    expect((await myPlanningWeek(eva, "2026-12-31")).holidays).toEqual({ "2027-01-01": "Jour de l'an" });
    expect((await myPlanningWeek(eva, "2026-12-23")).holidays).toEqual({ "2026-12-25": "Noël" });
    const E = schema.establishments;
    const [home] = await db.select().from(E).where(eq(E.id, est));
    await db.update(E).set({ postalCode: "67000" }).where(eq(E.id, est));
    expect((await myPlanningWeek(eva, "2026-12-23")).holidays).toEqual({
      "2026-12-25": "Noël",
      "2026-12-26": "Saint-Étienne",
    });
    await db.update(E).set({ postalCode: home!.postalCode }).where(eq(E.id, est));
    const w = await myPlanningWeek(eva, MON);
    expect(w.published).toBe(true);
    expect(w.shifts.map((s) => `${s.startTime}-${s.endTime}`)).toEqual(["10:00-15:00"]);
    expect(JSON.stringify(w)).not.toContain("Léo");
    expect(w.minutes).toBe(300);
  });

  // C10-179 : 100 collègues, 1 040 services relus à chaque ouverture pour n'afficher que les siens.
  it("ne lit que ses services, les mêmes que dans le planning de l'équipe", async () => {
    const eva = await ctxOf(ids.eva!);
    const lus: unknown[] = [];
    const vrai = Client.prototype.query as unknown as (...a: unknown[]) => unknown;
    const spy = vi.spyOn(Client.prototype, "query").mockImplementation(function (this: unknown, ...a: unknown[]) {
      const garder = (x: { rows?: unknown[] } | undefined) => void lus.push(...(x?.rows ?? []));
      const suite = a.at(-1);
      if (typeof suite === "function")
        return vrai.apply(this, [...a.slice(0, -1), (e: unknown, x: { rows?: unknown[] }) => (garder(x), suite(e, x))]);
      const r = vrai.apply(this, a);
      if (r instanceof Promise) void r.then(garder, () => {});
      return r;
    } as never);
    const seul = await myPlanningWeek(eva, MON).finally(() => spy.mockRestore());
    const equipe = await publishedWeek(eva, MON);
    const moi = equipe.people.find((p) => p.isMe)!;
    expect(equipe.people.map((p) => p.firstName).sort()).toEqual(["Eva", "Léo"]);
    expect(seul.shifts.map(({ place: _p, loan: _l, ...s }) => s)).toEqual(moi.shifts);
    expect(seul.absences).toEqual(moi.absences);
    expect(seul.notes).toEqual(equipe.notes);
    expect(lus.length).toBeGreaterThan(0);
    expect(JSON.stringify(lus)).toContain(ids.eva!);
    expect(JSON.stringify(lus)).not.toContain(ids.leo!);
  });

  it("mot de passe oublié : le responsable en choisit un nouveau, les sessions du salarié sont fermées", async () => {
    const before = await login("eva@test.local", "soleil75-paris", meta);
    expect(before.ok).toBe(true);
    await setEmployeePassword(A.ctx, ids.eva!, "nouveau-mot-2026");
    expect((await login("eva@test.local", "soleil75-paris", meta)).ok).toBe(false);
    expect((await login("eva@test.local", "nouveau-mot-2026", meta)).ok).toBe(true);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "employee.password_set")));
    expect(audit).toHaveLength(1);
    // C16-262 : le salarié l'apprend, et sait que ce n'est pas lui.
    const eva = await ctxOf(ids.eva!);
    const [n] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, eva.userId), eq(schema.notifications.kind, "compte_mot_de_passe")));
    expect(n!.title).toBe("Votre mot de passe a été changé");
    expect(n!.body).toMatch(/par un responsable de votre restaurant\. Demandez-lui le nouveau/);
    expect(n!.body).not.toContain("nouveau-mot-2026");
  });

  it("jamais le mot de passe d'un compte d'une autre organisation, ni d'un responsable", async () => {
    // Mia a déjà un compte, créé par une autre organisation et utilisé.
    const [u] = await db
      .insert(schema.users)
      .values({
        email: "mia@test.local",
        displayName: "Mia",
        passwordHash: "x",
        createdByOrganizationId: B.org.id,
        lastLoginAt: new Date(),
      })
      .returning();
    await db.insert(schema.memberships).values({ userId: u!.id, organizationId: B.org.id, role: "manager" });
    await expect(grantEmployeeAccess(A.ctx, ids.mia!, undefined, ["planning"], "pirate1")).rejects.toThrow();
    const [after] = await db
      .select({ h: schema.users.passwordHash })
      .from(schema.users)
      .where(eq(schema.users.id, u!.id));
    expect(after!.h).toBe("x");
    // Un responsable sans le droit de gérer l'équipe ne change aucun mot de passe.
    await expect(setEmployeePassword({ ...A.ctx, role: "staff" }, ids.eva!, "autre-mot-2026")).rejects.toThrow();
  });
});

describe("Application « Mon planning » : documents du salarié (v0.237)", () => {
  const pdf = (txt: string) => new TextEncoder().encode(`%PDF-1.4\n${txt}\n%%EOF`);

  it("le salarié voit et télécharge son contrat et ses fiches de paie, pas les documents masqués", async () => {
    const { uploadEmployeeFile, myFiles, readEmployeeFile } = await import("@/lib/services/team/employee-fichiers");
    await uploadEmployeeFile(A.ctx, ids.eva!, {
      category: "contrat",
      title: "Contrat CDI signé",
      fileName: "contrat.pdf",
      bytes: pdf("contrat"),
    });
    await uploadEmployeeFile(A.ctx, ids.eva!, {
      category: "bulletin",
      period: "2026-11",
      fileName: "bp.pdf",
      bytes: pdf("bp"),
    });
    await uploadEmployeeFile(A.ctx, ids.eva!, {
      category: "autre",
      title: "Note interne",
      fileName: "n.pdf",
      bytes: pdf("note"),
      visibleToEmployee: false,
    });
    await uploadEmployeeFile(A.ctx, ids.leo!, {
      category: "bulletin",
      period: "2026-11",
      fileName: "leo.pdf",
      bytes: pdf("leo"),
    });
    const eva = await ctxOf(ids.eva!);
    const files = await myFiles(eva);
    expect(files.map((f) => f.category).sort()).toEqual(["bulletin", "contrat"]);
    const got = await readEmployeeFile(eva, files.find((f) => f.category === "contrat")!.id, {
      disposition: "attachment",
    });
    expect(new TextDecoder().decode(got.data)).toContain("contrat");
    // Jamais le fichier d'un collègue.
    const leoFile = (await myFiles(await ctxOf(ids.leo!)))[0]!;
    await expect(readEmployeeFile(eva, leoFile.id)).rejects.toThrow(/introuvable/);
  });

  it("le salarié envoie un arrêt maladie : sur sa fiche, lisible par la direction, notification sans le motif", async () => {
    const { uploadMyFile, myFiles, listEmployeeFilesDetailed } = await import("@/lib/services/team/employee-fichiers");
    const eva = await ctxOf(ids.eva!);
    await expect(uploadMyFile(eva, { category: "bulletin", fileName: "x.pdf", bytes: pdf("x") })).rejects.toThrow(
      /type de document/,
    );
    await expect(
      uploadMyFile(eva, { category: "sante", fileName: "x.txt", bytes: new TextEncoder().encode("texte") }),
    ).rejects.toThrow(/prenez une photo ou choisissez un PDF/);
    const id = await uploadMyFile(eva, {
      category: "sante",
      title: "Arrêt du 8 au 12",
      fileName: "arret.jpg",
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
    });
    expect((await myFiles(eva)).some((f) => f.id === id)).toBe(true);
    expect((await listEmployeeFilesDetailed(A.ctx, ids.eva!)).files.some((f) => f.id === id)).toBe(true);
    // Un responsable sans données sensibles ne le voit pas (compté comme masqué).
    const manager = { ...A.ctx, role: "manager" as const };
    const m = await listEmployeeFilesDetailed(manager, ids.eva!);
    expect(m.files.some((f) => f.id === id)).toBe(false);
    expect(m.hiddenCount).toBeGreaterThanOrEqual(1);
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, A.org.id));
    const n = notes.find((x) => x.title.startsWith("Document déposé par Eva"));
    expect(n).toBeTruthy();
    expect(`${n!.title} ${n!.body}`).not.toMatch(/arrêt|maladie|santé/i);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "file.self_upload")));
    expect(audit).toHaveLength(1);
  });

  it("un document envoyé par erreur se retire dans les 24 heures, jamais celui d'un autre ni un ancien", async () => {
    const { uploadMyFile, myFiles, withdrawMyFile } = await import("@/lib/services/team/employee-fichiers");
    const eva = await ctxOf(ids.eva!),
      leo = await ctxOf(ids.leo!);
    const F = schema.employeeFiles;
    const alerts = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, A.org.id))).filter(
        (x) => x.title.startsWith("Document déposé par Léo") && !x.readAt,
      ).length;
    const send = (text = "erreur") => uploadMyFile(leo, { category: "autre", fileName: "x.pdf", bytes: pdf(text) });
    const first = await send(),
      second = await send("autre erreur");
    // Le même papier renvoyé après une coupure : dit franchement, le responsable ne le reçoit pas deux fois.
    await expect(send()).rejects.toThrow(/déjà dans vos documents/);
    expect(await alerts()).toBeGreaterThan(0);
    // Une collègue : même réponse que pour un numéro inventé (tour 256), et le document reste.
    await withdrawMyFile(eva, first);
    expect((await myFiles(leo)).map((f) => f.id)).toContain(first);
    await withdrawMyFile(leo, first);
    // Réponse perdue par une coupure, retrait refait (tour 199) : confirmé, pas renvoyé vers le responsable.
    await withdrawMyFile(leo, first);
    // L'autre document attend encore le responsable : son alerte reste.
    expect(await alerts()).toBeGreaterThan(0);
    await withdrawMyFile(leo, second);
    expect(await alerts()).toBe(0);
    const old = await send();
    await db
      .update(F)
      .set({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(F.id, old));
    expect((await myFiles(leo)).find((f) => f.id === old)?.canWithdraw).toBe(false);
    await expect(withdrawMyFile(leo, old)).rejects.toThrow(/ne peut plus/);
    // Exemplaire signé rangé au nom de la même personne (responsable qui signe sa propre demande) : jamais retirable.
    const [signed] = await db
      .insert(F)
      .values({
        organizationId: A.org.id,
        employeeId: ids.leo!,
        category: "autre",
        title: "Avenant (signé)",
        fileName: "avenant-signe.pdf",
        mime: "application/pdf",
        size: 4,
        data: Buffer.from("test"),
        sha256: "0".repeat(64),
        visibleToEmployee: true,
        uploadedBy: leo.userId,
      })
      .returning({ id: F.id });
    expect((await myFiles(leo)).find((f) => f.id === signed!.id)?.canWithdraw).toBe(false);
    await expect(withdrawMyFile(leo, signed!.id)).rejects.toThrow(/ne peut plus/);
    // Un document déposé par la direction ne se retire pas.
    const given = (await myFiles(leo)).filter((f) => f.id !== old);
    expect(given.length).toBeGreaterThan(0);
    expect(given.some((f) => f.canWithdraw)).toBe(false);
  });
});

describe("Service de la nuit", () => {
  it("départ pointé avant l'heure prévue : le service n'est plus « en cours »", async () => {
    const eva = await ctxOf(ids.eva!);
    const nuit = { date: "2026-12-10", startTime: "18:30", endTime: "02:00", validated: false, noShow: false };
    const pointe = (kind: string, at: string, status = "ok") =>
      db.insert(schema.clockEvents).values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: ids.eva!,
        kind,
        at: new Date(at),
        day: nuit.date,
        source: "borne",
        status,
        createdBy: A.userId,
      });
    expect(await myNightShiftOver(eva, nuit)).toBe(false);
    // Départ du midi : il ne finit pas le service du soir.
    await pointe("in", "2026-12-10T09:00:00Z");
    await pointe("out", "2026-12-10T13:30:00Z");
    expect(await myNightShiftOver(eva, nuit)).toBe(false);
    await pointe("in", "2026-12-10T17:30:00Z");
    // Départ annulé par le responsable : il ne compte pas.
    await pointe("out", "2026-12-10T22:00:00Z", "annule");
    expect(await myNightShiftOver(eva, nuit)).toBe(false);
    await pointe("out", "2026-12-10T23:30:00Z");
    expect(await myNightShiftOver(eva, nuit)).toBe(true);
    // Heures déjà validées, ou absence constatée.
    expect(await myNightShiftOver(eva, { ...nuit, date: "2026-12-11", noShow: true })).toBe(true);
    expect(await myNightShiftOver(eva, { ...nuit, date: "2026-12-11", validated: true })).toBe(true);
  });
});

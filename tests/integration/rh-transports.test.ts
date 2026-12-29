import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { addTransport } from "@/lib/services/team/employee-file";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import { TransportError } from "@/lib/services/team/transport-commun";
import { addPass, deletePass, reviewPass, transportBoard } from "@/lib/services/team/transport";
import { declareNoPass, myTransport, submitMyPass, withdrawMyPass } from "@/lib/services/team/transport-salarie";
import { runTransportReminders, sendTransportRequests } from "@/lib/services/team/transport-relances";
import { closeMonth, monthCloseView } from "@/lib/services/finance/month-close";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Le « PDF » est un en-tête minimal : seul le type de fichier compte ici.
const pdf = (seed: string) => ({
  fileName: `${seed}.pdf`,
  bytes: new TextEncoder().encode(`%PDF-1.4\n% ${seed}\n%%EOF`),
});
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, tom: string, sam: string, linaCtx: AccessContext;
const contract = { kind: "cdi" as const, startDate: "2026-01-01", weeklyHours: "35", hourlyRateGross: "12.50" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Transports");
  B = await makeTenant("TransportsAutre");
  const co = await createCompany(A.ctx, { legalName: "Transports SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Navigo" })).id;
  const mk = async (firstName: string, weeklyHours = "35") =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        email: `${firstName.toLowerCase()}@exemple.test`,
        contract: { ...contract, position: "Serveur", weeklyHours },
      })
    ).id;
  lina = await mk("Lina");
  tom = await mk("Tom");
  sam = await mk("Sam", "7");
  const g = await grantEmployeeAccess(A.ctx, lina);
  const s = await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" });
  linaCtx = (await loadAccessContext(s.userId, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("Navigo et transports", () => {
  it("annuel déposé par la direction : 1/12 par mois, aucune relance tant qu'il est valable", async () => {
    await addPass(
      A.ctx,
      tom,
      { kind: "navigo_annuel", amount: "1000", coverStart: "2026-01-01", coverEnd: "2026-12-31", verified: true },
      pdf("tom-annuel"),
    );
    const b = await transportBoard(A.ctx, est, "2026-06", "2026-06-10");
    const t = b.rows.find((r) => r.employeeId === tom)!;
    expect(t.status).toBe("valide");
    expect(t.payroll).toBe("41.67");
    expect(t.needsUpload).toBe(false);
    // Décembre : finit dans moins de 30 jours → demande ciblée, une seule fois.
    const dec = await transportBoard(A.ctx, est, "2026-12", "2026-12-10");
    expect(dec.rows.find((r) => r.employeeId === tom)!.status).toBe("expire_bientot");
    // C16-215 : Tom n'a pas l'appli, rien n'est noté comme demandé. Avec son accès, la demande part.
    const ask = () => sendTransportRequests(A.ctx, est, "2026-12", "2026-12-10");
    expect(await ask()).toEqual({ sent: 0, skipped: 0, noAccess: 1 });
    expect(await db.$count(schema.employeeTransportRequests)).toBe(0);
    const g = await grantEmployeeAccess(A.ctx, tom);
    await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.10", userAgent: "vitest" });
    expect(await ask()).toEqual({ sent: 1, skipped: 0, noAccess: 0 });
    const [demande] = await db
      .select({ title: schema.notifications.title, body: schema.notifications.body })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "justificatif_transport"));
    expect(demande).toMatchObject({
      title: "Votre abonnement de transport arrive à échéance",
      body: expect.stringContaining("Déposez le nouveau en photo"),
    });
    expect(await ask()).toEqual({ sent: 0, skipped: 1, noAccess: 0 });
  });

  it("le salarié dépose son Navigo mois : à vérifier, rien sur la paie avant validation", async () => {
    const r = await submitMyPass(
      linaCtx,
      { kind: "navigo_mois", amount: "90,80", coverStart: "2026-11-01", coverEnd: "2026-11-30" },
      pdf("lina-11"),
      "Lina Fictif",
    );
    expect(r.holderOk).toBe(true);
    let b = await transportBoard(A.ctx, est, "2026-11", "2026-11-15");
    expect(b.rows.find((x) => x.employeeId === lina)!.status).toBe("a_verifier");
    expect(b.rows.find((x) => x.employeeId === lina)!.payroll).toBe("0.00");
    // Le manager ne peut pas valider sans team.manage ; un autre client ne voit rien.
    await expect(reviewPass({ ...A.ctx, role: "viewer" }, r.id, { accept: true })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(reviewPass(B.ctx, r.id, { accept: true })).rejects.toThrow(TransportError);
    await expect(reviewPass(A.ctx, r.id, { accept: false, reason: " " })).rejects.toThrow(/motif/);
    await reviewPass(A.ctx, r.id, { accept: true });
    b = await transportBoard(A.ctx, est, "2026-11", "2026-11-15");
    expect(b.rows.find((x) => x.employeeId === lina)!.payroll).toBe("45.40");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "transport.pass_validate")));
    expect(audit).toHaveLength(1);
    // Décembre sans justificatif : manquant, puis « Je n'ai plus d'abonnement » arrête les demandes.
    const dec = await transportBoard(A.ctx, est, "2026-12", "2026-12-05");
    expect(dec.rows.find((x) => x.employeeId === lina)!.status).toBe("manquant");
    await declareNoPass(linaCtx, "2026-12");
    const after = await transportBoard(A.ctx, est, "2026-12", "2026-12-05");
    expect(after.rows.find((x) => x.employeeId === lina)!.status).toBe("non_concerne");
    expect((await myTransport(linaCtx, "2026-12-05")).state.status).toBe("non_concerne");
  });

  it("temps partiel sous le mi-temps : prorata R3261-9 ; doublon compté une fois", async () => {
    await addPass(
      A.ctx,
      sam,
      { kind: "navigo_mois", amount: "90.80", coverStart: "2026-11-01", coverEnd: "2026-11-30", verified: true },
      pdf("sam-11"),
    );
    const dup = await addPass(
      A.ctx,
      sam,
      { kind: "navigo_mois", amount: "90.80", coverStart: "2026-11-01", coverEnd: "2026-11-30", verified: true },
      pdf("sam-11"),
    );
    expect(dup.duplicateFile).toBe(true);
    const b = await transportBoard(A.ctx, est, "2026-11", "2026-11-15");
    const s = b.rows.find((x) => x.employeeId === sam)!;
    expect(s.payroll).toBe("18.16");
    expect(s.issues.join(" ")).toMatch(/deux fois/);
    await deletePass(A.ctx, dup.id);
  });

  it("refus de saisies hors règles", async () => {
    await expect(
      addPass(
        A.ctx,
        tom,
        {
          kind: "navigo_mois",
          amount: "90.80",
          coverStart: "2026-11-01",
          coverEnd: "2026-11-30",
          employerRatePct: "40",
        },
        null,
      ),
    ).rejects.toThrow(/50 %/);
    await expect(
      addPass(A.ctx, tom, { kind: "navigo_mois", amount: "0", coverStart: "2026-11-01", coverEnd: "2026-11-30" }, null),
    ).rejects.toThrow(TransportError);
  });

  it("fin de mois : colonne Transport calculée, puis « Transmis » ou « À régulariser »", async () => {
    const v = await monthCloseView(A.ctx, est, "2026-11");
    const linaRow = v.rows.find((r) => r.employeeId === lina);
    // Lina n'a pas d'heures ce mois-ci : elle n'apparaît que par le montant de transport.
    expect(linaRow?.values.transport).toBe("Navigo mois 45,40 €");
    expect(v.rows.find((r) => r.employeeId === sam)?.values.transport).toContain("40 %");
    await closeMonth(A.ctx, { establishmentId: est, month: "2026-11" });
    let b = await transportBoard(A.ctx, est, "2026-11", "2026-12-02");
    expect(b.rows.find((x) => x.employeeId === lina)!.status).toBe("transmis");
    // Un Vélib' validé après l'envoi : rien n'est réécrit, la ligne passe « À régulariser ».
    await addPass(
      A.ctx,
      lina,
      { kind: "velo_public", amount: "37.20", coverStart: "2026-11-01", coverEnd: "2027-10-31", verified: true },
      null,
    );
    b = await transportBoard(A.ctx, est, "2026-11", "2026-12-02");
    expect(b.rows.find((x) => x.employeeId === lina)!.status).toBe("a_regulariser");
    const v2 = await monthCloseView(A.ctx, est, "2026-11");
    expect(v2.changes.some((c) => c.employeeId === lina && c.field === "transport")).toBe(true);
  });

  it("montants masqués sans données sensibles", async () => {
    const b = await transportBoard({ ...A.ctx, role: "manager" }, est, "2026-11", "2026-11-15");
    expect(b.sensitive).toBe(false);
    expect(b.rows.every((r) => r.payroll === null && r.passes.every((p) => p.amount === null))).toBe(true);
  });

  it("relance automatique : seulement les titres utiles, une fois par mois, jamais la nuit", async () => {
    const g = await grantEmployeeAccess(A.ctx, sam);
    await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.11", userAgent: "vitest" });
    // 3 janvier : un mensuel manquant n'est pas encore dû ; l'annuel de Tom est terminé mais attend aussi le 5.
    expect(await runTransportReminders(new Date("2027-01-03T09:00:00Z"), 10, db, { force: true })).toEqual({
      sent: 0,
      establishments: 1,
    });
    expect(await runTransportReminders(new Date("2027-01-06T21:30:00Z"), 22, db, { force: true })).toEqual({
      sent: 0,
      establishments: 0,
    });
    // Accès arrêté : la demande du mois n'est pas notée comme envoyée (C16-161).
    await accesArrete(A.org.id, true);
    expect((await runTransportReminders(new Date("2027-01-06T09:00:00Z"), 10, db, { force: true })).sent).toBe(0);
    await accesArrete(A.org.id, false);
    const r = await runTransportReminders(new Date("2027-01-06T09:00:00Z"), 10, db, { force: true });
    expect(r.sent).toBe(2);
    const rows = await db
      .select()
      .from(schema.employeeTransportRequests)
      .where(eq(schema.employeeTransportRequests.month, "2027-01"));
    expect(rows.map((x) => x.employeeId).sort()).toEqual([sam, tom].sort());
    expect(rows.every((x) => x.sentBy === null)).toBe(true);
    // Lina a répondu « Je n'ai plus d'abonnement » : rien. Deuxième passe : aucun doublon.
    expect((await runTransportReminders(new Date("2027-01-07T09:00:00Z"), 10, db, { force: true })).sent).toBe(0);
    // Même jour sans force : la passe est déjà faite.
    expect((await runTransportReminders(new Date("2027-01-07T10:00:00Z"), 11)).sent).toBe(0);
  });

  it("seconde relance : une demande sans réponse depuis 7 jours est rappelée une seule fois", async () => {
    // 6 jours après la demande du 06/01 : trop tôt.
    expect((await runTransportReminders(new Date("2027-01-12T09:00:00Z"), 10, db, { force: true })).sent).toBe(0);
    // 7 jours : Tom et Sam reçoivent un rappel, noté au journal.
    expect((await runTransportReminders(new Date("2027-01-13T09:00:00Z"), 10, db, { force: true })).sent).toBe(2);
    const again = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "transport.request_again"),
        ),
      );
    expect(again.map((a) => a.entityId).sort()).toEqual([sam, tom].sort());
    // Jamais de troisième envoi.
    expect((await runTransportReminders(new Date("2027-01-20T09:00:00Z"), 10, db, { force: true })).sent).toBe(0);
  });

  it("panne pendant la relance : signalée, refaite une heure après et pas à chaque minute, sans doublon (C12-035)", async () => {
    const R = schema.employeeTransportRequests;
    const sent = () => db.$count(R, eq(R.month, "2027-02"));
    const at = (hhmm: string) => new Date(`2027-02-08T${hhmm}:00Z`);
    await pool.query(
      `CREATE FUNCTION panne_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$;
       CREATE TRIGGER panne_test BEFORE INSERT ON employee_transport_requests FOR EACH ROW EXECUTE FUNCTION panne_test();`,
    );
    try {
      await expect(runTransportReminders(at("09:00"), 10)).rejects.toThrow(/relances transport.*en échec/);
    } finally {
      await pool.query("DROP TRIGGER panne_test ON employee_transport_requests; DROP FUNCTION panne_test();");
    }
    expect(await sent()).toBe(0);
    expect(await runTransportReminders(at("09:01"), 10)).toEqual({ sent: 0, establishments: 0 });
    const r = await runTransportReminders(at("10:00"), 11);
    expect(r.sent).toBeGreaterThan(0);
    expect(await sent()).toBe(r.sent);
    expect(await runTransportReminders(at("11:30"), 12)).toEqual({ sent: 0, establishments: 0 });
  });

  it("le salarié retire son envoi non vérifié : la demande redevient ouverte, l'alerte du responsable tombe", async () => {
    const R = schema.employeeTransportRequests;
    const month = { coverStart: "2027-12-01", coverEnd: "2027-12-31" };
    const send = (amount: string) =>
      submitMyPass(linaCtx, { kind: "navigo_mois", amount, ...month }, pdf(`lina-12-${amount}`));
    const unread = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.kind, "transport_depose"), isNull(schema.notifications.readAt)))
      ).filter((n) => n.href?.includes("mois=2027-12")).length;
    const answer = async () =>
      (
        await db
          .select()
          .from(R)
          .where(and(eq(R.employeeId, lina), eq(R.month, "2027-12")))
      )[0]?.answer;
    await db.insert(R).values({ organizationId: A.org.id, employeeId: lina, month: "2027-12", reason: "manquant" });
    const wrong = await send("908");
    expect(await answer()).toBe("depose");
    expect(await unread()).toBeGreaterThan(0);
    // C02-105 : refusé par le responsable, il ne répond plus à la demande ; un nouvel envoi y répond.
    await reviewPass(A.ctx, wrong.id, { accept: false, reason: "Photo illisible" });
    expect((await answer()) ?? null).toBeNull();
    await db
      .update(schema.employeeTransportPasses)
      .set({ review: "a_verifier" })
      .where(eq(schema.employeeTransportPasses.id, wrong.id));
    await db
      .update(R)
      .set({ answer: "depose" })
      .where(and(eq(R.employeeId, lina), eq(R.month, "2027-12")));
    const mine = (await myTransport(linaCtx, "2027-12-05")).passes;
    expect(mine.find((p) => p.id === wrong.id)!.canWithdraw).toBe(true);
    expect(mine.filter((p) => p.review === "valide").some((p) => p.canWithdraw)).toBe(false);
    await expect(withdrawMyPass(B.ctx, wrong.id)).rejects.toThrow();
    await withdrawMyPass(linaCtx, wrong.id);
    expect([(await answer()) ?? null, await unread()]).toEqual([null, 0]);
    // Réponse perdue par une coupure, retrait refait (tour 199) : confirmé, pas refusé.
    await withdrawMyPass(linaCtx, wrong.id);
    await expect(withdrawMyPass(linaCtx, "abc")).rejects.toThrow(/introuvable/);
    // Deux envois pour le même mois : retirer le premier laisse la demande répondue et l'alerte du second.
    const first = await send("908");
    const second = await send("90,80");
    // Le même, renvoyé après une coupure ou avec les dates oubliées : dit franchement, pas de titre en double (tour 61).
    await expect(send("90,80")).rejects.toThrow(
      /déjà envoyé ce justificatif, du 01\/12\/2027 au 31\/12\/2027.*retirez/,
    );
    await withdrawMyPass(linaCtx, first.id);
    expect(await answer()).toBe("depose");
    expect(await unread()).toBeGreaterThan(0);
    // Validé par le responsable : il ne se retire plus.
    const told = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(
            and(
              eq(schema.notifications.kind, "justificatif_transport"),
              eq(schema.notifications.userId, linaCtx.userId),
            ),
          )
      )
        .filter((n) => n.title.includes("corrigé"))
        .map((n) => n.body);
    await reviewPass(A.ctx, second.id, { accept: true });
    expect(await told()).toEqual([]);
    // Prix et dates corrigés par le responsable : le salarié l'apprend, sans montant dans l'alerte (tour 82).
    await reviewPass(A.ctx, second.id, { accept: true, changes: { amount: "88,80", coverEnd: "2027-12-30" } });
    expect(await told()).toEqual([expect.stringMatching(/a corrigé le prix et les dates\. Vérifiez/)]);
    await expect(withdrawMyPass(linaCtx, second.id)).rejects.toThrow(/en vérification/);
  });

  it("envoi du salarié supprimé par un responsable : il l'apprend et la demande redevient ouverte, sauf doublon (C16-261)", async () => {
    const R = schema.employeeTransportRequests,
      N = schema.notifications;
    const month = { coverStart: "2028-02-01", coverEnd: "2028-02-29" };
    const send = (amount: string) =>
      submitMyPass(linaCtx, { kind: "navigo_mois", amount, ...month }, pdf(`lina-02-${amount}`));
    const told = async () =>
      (await db.select({ title: N.title, userId: N.userId }).from(N)).filter((n) => /transport supprimé/.test(n.title));
    const answer = async () =>
      (
        await db
          .select()
          .from(R)
          .where(and(eq(R.employeeId, lina), eq(R.month, "2028-02")))
      )[0]!.answer;
    await db.insert(R).values({ organizationId: A.org.id, employeeId: lina, month: "2028-02", reason: "manquant" });
    const first = await send("90.80");
    const second = await send("91.80");
    await deletePass(A.ctx, first.id);
    expect([await answer(), await told()]).toEqual(["depose", []]);
    await deletePass(A.ctx, second.id);
    expect([await answer(), await told()]).toEqual([
      null,
      [{ title: "Justificatif de transport supprimé", userId: linaCtx.userId }],
    ]);
  });

  it("valider sans voir le taux ne le ramène pas à 50 % (C02-136)", async () => {
    const { id } = await addPass(
      A.ctx,
      lina,
      {
        kind: "navigo_mois",
        amount: "90,80",
        coverStart: "2028-03-01",
        coverEnd: "2028-03-31",
        employerRatePct: "75",
      },
      null,
    );
    const manager = { ...A.ctx, role: "manager" as const };
    const seen = (await transportBoard(manager, est, "2028-03", "2028-03-10")).rows.find((r) => r.employeeId === lina)!;
    expect(seen.passes.find((p) => p.id === id)).toMatchObject({ rate: null, amount: null });
    await reviewPass(manager, id, { accept: true, changes: { employerRatePct: "50" } });
    const rate = async () =>
      (await db.select().from(schema.employeeTransportPasses).where(eq(schema.employeeTransportPasses.id, id)))[0]!
        .employerRatePct;
    expect(Number(await rate())).toBe(75);
    // La direction, qui voit le taux, peut le changer.
    await reviewPass(A.ctx, id, { accept: true, changes: { employerRatePct: "60" } });
    expect(Number(await rate())).toBe(60);
  });

  it("demande de décembre ouverte en janvier : le formulaire propose décembre, et tout se ferme (C02-121)", async () => {
    const mia = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Mia",
        birthName: "Fictif",
        email: "mia@exemple.test",
        contract: { ...contract, position: "Serveuse" },
      })
    ).id;
    const g = await grantEmployeeAccess(A.ctx, mia);
    const s = await acceptInvite(g.token!, "MotDePasse-Mia-1", { ip: "203.0.113.9", userAgent: "vitest" });
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    const mois = (m: string, fin: string) =>
      ({ kind: "navigo_mois", amount: "90,80", coverStart: `${m}-01`, coverEnd: `${m}-${fin}` }) as const;
    await addPass(A.ctx, mia, { ...mois("2026-10", "31"), verified: true }, pdf("mia-10"));
    const R = schema.employeeTransportRequests;
    const demande = (month: string, reason: string) =>
      db.insert(R).values({ organizationId: A.org.id, employeeId: mia, month, reason, sentBy: null });
    await demande("2026-11", "manquant");
    await demande("2026-12", "manquant");
    expect(await myTransport(ctx, "2027-01-02")).toMatchObject({
      askedMonth: "2026-12",
      openRequest: { month: "2026-12" },
    });
    // Justificatif de décembre remis à la direction : la page ne le redemande plus.
    await addPass(A.ctx, mia, { ...mois("2026-12", "31"), verified: true }, pdf("mia-12"));
    expect((await myTransport(ctx, "2027-01-02")).askedMonth).toBe("2026-11");
    // « Je n'ai plus d'abonnement » : plus aucune demande, celle de novembre comprise.
    await declareNoPass(ctx, "2027-01");
    const fin = await myTransport(ctx, "2027-01-02");
    expect([fin.openRequest, fin.state.needsUpload, fin.askedMonth]).toEqual([null, false, "2027-01"]);
  });

  it("annuel bientôt fini : le formulaire propose le mois qui suit, puis le mois en cours une fois fini (C02-121)", async () => {
    const leo = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Léo",
        birthName: "Fictif",
        email: "leo@exemple.test",
        contract: { ...contract, position: "Serveur" },
      })
    ).id;
    const g = await grantEmployeeAccess(A.ctx, leo);
    const s = await acceptInvite(g.token!, "MotDePasse-Leo-1", { ip: "203.0.113.9", userAgent: "vitest" });
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    await addPass(
      A.ctx,
      leo,
      { kind: "navigo_annuel", amount: "1000", coverStart: "2026-01-01", coverEnd: "2026-12-31", verified: true },
      pdf("leo-annuel"),
    );
    await db.insert(schema.employeeTransportRequests).values({
      organizationId: A.org.id,
      employeeId: leo,
      month: "2026-12",
      reason: "expire_bientot",
      sentBy: null,
    });
    expect(await myTransport(ctx, "2026-12-10")).toMatchObject({
      state: { status: "expire_bientot" },
      askedMonth: "2027-01",
    });
    expect(await myTransport(ctx, "2027-02-02")).toMatchObject({
      state: { status: "expire" },
      askedMonth: "2027-02",
      openRequest: null,
    });
  });

  it("avenant à temps très partiel en cours de mois : le salarié lit le même montant que la direction (C02-197)", async () => {
    const base = { ...contract, position: "Serveuse" };
    const ivy = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Ivy",
        birthName: "Fictif",
        email: "ivy@exemple.test",
        contract: base,
      })
    ).id;
    const g = await grantEmployeeAccess(A.ctx, ivy);
    const s = await acceptInvite(g.token!, "MotDePasse-Ivy-1", { ip: "203.0.113.9", userAgent: "vitest" });
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    const C = schema.employeeContracts;
    const [first] = await db.select().from(C).where(eq(C.employeeId, ivy));
    await addContract(A.ctx, ivy, {
      ...base,
      startDate: "2026-06-16",
      weeklyHours: "7",
      partTimeSchedule: "Samedi 10 h à 17 h",
      amendsId: first!.id,
      retroReason: "Avenant saisi après coup (test)",
    });
    await addPass(
      A.ctx,
      ivy,
      { kind: "navigo_annuel", amount: "1000", coverStart: "2026-01-01", coverEnd: "2026-12-31", verified: true },
      pdf("ivy-annuel"),
    );
    for (const day of ["2026-05-10", "2026-06-10", "2026-06-20", "2026-07-10"]) {
      const row = (await transportBoard(A.ctx, est, day.slice(0, 7), day)).rows.find((r) => r.employeeId === ivy)!;
      expect([day, (await myTransport(ctx, day)).perMonth]).toEqual([day, row.payroll]);
    }
  });

  it("Navigo vérifié et montant fixe de transports publics : signalé en fin de mois (C02-187)", async () => {
    const double = async () =>
      (await monthCloseView(A.ctx, est, "2026-09")).checks.find((c) => c.key === "transport_double");
    // Un forfait vélo s'ajoute à l'abonnement : rien à dire.
    const fixed = { monthlyAmount: "30", startDate: "2026-09-01", endDate: "2026-09-30" };
    await addTransport(A.ctx, tom, { ...fixed, kind: "mobilites_durables" });
    expect(await double()).toBeUndefined();
    await addTransport(A.ctx, tom, { ...fixed, kind: "transports_publics" });
    expect((await double())?.detail).toContain("Tom Fictif");
    expect((await double())?.href).toBe(`/equipe/${tom}?onglet=contrats`);
  });
});

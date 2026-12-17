import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createQuote, sendQuote } from "@/lib/services/finance/quotes";
import { addDocument } from "@/lib/services/finance/business-docs";
import {
  addSchedule,
  exportCsv,
  exportXlsx,
  listSchedules,
  managementReport,
  removeSchedule,
  reportPdf,
  runDueSchedules,
} from "@/lib/services/steering/reports";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-01";
const NOV = { from: "2026-11-01", to: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rapports");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2026-11-02;T1;Cuisine;110,00;10;2",
      "2026-11-03;T2;Boissons;24,00;20;",
      "2026-10-05;T0;Cuisine;55,00;10;1",
      "2025-11-14;T9;Cuisine;88,00;10;2",
    ].join("\n"),
    today: "2026-11-30",
  });
  expect(r.ok).toBe(true);
  const q = await createQuote(
    A.ctx,
    {
      establishmentId: est,
      title: "Anniversaire",
      eventKind: "groupe",
      clientName: "Client Test",
      validUntil: "2026-12-31",
      lines: [{ label: "Menu", quantity: "10", unitPriceTtc: "40", vatRate: "10" }],
    },
    "2026-11-20",
  );
  await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: false });
  await db
    .update(schema.quotes)
    .set({ sentAt: new Date("2026-11-21T10:00:00Z") })
    .where(eq(schema.quotes.id, q.id));
  await addDocument(
    A.ctx,
    { establishmentId: est, category: "assurance", title: "Assurance multirisque", expiresOn: "2026-12-10" },
    null,
  );
});
afterAll(async () => {
  await pool.end();
});

describe("rapport de gestion", () => {
  it("sections selon les droits, comparaison à la période précédente, PDF", async () => {
    const r = await managementReport(A.ctx, est, NOV, TODAY);
    expect(r.label).toBe("novembre 2026");
    expect(r.previous).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    const ventes = r.sections.find((s) => s.title.startsWith("Ventes"))!;
    const ttc = ventes.lines.find((l) => /TTC/.test(l.label) && !/moyen/i.test(l.label))!;
    expect(ttc.value).toMatch(/134,00/);
    expect(ttc.previous).toMatch(/55,00/);
    expect(r.lastYear).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(ttc.lastYear).toMatch(/88,00/);
    expect(r.sections.map((s) => s.title).join("|")).toMatch(/Devis/);
    expect(r.sections.map((s) => s.title).join("|")).toMatch(/[ÉE]ch[ée]ances/);
    const pdf = await reportPdf(r, "Rapports");
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    await expect(managementReport({ ...A.ctx, role: "chef" }, est, NOV, TODAY)).rejects.toThrow(/aucune donnée/);
    await expect(managementReport(B.ctx, est, NOV, TODAY)).rejects.toThrow();
  });

  it("exports CSV : contenu, droits, journal d'audit", async () => {
    const v = await exportCsv(A.ctx, "ventes", est, NOV);
    expect(v.fileName).toBe("altair-ventes-2026-11-01-2026-11-30.csv");
    expect(v.body.startsWith("﻿Date;")).toBe(true);
    expect(v.body).toContain("02/11/2026;Le Bistrot;T1;Cuisine;100,00");
    expect(v.body).not.toContain("T0");
    expect((await exportCsv(A.ctx, "devis", est, NOV)).body).toContain("DEV-2026-0001");
    await expect(exportCsv({ ...A.ctx, role: "chef" }, "banque", est, NOV)).rejects.toThrow(PermissionDeniedError);
    await expect(exportCsv(A.ctx, "inconnu", est, NOV)).rejects.toThrow(/inconnu/);
    await expect(exportCsv(B.ctx, "ventes", est, NOV)).rejects.toThrow(PermissionDeniedError);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "report.export"));
    expect(audit.length).toBe(2);
    const x = await exportXlsx(A.ctx, "ventes", est, NOV);
    expect(x.fileName).toBe("altair-ventes-2026-11-01-2026-11-30.xlsx");
    const sheet = strFromU8(unzipSync(x.body)["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("<v>100.00</v>");
    expect(sheet).toContain("Le Bistrot");
    await expect(exportXlsx({ ...A.ctx, role: "chef" }, "banque", est, NOV)).rejects.toThrow(PermissionDeniedError);
    await expect(exportXlsx(B.ctx, "ventes", est, NOV)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("envoi automatique", () => {
  it("programmation : validation, droits, suppression", async () => {
    await expect(addSchedule(A.ctx, { frequency: "monthly", recipients: "pas-une-adresse" })).rejects.toThrow(
      /invalide/,
    );
    await expect(
      addSchedule({ ...A.ctx, role: "manager" }, { frequency: "monthly", recipients: "a@example.com" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addSchedule(A.ctx, { establishmentId: est, frequency: "monthly", recipients: "x@example.com" }).then(() =>
        addSchedule(B.ctx, { establishmentId: est, frequency: "monthly", recipients: "x@example.com" }),
      ),
    ).rejects.toThrow(PermissionDeniedError);
    const rows = await listSchedules(A.ctx);
    expect(rows).toHaveLength(1);
    // v0.89 : un envoi existant ou programmé sans type reste un rapport de gestion.
    expect(rows[0]!.s.kind).toBe("gestion");
    await expect(removeSchedule(B.ctx, rows[0]!.s.id)).rejects.toThrow(/introuvable/);
    await removeSchedule(A.ctx, rows[0]!.s.id);
    expect(await listSchedules(A.ctx)).toHaveLength(0);
  });

  it("envoie une seule fois par période, rien sans boîte d'envoi", async () => {
    await addSchedule(A.ctx, {
      establishmentId: est,
      frequency: "monthly",
      recipients: "Direction@Example.com, comptable@example.com; direction@example.com",
    });
    expect((await runDueSchedules(TODAY, null)).skipped).toBe(1);
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
    });
    expect(await runDueSchedules(TODAY, null)).toEqual({ sent: 1, skipped: 0 });
    expect(await runDueSchedules(TODAY, null)).toEqual({ sent: 0, skipped: 0 });
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "rapport"));
    expect(mails.map((m) => m.toEmail).sort()).toEqual(["comptable@example.com", "direction@example.com"]);
    expect(mails[0]!.subject).toBe("Rapport de gestion : novembre 2026");
    expect(mails[0]!.text).toContain("http://localhost:3000/rapports?");
    expect((await runDueSchedules("2027-01-01", null)).sent).toBe(1);
  });
});

describe("envoi automatique : droits réels de la personne qui programme", () => {
  it("restriction d'établissements respectée, personne désactivée : rien n'est envoyé", async () => {
    const co = await createCompany(A.ctx, { legalName: "Café SARL" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Café" })).id;
    const restricted = await createUser({
      email: "restreint@test.local",
      displayName: "Directrice Café",
      password: "MotDePasseTest-123",
    });
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId: restricted, organizationId: A.org.id, role: "director", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est2 });
    await addSchedule(
      { userId: restricted, organizationId: A.org.id, role: "director", establishmentIds: [est2] },
      { frequency: "monthly", recipients: "restreint@example.com" },
    );
    const disabled = await createUser({
      email: "desactive@test.local",
      displayName: "Ancien directeur",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId: disabled, organizationId: A.org.id, role: "director" });
    await addSchedule(
      { userId: disabled, organizationId: A.org.id, role: "director", establishmentIds: null },
      { frequency: "monthly", recipients: "desactive@example.com" },
    );
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, disabled));

    const res = await runDueSchedules("2027-02-01", null);
    expect(res.skipped).toBe(1);
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "rapport"));
    const mine = mails.filter((x) => x.toEmail === "restreint@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.text).toContain("(Le Café)");
    expect(mine[0]!.text).not.toMatch(/\(Le Bistrot/);
    expect(mails.some((x) => x.toEmail === "desactive@example.com")).toBe(false);
  });
});

describe("devis : dates de Paris", () => {
  it("un devis envoyé le 1er novembre à 00 h 30 (Paris) compte en novembre, pas en octobre", async () => {
    const q = await createQuote(
      A.ctx,
      {
        establishmentId: est,
        title: "Séminaire",
        eventKind: "groupe",
        clientName: "Client Minuit",
        validUntil: "2026-12-31",
        lines: [{ label: "Menu", quantity: "5", unitPriceTtc: "20", vatRate: "10" }],
      },
      "2026-10-30",
    );
    await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: false });
    await db
      .update(schema.quotes)
      .set({ sentAt: new Date("2026-10-31T23:30:00Z") })
      .where(eq(schema.quotes.id, q.id));
    const nov = await managementReport(A.ctx, est, NOV, TODAY);
    expect(nov.sections.find((s) => s.title === "Devis")!.lines[0]!.value).toMatch(/^2 · /);
    const oct = await managementReport(A.ctx, est, { from: "2026-10-01", to: "2026-10-31" }, TODAY);
    expect(oct.sections.find((s) => s.title === "Devis")).toBeUndefined();
  });
});

describe("envoi programmé v0.88 : nom, heure, jours, PDF joint, notification, arrêt d'urgence", () => {
  it("quotidien : pas avant l'heure ni un jour non coché ; une fois pour la veille ; PDF joint et notification ; purge après l'envoi", async () => {
    const { vi } = await import("vitest");
    const nodemailer = (await import("nodemailer")).default;
    const { deliverOutbox, purgeSentAttachments } = await import("@/lib/services/core/mail");
    const { setPaused } = await import("@/lib/services/steering/automations");
    const C = await makeTenant("Quotidien");
    const coC = await createCompany(C.ctx, { legalName: "Quotidien SAS" });
    const estC = (await createEstablishment(C.ctx, { companyId: coC.id, name: "Le Quotidien" })).id;
    expect(
      (
        await importSalesFile(C.ctx, {
          establishmentId: estC,
          fileName: "v.csv",
          content: "date;reference;categorie;montant_ttc;taux_tva;couverts\n2026-11-30;Q1;Cuisine;55,00;10;2",
          today: "2026-11-30",
        })
      ).ok,
    ).toBe(true);
    await db.insert(schema.integrationConnections).values({
      organizationId: C.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "quotidien@example.com", senderName: "Le Quotidien", appUrl: "http://localhost:3000" },
    });
    await expect(
      addSchedule(C.ctx, {
        name: "Point du matin",
        frequency: "daily",
        sendTime: "08:15",
        recipients: "a@example.com",
      }),
    ).rejects.toThrow(/au moins un jour/);
    const sc = await addSchedule(C.ctx, {
      name: "Point du matin",
      establishmentId: estC,
      frequency: "daily",
      sendTime: "08:15",
      weekdays: ["2", "3"],
      recipients: `${C.ctx.userId.slice(0, 4)}@example.com, compta@example.com`,
    });
    expect([sc.name, sc.sendTime, sc.weekdays, sc.attachPdf, sc.notifyInApp]).toEqual([
      "Point du matin",
      "08:15",
      [2, 3],
      true,
      true,
    ]);
    const mine = () =>
      db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, C.ctx.organizationId));
    // Mardi 1er décembre 2026 (ISO 2) à 08:00 : trop tôt ; lundi : jour non coché.
    await runDueSchedules("2026-12-01", null, db, { hhmm: "08:00", isoWeekday: 2 });
    await runDueSchedules("2026-11-30", null, db, { hhmm: "09:00", isoWeekday: 1 });
    expect(await mine()).toHaveLength(0);
    // Arrêt d'urgence : rien n'est envoyé ni réservé.
    await setPaused(C.ctx, true, "Test de l'arrêt");
    await runDueSchedules("2026-12-01", null, db, { hhmm: "08:15", isoWeekday: 2 });
    expect(await mine()).toHaveLength(0);
    const [still] = await db.select().from(schema.reportSchedules).where(eq(schema.reportSchedules.id, sc.id));
    expect(still!.lastPeriodFrom).toBeNull();
    await setPaused(C.ctx, false, null);
    // Arrêt pressé pendant la préparation du rapport et du PDF : relu dans la réservation, rien n'est réservé ni mis en file.
    expect(
      (
        await runDueSchedules("2026-12-01", null, db, {
          hhmm: "08:15",
          isoWeekday: 2,
          beforeClaim: () => setPaused(C.ctx, true, "Arrêt pendant l'envoi").then(() => undefined),
        })
      ).sent,
    ).toBe(0);
    expect(await mine()).toHaveLength(0);
    const [still2] = await db.select().from(schema.reportSchedules).where(eq(schema.reportSchedules.id, sc.id));
    expect(still2!.lastPeriodFrom).toBeNull();
    await setPaused(C.ctx, false, null);
    const sends: { attachments?: { filename: string; content: Buffer }[]; text: string }[] = [];
    const real = nodemailer.createTransport.bind(nodemailer);
    const spy = vi.spyOn(nodemailer, "createTransport").mockImplementation(((
      opts: Parameters<typeof nodemailer.createTransport>[0],
    ) => {
      const tr = real(opts);
      const send = tr.sendMail.bind(tr);
      tr.sendMail = ((m: (typeof sends)[number]) => {
        sends.push({
          text: m.text,
          attachments: m.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content) })),
        });
        return send(m as never);
      }) as never;
      return tr;
    }) as never);
    try {
      await runDueSchedules("2026-12-01", null, db, { hhmm: "08:15", isoWeekday: 2 });
      const mails = await mine();
      expect(mails).toHaveLength(2);
      expect(mails[0]!.subject).toBe("Point du matin : le 30/11/2026");
      expect(mails.every((m) => m.attachmentId && m.attachmentId === mails[0]!.attachmentId)).toBe(true); // un seul PDF stocké pour les deux
      expect(mails[0]!.text).toContain("joint en PDF");
      expect(sends).toHaveLength(2);
      expect(sends[0]!.attachments![0]!.filename).toBe("point-du-matin-2026-11-30.pdf");
      expect(Buffer.from(sends[0]!.attachments![0]!.content).subarray(0, 5).toString()).toBe("%PDF-");
      const bellC = await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, C.ctx.userId), eq(schema.notifications.kind, "rapport")));
      expect(bellC.map((n) => n.title)).toEqual(["Point du matin : le 30/11/2026"]);
      // Même jour, plus tard : rien de plus ; le lendemain (ISO 3) : la nouvelle veille part.
      await runDueSchedules("2026-12-01", null, db, { hhmm: "12:00", isoWeekday: 2 });
      expect(await mine()).toHaveLength(2);
      // Purge : plus aucun e-mail en attente, le contenu du PDF est vidé (la ligne reste).
      expect(await purgeSentAttachments(new Date())).toBeGreaterThanOrEqual(1);
      const [att] = await db
        .select()
        .from(schema.emailAttachments)
        .where(eq(schema.emailAttachments.id, mails[0]!.attachmentId!));
      expect([att!.content, att!.size > 0]).toEqual([null, true]);
      // Renvoi après purge : l'e-mail part sans la pièce jointe, avec la mention.
      await db
        .update(schema.emailOutbox)
        .set({ status: "en_attente", attempts: 0, nextAttemptAt: null })
        .where(eq(schema.emailOutbox.id, mails[0]!.id));
      sends.length = 0;
      await deliverOutbox(C.ctx.organizationId, db);
      expect(sends).toHaveLength(1);
      expect(sends[0]!.attachments).toBeUndefined();
      expect(sends[0]!.text).toContain("PDF disponible dans ALTAIR");
      await runDueSchedules("2026-12-02", null, db, { hhmm: "08:30", isoWeekday: 3 });
      const after = await mine();
      expect(after).toHaveLength(4);
      expect(after.filter((m) => m.subject === "Point du matin : le 01/12/2026")).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, C.ctx.organizationId), eq(schema.auditLog.action, "report.sent")));
    expect(audit[0]!.after).toMatchObject({ attached: true, notified: 1 });
    const sched = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, C.ctx.organizationId), eq(schema.auditLog.action, "report.schedule")),
      );
    expect(sched[0]!.after).toMatchObject({
      name: "Point du matin",
      frequency: "daily",
      sendTime: "08:15",
      weekdays: [2, 3],
    });
  });

  it("sans PDF ni notification : e-mail seul (lien), aucune pièce jointe", async () => {
    const C = await makeTenant("SansPdf");
    const coC = await createCompany(C.ctx, { legalName: "Sans PDF SAS" });
    const estC = (await createEstablishment(C.ctx, { companyId: coC.id, name: "Sans PDF" })).id;
    expect(
      (
        await importSalesFile(C.ctx, {
          establishmentId: estC,
          fileName: "v.csv",
          content: "date;reference;categorie;montant_ttc;taux_tva;couverts\n2026-11-02;Q1;Cuisine;55,00;10;2",
          today: "2026-11-30",
        })
      ).ok,
    ).toBe(true);
    await db.insert(schema.integrationConnections).values({
      organizationId: C.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "sanspdf@example.com", senderName: "Sans PDF", appUrl: "http://localhost:3000" },
    });
    await addSchedule(C.ctx, {
      establishmentId: estC,
      frequency: "monthly",
      sendTime: "07:00",
      attachPdf: false,
      notifyInApp: false,
      recipients: "x@example.com",
    });
    await runDueSchedules("2026-12-01", null, db, { hhmm: "07:00", isoWeekday: 2 });
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.organizationId, C.ctx.organizationId));
    expect(mails.map((m) => [m.subject, m.attachmentId])).toEqual([["Rapport de gestion : novembre 2026", null]]);
    expect(
      await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, C.ctx.userId), eq(schema.notifications.kind, "rapport"))),
    ).toHaveLength(0);
  });
});

describe("rattrapage d'un rapport quotidien manqué (K-142, ADR-109)", () => {
  it("une seule occurrence, la plus récente, à partir de 5 h ; jamais avant la création, ni après un arrêt d'urgence ; démo exclue", async () => {
    const { setPaused } = await import("@/lib/services/steering/automations");
    // Les envois des tests précédents (autres organisations) sont désactivés : les compteurs ne portent que sur ce test.
    await db.update(schema.reportSchedules).set({ active: false });
    const R = await makeTenant("Rattrapage");
    const co = await createCompany(R.ctx, { legalName: "Rattrapage SAS" });
    const estR = (await createEstablishment(R.ctx, { companyId: co.id, name: "Le Rattrapage" })).id;
    await db.insert(schema.integrationConnections).values({
      organizationId: R.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: {
        address: "rattrapage@example.com",
        senderName: "Le Rattrapage",
        appUrl: "http://localhost:3000",
      },
    });
    const sc = await addSchedule(R.ctx, {
      name: "Point",
      establishmentId: estR,
      frequency: "daily",
      sendTime: "07:00",
      weekdays: ["1", "2", "3", "4", "5", "6", "7"],
      attachPdf: false,
      recipients: "point@example.com",
    });
    // Programmé le 01/11 : toutes les occurrences de décembre sont postérieures à la création.
    await db
      .update(schema.reportSchedules)
      .set({ createdAt: new Date("2026-11-01T00:00:00Z") })
      .where(eq(schema.reportSchedules.id, sc.id));
    const mails = () =>
      db
        .select()
        .from(schema.emailOutbox)
        .where(eq(schema.emailOutbox.organizationId, R.ctx.organizationId))
        .then((m) => m.map((x) => x.subject).sort());
    const run = (day: string, hhmm: string) => runDueSchedules(day, null, db, { hhmm, isoWeekday: 3 });
    const audits = () =>
      db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entityId, sc.id), eq(schema.auditLog.action, "report.sent")));

    // Serveur arrêté le mardi 08/12 : le mercredi 09/12 à 4 h, rien (nuit) ; à 5 h, la période du 07/12 est rattrapée une fois.
    expect((await run("2026-12-09", "04:45")).sent).toBe(0);
    expect(await run("2026-12-09", "05:00")).toEqual({ sent: 1, skipped: 0 });
    expect(await mails()).toEqual(["Point : le 07/12/2026 (envoi rattrapé)"]);
    const [mail] = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.organizationId, R.ctx.organizationId));
    expect(mail!.text).toContain("Envoi rattrapé : ALTAIR était indisponible à l'heure prévue (08/12 07:00).");
    expect((await audits())[0]!.after).toMatchObject({
      period: { from: "2026-12-07", to: "2026-12-07" },
      catchUp: true,
      occurrence: "2026-12-08",
    });
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, R.ctx.userId), eq(schema.notifications.kind, "rapport")));
    expect(bell[0]!.body).toMatch(/^Envoi rattrapé/);
    // Seconde passe : rien ; à 7 h, l'envoi normal de la veille (08/12), sans mention.
    expect((await run("2026-12-09", "05:15")).sent).toBe(0);
    expect((await run("2026-12-09", "07:00")).sent).toBe(1);
    expect((await audits()).map((a) => (a.after as { catchUp?: boolean }).catchUp ?? false).sort()).toEqual([
      false,
      true,
    ]);

    // Panne de plusieurs jours (10/12 au 13/12) : un seul rattrapage, celui de la dernière occurrence (13/12 → période du 12/12).
    expect((await run("2026-12-14", "06:00")).sent).toBe(1);
    expect((await run("2026-12-14", "06:15")).sent).toBe(0);
    expect((await mails()).filter((x) => x.includes("rattrapé"))).toEqual([
      "Point : le 07/12/2026 (envoi rattrapé)",
      "Point : le 12/12/2026 (envoi rattrapé)",
    ]);
    expect((await run("2026-12-14", "07:00")).sent).toBe(1); // normal : période du 13/12

    // Arrêt d'urgence actif : rien. Levé APRÈS l'occurrence manquée (15/12 07:00) : le rapport retenu n'est pas rattrapé.
    await setPaused(R.ctx, true, "Test");
    expect(await run("2026-12-16", "05:00")).toEqual({ sent: 0, skipped: 1 });
    // Levée simulée à date fixe (15/12 10 h, Paris) : setPaused écrirait un audit horodaté par l'horloge réelle de la base
    // (journal en ajout seul, non modifiable), ce qui rendrait la suite du test dépendante de la date d'exécution.
    await db
      .update(schema.automationSettings)
      .set({ paused: false, pausedReason: null, pausedBy: null, pausedAt: null })
      .where(eq(schema.automationSettings.organizationId, R.ctx.organizationId));
    await db.insert(schema.auditLog).values({
      organizationId: R.ctx.organizationId,
      userId: R.ctx.userId,
      action: "automation.resume",
      entityType: "automation_settings",
      entityId: R.ctx.organizationId,
      createdAt: new Date("2026-12-15T09:00:00Z"),
    });
    expect(await run("2026-12-16", "05:00")).toEqual({ sent: 0, skipped: 1 });
    expect((await run("2026-12-16", "07:00")).sent).toBe(1); // l'envoi normal reprend

    // Organisation de démonstration : jamais d'envoi, rattrapage compris.
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, R.ctx.organizationId));
    expect(await run("2026-12-18", "05:00")).toEqual({ sent: 0, skipped: 1 });
    await db
      .update(schema.organizations)
      .set({ isDemo: false })
      .where(eq(schema.organizations.id, R.ctx.organizationId));

    // Envoi créé après l'occurrence manquée (le 17/12 à 20 h, heure d'envoi 07:00) : rien à rattraper le 18/12 à 5 h.
    await db.update(schema.reportSchedules).set({ active: false }).where(eq(schema.reportSchedules.id, sc.id));
    const late = await addSchedule(R.ctx, {
      name: "Tardif",
      establishmentId: estR,
      frequency: "daily",
      sendTime: "07:00",
      weekdays: ["1", "2", "3", "4", "5", "6", "7"],
      attachPdf: false,
      recipients: "tardif@example.com",
    });
    await db
      .update(schema.reportSchedules)
      .set({ createdAt: new Date("2026-12-17T19:00:00Z") })
      .where(eq(schema.reportSchedules.id, late.id));
    expect(await run("2026-12-18", "05:00")).toEqual({ sent: 0, skipped: 0 });
    // À 7 h, son envoi normal (période du 17/12) part.
    expect((await run("2026-12-18", "07:00")).sent).toBe(1);
    expect((await mails()).filter((x) => x.startsWith("Tardif"))).toEqual(["Tardif : le 17/12/2026"]);
  });
});

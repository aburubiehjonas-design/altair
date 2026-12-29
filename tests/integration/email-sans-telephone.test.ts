import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { uploadEmployeeFileDetailed } from "@/lib/services/team/employee-fichiers";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { decideAdvance, requestAdvance } from "@/lib/services/team/payroll-deductions";
import { requestProfileCorrection, requestAbsence } from "@/lib/services/team/employee-demandes";
import { runRequestReminders } from "@/lib/services/team/request-reminders";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Bulletins, documents, acomptes et demandes par e-mail (C16-338, C16-339, C16-342). Données fictives, aucun envoi réseau. */
let A: Awaited<ReturnType<typeof makeTenant>>, lina: string, ctx: AccessContext;
const O = schema.emailOutbox,
  P = schema.notificationPreferences,
  S = schema.pushSubscriptions;
let n = 0;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bistrot");
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "equipe@bistrot.example", senderName: "Bistrot", appUrl: "https://altair.example" },
  });
  const co = await createCompany(A.ctx, { legalName: "Sans téléphone SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans téléphone Paris" })).id;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina@exemple.test",
      contract: {
        kind: "cdi",
        startDate: addDays(todayParis(), -200),
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  const g = await grantEmployeeAccess(A.ctx, lina);
  const s = await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" });
  ctx = (await loadAccessContext(s.userId, A.org.id))!;
});
beforeEach(async () => {
  await db.delete(S);
  await db.delete(P);
  await db.delete(schema.notificationDeliveries);
  await db.delete(schema.notifications);
  await db.delete(O);
});
afterAll(async () => {
  await pool.end();
});

const mails = async () => {
  const rows = await db.select().from(O).where(eq(O.toEmail, "lina@exemple.test")).orderBy(desc(O.createdAt));
  return rows.map((r) => `${r.subject}\n${r.text}`);
};
const drop = () =>
  uploadEmployeeFileDetailed(A.ctx, lina, {
    category: "autre",
    title: "Avertissement",
    fileName: "a.pdf",
    bytes: new TextEncoder().encode(`%PDF-1.4 essai ${++n}`),
    visibleToEmployee: true,
    announce: true,
  });
const phone = () =>
  db
    .insert(S)
    .values({ organizationId: A.org.id, userId: ctx.userId, endpoint: "https://push.test/x", p256dh: "x", auth: "x" });

it("sans téléphone relié, un nouveau document arrive par e-mail, sans son nom", async () => {
  await drop();
  const [m, ...rest] = await mails();
  expect(rest).toEqual([]);
  expect(m).toContain("https://altair.example");
  expect(m).not.toContain("Avertissement");
});

it("avec un téléphone, pas d'e-mail en plus ; case « e-mail » cochée, il part (C16-338)", async () => {
  await phone();
  await drop();
  expect(await mails()).toEqual([]);
  await db.delete(schema.notificationDeliveries);
  await db.delete(schema.notifications);
  await setPreference(ctx, { category: "documents_rh", channel: "email", enabled: true });
  await drop();
  expect(await mails()).toHaveLength(1);
});

it("e-mail décoché, ou sonnerie coupée pour ce sujet : rien ne part", async () => {
  await setPreference(ctx, { category: "documents_rh", channel: "email", enabled: false });
  await drop();
  await db.delete(P);
  await db.delete(schema.notificationDeliveries);
  await db.delete(schema.notifications);
  await setPreference(ctx, { category: "documents_rh", channel: "push", enabled: false });
  await drop();
  expect(await mails()).toEqual([]);
});

it("réponse à une demande d'acompte : l'e-mail ne dit ni le montant ni le motif", async () => {
  const r = await requestAdvance(ctx, { month: todayParis().slice(0, 7), amount: "317" });
  await db.delete(O);
  await decideAdvance(A.ctx, r.id, false, db, "Trop tôt");
  const [m, ...rest] = await mails();
  expect(rest).toEqual([]);
  expect(m).toContain("acompte");
  // L'identifiant tiré au hasard dans le lien peut contenir « 317 » : il n'est pas le montant.
  expect(m!.replace(/avis=[0-9a-f-]{36}/, "avis=")).not.toMatch(/317|Trop tôt|refus/);
});

const DAY = 86_400_000;
const boss = async () => {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, A.userId));
  const rows = await db.select().from(O).where(eq(O.toEmail, u!.email)).orderBy(O.createdAt);
  return rows.map((r) => `${r.subject}\n${r.text}`);
};

it("responsable sans téléphone : demande d'acompte puis rappel par e-mail, sans montant (C16-342)", async () => {
  const month = addDays(`${todayParis().slice(0, 7)}-28`, 10).slice(0, 7);
  await requestAdvance(ctx, { month, amount: "319" });
  await runRequestReminders(new Date(Date.now() + 4 * DAY));
  const got = await boss();
  expect(got.map((m) => m.split("\n")[0])).toEqual([
    "Demande d'acompte de Lina Exemple",
    "Demande d'acompte de Lina Exemple",
  ]);
  // Les liens portent un identifiant au hasard, où « 319 » peut tomber.
  expect(got.join().replace(/avis=[\w-]+/g, "")).not.toContain("319");
  expect(got[0]).toContain("/rh/acomptes");
});

it("correction de fiche : l'e-mail ne recopie jamais le message du salarié (C16-342)", async () => {
  await requestProfileCorrection(ctx, { field: "iban", message: "Mon IBAN est FR76 0000" });
  const [m, ...rest] = await boss();
  expect(rest).toEqual([]);
  expect(m).toContain("IBAN");
  expect(m).not.toContain("FR76");
});

it("avec un téléphone, le responsable ne reçoit pas d'e-mail en plus ; sonnerie coupée, l'e-mail coché part", async () => {
  await db
    .insert(S)
    .values({ organizationId: A.org.id, userId: A.userId, endpoint: "https://push.test/b", p256dh: "x", auth: "x" });
  await requestProfileCorrection(ctx, { field: "nom", message: "Nom mal écrit" });
  expect(await boss()).toEqual([]);
  await setPreference(A.ctx, { category: "absences", channel: "push", enabled: false });
  await requestProfileCorrection(ctx, { field: "civilite", message: "Civilité fausse" });
  expect(await boss()).toHaveLength(1);
});

it("demande d'absence : boîte du restaurant, ou le responsable lui-même s'il n'y en a pas (C16-343)", async () => {
  const ask = (k: number) =>
    requestAbsence(ctx, {
      kind: "conge_paye",
      startDate: addDays(todayParis(), k),
      endDate: addDays(todayParis(), k),
    } as never);
  await ask(60);
  expect(await boss()).toEqual([]);
  expect(await db.$count(O, eq(O.toEmail, "equipe@bistrot.example"))).toBe(1);
  // Boîte du restaurant jamais reliée : les e-mails d'équipe partent par celle d'ALTAIR.
  const T = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
  const C = schema.integrationConnections;
  await db
    .update(C)
    .set({ organizationId: T.org.id })
    .where(and(eq(C.organizationId, A.org.id), eq(C.provider, "gmail")));
  await db
    .insert(schema.platformSettings)
    .values({ id: 1, mailOrganizationId: T.org.id })
    .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
  await ask(70);
  const [m, ...rest] = await boss();
  expect(rest).toEqual([]);
  expect(m).toContain("Demande d'absence de Lina Exemple");
  expect(m).toContain("/equipe/demandes");
});

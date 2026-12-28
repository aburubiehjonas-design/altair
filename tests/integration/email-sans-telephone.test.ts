import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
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
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Bulletins, documents et acomptes par e-mail (C16-338, C16-339). Données fictives, aucun envoi réseau. */
let A: Awaited<ReturnType<typeof makeTenant>>, lina: string, ctx: AccessContext;
const O = schema.emailOutbox,
  P = schema.notificationPreferences,
  S = schema.pushSubscriptions;
let n = 0;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sans téléphone");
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
  expect(m).not.toMatch(/317|Trop tôt|refus/);
});

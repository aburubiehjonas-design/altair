import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { CAMPAIGN_TEMPLATES, findTemplate } from "@/lib/marketing/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { createCampaign, segmentCounts, sendCampaign, smsExport } from "@/lib/services/marketing/marketing";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Une année de campagnes proposées par ALTAIR, envoyées deux fois par mois : chaque client et chaque message sont relus. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const sent: { day: string; segment: string; to: string; subject: string; text: string }[] = [];

const mk = async (firstName: string | null, k: string, birthday?: string) => {
  const c = await createCustomer(A.ctx, {
    lastName: `Essai ${k}`,
    email: `${k}@example.com`,
    phone: `06120000${10 + k.length}`,
    ...(firstName ? { firstName } : {}),
    ...(birthday ? { birthday } : {}),
  });
  await setConsent(A.ctx, c.id, { email: true, sms: true, source: "ecrit" });
  return c.id;
};
const booking = (customerId: string, day: string, status: string) => {
  const at = new Date(`${day}T19:00:00Z`);
  return db.insert(schema.reservations).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    customerId,
    day,
    time: "20:00",
    startsAt: at,
    endsAt: new Date(at.getTime() + 7_200_000),
    covers: 2,
    status,
    name: "Client essai",
    createdBy: A.ctx.userId,
  });
};

async function send(segment: string, day: string) {
  const t = findTemplate(segment)!;
  if (!(await segmentCounts(A.ctx, est, day))[segment]) return;
  const c = await createCampaign(A.ctx, {
    establishmentId: est,
    title: `${t.title} ${day}`,
    segment: t.segment,
    subject: t.subject,
    body: t.body,
    smsText: t.sms,
  });
  await sendCampaign(A.ctx, c.id, day);
  await db
    .update(schema.marketingCampaigns)
    .set({ sentAt: new Date(`${day}T09:00:00Z`) })
    .where(eq(schema.marketingCampaigns.id, c.id));
  const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "campagne"));
  for (const m of mails) sent.push({ day, segment, to: m.toEmail, subject: m.subject, text: m.text });
  await db.delete(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "campagne"));
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Année");
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.essai@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" },
  });
}, 60_000);
afterAll(async () => {
  await pool.end();
});

it("personne n'est relancé deux fois pour le même motif, ni invité à revenir avec une table déjà réservée", async () => {
  await booking(await mk("MARIE", "marie", "1990-01-28"), "2026-12-28", "terminee");
  await booking(await mk("M.", "initiale", "1980-02-29"), "2026-12-20", "terminee");
  await booking(await mk(null, "sansprenom", "1975-12-31"), "2026-11-15", "terminee");
  const reserve = await mk("Léa", "reserve");
  await booking(reserve, "2026-12-10", "terminee");
  await booking(reserve, "2027-07-14", "confirmee");
  for (let m = 1; m <= 12; m++)
    for (const d of ["01", "20"]) {
      const day = `2027-${String(m).padStart(2, "0")}-${d}`;
      for (const t of CAMPAIGN_TEMPLATES) await send(t.segment, day);
    }
  if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify(sent, null, 1));

  const of = (segment: string, to: string) =>
    sent.filter((x) => x.segment === segment && x.to === `${to}@example.com`).map((x) => x.day);
  expect(of("anniversaire", "marie")).toEqual(["2027-01-01"]);
  expect(of("anniversaire", "initiale")).toEqual(["2027-02-01"]);
  expect(of("nouveaux", "marie")).toHaveLength(1);
  // Table réservée le 14 juillet, arrivée jamais pointée : pas de « vous nous manquez » avant, ni dans les 90 jours après.
  expect(of("inactifs", "reserve")).toEqual(["2027-10-20"]);
  expect(of("inactifs", "marie")).toEqual(["2027-04-01", "2027-07-01", "2027-10-01"]);
  for (const x of sent) {
    expect(`${x.subject}\n${x.text}`).not.toMatch(/MARIE|[{}]| ,|Bonjour M\./);
    expect(x.subject).toMatch(/^\p{Lu}/u);
  }
}, 120_000);

it("le SMS exporté dit quel restaurant écrit", async () => {
  const t = findTemplate("inactifs")!;
  const c = await createCampaign(A.ctx, {
    establishmentId: est,
    title: "Par SMS",
    segment: "accord",
    subject: t.subject,
    body: t.body,
    smsText: t.sms,
  });
  const { rows } = await smsExport(A.ctx, c.id, "2027-05-01");
  expect(rows.map((r) => r.message)).toContain(
    "Marie, vous nous manquez ! On vous garde une table ? Réservez par téléphone. Le Bistrot",
  );
  expect(rows.every((r) => r.message.endsWith("Le Bistrot"))).toBe(true);
});

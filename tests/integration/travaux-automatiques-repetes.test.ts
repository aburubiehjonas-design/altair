/**
 * Le planificateur repasse toutes les quelques minutes. Au troisième passage du même moment, plus rien ne doit changer dans la
 * base ni partir en e-mail : sinon un travail recommence sans fin (rappels en double, ligne réécrite). Joué aussi après six jours
 * d'arrêt du serveur (tour 197). Données de démonstration, aucun appel ni envoi réel.
 */
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import { populateDemoOrganization } from "@/lib/demo/build";
import { PACK_CODES } from "@/lib/modules/packs";
import { activeSchedulerSteps, runSchedulerSteps, schedulerSteps } from "@/lib/scheduler";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const partis = vi.hoisted(() => [] as string[]);
vi.mock("server-only", () => ({}));
vi.mock("nodemailer", () => {
  const createTransport = () => ({
    sendMail: async (m: { subject: string }) => (partis.push(m.subject), { messageId: "fictif" }),
    verify: async () => true,
    close() {},
    on() {},
  });
  return { default: { createTransport }, createTransport };
});

const cleAvant = process.env.SECRETS_ENCRYPTION_KEY;
/** Ce que la surveillance note à chaque passage, exprès. */
const A_CHAQUE_PASSAGE = /^(platform_|audit_chain_checks$|__drizzle)/;
let tables: string[] = [];

async function photo() {
  const lignes = new Map<string, string>();
  for (const t of tables) {
    const r = await db.execute<{ n: string; h: string | null }>(
      sql.raw(`SELECT count(*) AS n, md5(string_agg(md5(x::text), '' ORDER BY md5(x::text))) AS h FROM "${t}" x`),
    );
    lignes.set(t, `${r.rows[0]!.n} lignes, ${r.rows[0]!.h}`);
  }
  return Object.fromEntries(lignes);
}

async function passage(now: Date) {
  const debut = new Date();
  vi.useFakeTimers({ toFake: ["Date"], now });
  try {
    const { run } = activeSchedulerSteps(schedulerSteps(now), () => true);
    // La boîte d'envoi lit ses retours chez Gmail : pas d'appel réel ici.
    const etapes = run.filter((s) => s.name !== "e-mails non remis");
    const r = await runSchedulerSteps(etapes, { error() {}, warn() {} });
    // La base date ses lignes à l'heure réelle : les remettre à l'heure jouée, sinon « déjà prévenu hier » ne se voit pas.
    for (const t of ["notifications", "notification_deliveries", "email_outbox"])
      await db.execute(
        sql`UPDATE ${sql.identifier(t)} SET created_at = ${now.toISOString()}::timestamptz
            WHERE created_at BETWEEN ${debut.toISOString()}::timestamptz AND clock_timestamp()`,
      );
    return r.failed;
  } finally {
    vi.useRealTimers();
  }
}

beforeAll(async () => {
  process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  await resetTestDatabase();
  const A = await makeTenant("Passages", "owner", [...PACK_CODES]);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "cuisine@bistrot.example", senderName: "Bistrot", appUrl: "https://altair.example" },
  });
  await populateDemoOrganization(A.ctx, todayParis());
  await db.update(schema.organizations).set({ isDemo: false }).where(eq(schema.organizations.id, A.org.id));
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("pas de réseau dans cet essai");
  });
  const r = await db.execute<{ t: string }>(sql`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`);
  tables = r.rows.map((x) => x.t).filter((t) => !A_CHAQUE_PASSAGE.test(t));
}, 120_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  if (cleAvant === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  else process.env.SECRETS_ENCRYPTION_KEY = cleAvant;
  await pool.end();
});

it.each([
  ["le lendemain matin", 1, "07:05"],
  ["le lendemain midi", 1, "12:05"],
  ["le lendemain soir", 1, "18:05"],
  ["après six jours d'arrêt", 7, "09:05"],
  ["le lendemain de la reprise", 8, "07:05"],
])("%s : au troisième passage, plus rien ne bouge ni ne part", async (_quand, jours, heure) => {
  const t0 = new Date(`${addDays(todayParis(), jours)}T${heure}:00Z`).getTime();
  expect(await passage(new Date(t0))).toEqual([]);
  await passage(new Date(t0 + 60_000));
  const [avant, envoyes] = [await photo(), partis.length];
  await passage(new Date(t0 + 120_000));
  expect(await photo()).toEqual(avant);
  expect(partis.slice(envoyes)).toEqual([]);
  // Témoin : les travaux ont bien tourné et prévenu quelqu'un.
  expect(partis.length).toBeGreaterThan(0);
});

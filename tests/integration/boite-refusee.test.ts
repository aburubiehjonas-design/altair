import nodemailer, { type SendMailOptions } from "nodemailer";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { makeTenant, resetTestDatabase } from "./helpers";

// Mot de passe d'application révoqué chez Google (C12-214), nom de l'expéditeur de secours (C12-215), exemplaire signé disparu
// (C12-216). Données fictives, ALTAIR_MAIL_TRANSPORT=log : une adresse en « @boite-refusee.invalid » simule le refus.
const O = schema.emailOutbox,
  C = schema.integrationConnections;
let T: Awaited<ReturnType<typeof makeTenant>>, R: Awaited<ReturnType<typeof makeTenant>>;
const T0 = new Date();
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const box = (organizationId: string, address: string) => ({
  organizationId,
  provider: "gmail",
  status: "connected" as const,
  secretEnc: seal("abcdabcdabcdabcd"),
  publicConfig: { address, senderName: "Bistrot", appUrl: "https://altair.example" },
});
const add = async (toEmail: string, more: Partial<typeof O.$inferInsert> = {}) =>
  (
    await db
      .insert(O)
      .values({ organizationId: R.org.id, kind: "planning", toEmail, subject: "Planning", text: "t", ...more })
      .returning({ id: O.id })
  )[0]!.id;
const row = async (id: string) => (await db.select().from(O).where(eq(O.id, id)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
  await db.insert(C).values(box(T.org.id, "envoi@altair.example"));
  await db
    .insert(schema.platformSettings)
    .values({ id: 1, mailOrganizationId: T.org.id })
    .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
  R = await makeTenant("Bistrot");
});
beforeEach(async () => {
  await db.delete(O);
  await db.delete(C).where(eq(C.organizationId, R.org.id));
});
afterAll(async () => {
  await pool.end();
});

describe("boîte refusée par Gmail (C12-214)", () => {
  it("boîte d'ALTAIR : aucun e-mail perdu en une journée, un essai par heure, tout part une fois réparée", async () => {
    const first = await add("lea@boite-refusee.invalid", { via: "plateforme" });
    const next = await add("tom@test.local", { via: "plateforme" });
    expect(await deliverOutbox(R.org.id, db, at(0))).toEqual({ sent: 0, failed: 1 });
    for (const id of [first, next])
      expect(await row(id)).toMatchObject({ status: "en_attente", attempts: 0, nextAttemptAt: at(60) });
    expect((await row(first)).lastError).toMatch(/refuse l'identification/);
    // Une passe toutes les cinq minutes : Google n'est pas sollicité à chacune.
    expect(await deliverOutbox(R.org.id, db, at(5))).toEqual({ sent: 0, failed: 0 });
    for (let h = 1; h <= 24; h++) await deliverOutbox(R.org.id, db, at(h * 60));
    expect(await row(first)).toMatchObject({ status: "en_attente", attempts: 0 });
    // La boîte d'ALTAIR reste reliée : les restaurants continuent de mettre leurs e-mails en file.
    expect((await db.select().from(C).where(eq(C.organizationId, T.org.id)))[0]!.status).toBe("connected");
    await db.update(O).set({ toEmail: "lea@test.local" }).where(eq(O.id, first));
    expect(await deliverOutbox(R.org.id, db, at(25 * 60))).toEqual({ sent: 2, failed: 0 });
  });

  it("une boîte refusée ne retient pas les e-mails de l'autre", async () => {
    await db.insert(C).values(box(R.org.id, "resto@gmail.com"));
    await add("lea@boite-refusee.invalid", { via: "plateforme" });
    const own = await add("tom@test.local");
    expect(await deliverOutbox(R.org.id, db, at(0))).toEqual({ sent: 1, failed: 1 });
    expect((await row(own)).status).toBe("envoye");
  });

  it("boîte du restaurant : notée en erreur, l'e-mail part dès qu'elle est reliée, même au dernier essai", async () => {
    await db.insert(C).values(box(R.org.id, "resto@gmail.com"));
    const mine = and(eq(C.organizationId, R.org.id), eq(C.provider, "gmail"));
    const id = await add("lea@boite-refusee.invalid", { attempts: 4 });
    await deliverOutbox(R.org.id, db, at(0));
    expect((await db.select().from(C).where(mine))[0]!.status).toBe("error");
    expect(await row(id)).toMatchObject({ status: "en_attente", attempts: 4 });
    await db.update(C).set({ status: "connected" }).where(mine);
    await db.update(O).set({ toEmail: "lea@test.local" }).where(eq(O.id, id));
    expect(await deliverOutbox(R.org.id, db, at(1))).toEqual({ sent: 1, failed: 0 });
  });
});

describe("message envoyé", () => {
  const sent: SendMailOptions[] = [];
  beforeEach(() => {
    sent.length = 0;
    const real = nodemailer.createTransport({ jsonTransport: true });
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      ...real,
      sendMail: async (m: SendMailOptions) => (sent.push(m), real.sendMail(m)),
    } as unknown as ReturnType<typeof nodemailer.createTransport>);
    return () => void vi.restoreAllMocks();
  });

  it("nom de restaurant trompeur ou très long : ni adresse ni lien, « via ALTAIR » toujours là (C12-215)", async () => {
    const G = schema.organizations;
    const from = async (name: string) => {
      await db.update(G).set({ name }).where(eq(G.id, R.org.id));
      await add("lea@test.local", { via: "plateforme" });
      await deliverOutbox(R.org.id, db, at(0));
      return sent.at(-1)!;
    };
    const piege = await from("Sécurité <alerte@banque.example> https://banque.example");
    expect(piege.from).toEqual({ name: "Sécurité via ALTAIR", address: "envoi@altair.example" });
    expect(String(piege.html)).not.toContain("banque.example");
    const long = (await from("Grand Restaurant ".repeat(8))).from as { name: string };
    expect(long.name).toMatch(/ via ALTAIR$/);
    expect(((await from("Le Bistrot")).from as { name: string }).name).toBe("Le Bistrot via ALTAIR");
  });

  it("exemplaire signé disparu avant l'envoi : l'e-mail le dit (C12-216)", async () => {
    await add("lea@test.local", {
      via: "plateforme",
      kind: "signature_faite",
      signatureRequestId: crypto.randomUUID(),
    });
    await deliverOutbox(R.org.id, db, at(0));
    expect(sent[0]!.attachments).toBeUndefined();
    expect(sent[0]!.text).toContain("Exemplaire signé non disponible");
  });
});

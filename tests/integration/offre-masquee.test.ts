/** Offre payante masquée (porteur, 28/12/2026) : personne n'est compté, facturé, coupé ni prévenu, quoi qu'il y ait en base. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { parisMidnight } from "@/lib/billing/calendar";
import { accountBillingState } from "@/lib/services/billing/accounts";
import { grantOffer } from "@/lib/services/billing/offer";
import { saveSettings } from "@/lib/services/billing/settings";
import { runBilling } from "@/lib/services/billing/billing-run";
import { runEinvoices } from "@/lib/services/billing/einvoices";
import { dropPastMails } from "@/lib/services/core/mail-perimes";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

const B = schema.billingAccounts;
let t: Awaited<ReturnType<typeof makeTenant>>;
const after = new Date("2028-01-10T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  t = await makeTenant("Sans payer");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("offre payante masquée", () => {
  it("compte à la période gratuite finie, prélèvements prêts : accès ouvert, aucun e-mail, aucune facture", async () => {
    await db.insert(B).values({
      organizationId: t.org.id,
      offer: "essai",
      freeUntil: parisMidnight("2027-03-01"),
      reminders: { "fin-7:2027-02-28": "x" },
    });
    const P = await makeTenant("Plateforme");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
    await connectPlatformMailbox(P.org.id);
    await saveSettings(
      P.userId,
      { creditorId: "FR72ZZZ123456", iban: "FR7630006000011234567890189", fileVersion: "08", pennylaneToken: "" },
      { ip: "192.0.2.1" },
    );
    // L'offre visible, ce compte serait fermé : c'est bien l'interrupteur qui le garde ouvert.
    expect((await accountBillingState(t.org, after))?.kind).toBe("coupe");
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "");
    expect(await accountBillingState(t.org, after)).toBeNull();
    expect(await runBilling(after)).toEqual({ invoices: 0, mails: 0, failed: 0 });
    expect(await runEinvoices(after)).toEqual({ sent: 0, failed: 0 });
  });
  it("e-mail d'abonnement resté en file quand l'offre a été masquée : il ne part plus, les autres si (C16-356)", async () => {
    const O = schema.emailOutbox;
    const queue = () =>
      db.insert(O).values(
        ["abonnement", "planning"].map((kind) => ({
          organizationId: t.org.id,
          kind,
          toEmail: "membre@exemple.test",
          subject: `Objet ${kind}`,
          text: "Texte",
        })),
      );
    const kept = async () =>
      (await db.select().from(O).where(eq(O.organizationId, t.org.id)))
        .filter((m) => m.status === "en_attente")
        .map((m) => m.kind)
        .sort();
    await queue();
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "1");
    await dropPastMails(t.org.id, db, new Date());
    expect(await kept()).toEqual(["abonnement", "planning"]);
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "");
    await dropPastMails(t.org.id, db, new Date());
    expect(await kept()).toEqual(["planning"]);
  });
  it("nouvelle inscription : aucune période gratuite n'est ouverte", async () => {
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "");
    const n = await makeTenant("Nouveau");
    expect(await db.transaction((tx) => grantOffer(tx, n.org.id))).toBeNull();
    expect(await db.select().from(B).where(eq(B.organizationId, n.org.id))).toEqual([]);
  });
});

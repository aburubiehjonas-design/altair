import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import {
  beginGoogleConnect,
  disconnectGoogleAccount,
  finishGoogleConnect,
  GOOGLE_ACCOUNT_PROVIDER,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { MAIL_PROVIDER, saveMailSettings } from "@/lib/services/core/mail";
import { runPaymentNoticesFor, setPaymentNoticesEnabled } from "@/lib/services/purchasing/supplier-payment-notices";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 12, tour 27. Services extérieurs simulés, aucun e-mail ne part (transport « log »).
let A: Awaited<ReturnType<typeof makeTenant>>;
const IC = schema.integrationConnections;
const liees = (provider: string) =>
  db
    .select({ id: IC.id })
    .from(IC)
    .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, provider)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Volumes");
  // Connexions ouvertes d'avance : sinon la première écriture finit avant que les autres ne commencent.
  await Promise.all([1, 2, 3, 4, 5, 6].map(() => db.execute(sql`SELECT pg_sleep(0.1)`)));
});
afterAll(async () => {
  await pool.end();
});

describe("Une seule connexion pour toute l'organisation (C12-096)", () => {
  it("boîte d'envoi reliée par plusieurs personnes au même instant : une seule connexion", async () => {
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        saveMailSettings(
          A.ctx,
          { address: `resto${n}@gmail.com`, senderName: "Volumes", appPassword: "abcdabcdabcdabcd" },
          "https://altair.test",
        ),
      ),
    );
    expect(await liees(MAIL_PROVIDER)).toHaveLength(1);
  });

  it("compte Google relié par plusieurs personnes au même instant : une seule connexion, et déconnecter la retire", async () => {
    const env = {
      ...process.env,
      GOOGLE_OAUTH_CLIENT_ID: "cid.apps.googleusercontent.com",
      GOOGLE_OAUTH_CLIENT_SECRET: "secret-test",
      APP_URL: "https://altair.test",
    } as NodeJS.ProcessEnv;
    const now = new Date();
    const google: HttpFetcher = async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        url.includes("/token")
          ? { access_token: "at", refresh_token: "rt", expires_in: 3600, scope: "openid email profile" }
          : { email: "resto@exemple.fr", email_verified: true },
    });
    await Promise.all(
      [1, 2, 3, 4].map(() => {
        const { url, cookie } = beginGoogleConnect(A.ctx, now, env);
        const state = new URL(url).searchParams.get("state");
        return finishGoogleConnect(A.ctx, { code: "good", state }, cookie, db, google, now, env);
      }),
    );
    expect(await liees(GOOGLE_ACCOUNT_PROVIDER)).toHaveLength(1);
    await disconnectGoogleAccount(A.ctx, db, google);
    expect(await liees(GOOGLE_ACCOUNT_PROVIDER)).toHaveLength(0);
  });
});

describe("Avis de paiement : des années de factures (C12-095)", () => {
  it("5 000 factures déjà payées à l'activation : toutes rangées, aucun e-mail", async () => {
    const co = await createCompany(A.ctx, { legalName: "Volumes SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Volumes Paris" })).id;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    await db.execute(sql`
      INSERT INTO pennylane_records
        (organization_id, establishment_id, kind, external_id, number, third_party, date, amount, remaining, payment_status, raw)
      SELECT ${A.org.id}, ${est}, 'supplier_invoice', 'f' || n, 'F-' || n, 'Fournisseur ' || (n % 40),
        ${addDays(today, -30)}::date - (n % 1000), 120.50, 0, 'paid', '{}'::jsonb
      FROM generate_series(1, 5000) n`);
    await setPaymentNoticesEnabled(A.ctx, true);
    expect(await runPaymentNoticesFor(A.org.id, new Date(), db, null)).toEqual({
      emails: 0,
      invoices: 0,
      archived: 5000,
    });
    expect(await runPaymentNoticesFor(A.org.id, new Date(), db, null)).toMatchObject({ archived: 0 });
  });
});

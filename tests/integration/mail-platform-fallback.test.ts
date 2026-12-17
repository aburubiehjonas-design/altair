import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { withTenant } from "@/lib/db/tenant";
import {
  PLATFORM_FALLBACK_PER_HOUR,
  activeMailConfig,
  deliverOutbox,
  enqueueMailId,
  teamMailConfig,
} from "@/lib/services/core/mail";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { makeTenant, resetTestDatabase } from "./helpers";

// Boîte ALTAIR en secours (v0.323) : un restaurant sans Gmail relié envoie ses e-mails d'équipe depuis la boîte de la plateforme.
let T: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
const O = schema.emailOutbox;
const rowsOf = (org: string) => db.select().from(O).where(eq(O.organizationId, org));

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
  await db.insert(schema.integrationConnections).values({
    organizationId: T.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "envoi@altair.example", senderName: "ALTAIR", appUrl: "https://altair.example" },
  });
  await db
    .insert(schema.platformSettings)
    .values({ id: 1, mailOrganizationId: T.org.id })
    .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
  R = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("boîte ALTAIR en secours", () => {
  it("sans Gmail relié : e-mail au nom du restaurant via ALTAIR, envoyé par la boîte de la plateforme", async () => {
    expect(await activeMailConfig(R.org.id)).toBeNull();
    const cfg = await withTenant(R.org.id, () => teamMailConfig(R.org.id));
    expect(cfg).toEqual({
      address: "envoi@altair.example",
      senderName: "Bistrot via ALTAIR",
      appUrl: "https://altair.example",
      via: "plateforme",
    });
    const res = await withTenant(R.org.id, () =>
      db.transaction((tx) =>
        dispatchNotification(tx, R.org.id, [R.userId], { category: "planning", title: "Votre planning à signer" }),
      ),
    );
    expect(res.email).toBe(1);
    const [row] = await rowsOf(R.org.id);
    expect(row).toMatchObject({ via: "plateforme", status: "en_attente" });
    const sent = await withTenant(R.org.id, () => deliverOutbox(R.org.id));
    expect(sent).toEqual({ sent: 1, failed: 0 });
    expect((await rowsOf(R.org.id))[0]!.status).toBe("envoye");
  });

  it("le restaurant de l'exploitant et un restaurant avec sa propre boîte gardent leur boîte", async () => {
    expect((await teamMailConfig(T.org.id))?.via).toBeUndefined();
    const own = await makeTenant("Brasserie");
    await db.insert(schema.integrationConnections).values({
      organizationId: own.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "brasserie@example.com", senderName: "Brasserie", appUrl: "https://altair.example" },
    });
    expect(await teamMailConfig(own.org.id)).toEqual({
      address: "brasserie@example.com",
      senderName: "Brasserie",
      appUrl: "https://altair.example",
    });
  });

  it("jamais pour une démonstration, un restaurant suspendu, ni si la boîte n'est pas celle de l'exploitant", async () => {
    const demo = await makeTenant("Demo");
    await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, demo.org.id));
    expect(await teamMailConfig(demo.org.id)).toBeNull();
    const sus = await makeTenant("Suspendu");
    await db
      .update(schema.organizations)
      .set({ suspendedAt: new Date() })
      .where(eq(schema.organizations.id, sus.org.id));
    expect(await teamMailConfig(sus.org.id)).toBeNull();
    await db.update(schema.organizations).set({ isTest: false }).where(eq(schema.organizations.id, T.org.id));
    expect(await teamMailConfig(R.org.id)).toBeNull();
    // Un e-mail déjà en file via la plateforme attend : il ne part pas par une boîte qui n'est plus celle de l'exploitant.
    await enqueueMailId(
      db,
      R.org.id,
      { kind: "planning", to: "salarie@example.com", subject: "Planning", text: "Bonjour" },
      {
        address: "envoi@altair.example",
        senderName: "Bistrot via ALTAIR",
        appUrl: "https://altair.example",
        via: "plateforme",
      },
    );
    expect(await deliverOutbox(R.org.id)).toEqual({ sent: 0, failed: 0 });
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    expect(await deliverOutbox(R.org.id)).toEqual({ sent: 1, failed: 0 });
  });

  it(`limite : au plus ${PLATFORM_FALLBACK_PER_HOUR} e-mails par heure et par restaurant`, async () => {
    const L = await makeTenant("Limite");
    const cfg = (await teamMailConfig(L.org.id))!;
    let n = 0;
    for (let i = 0; i < PLATFORM_FALLBACK_PER_HOUR + 5; i++) {
      if (
        await enqueueMailId(
          db,
          L.org.id,
          { kind: "planning", to: `s${i}@example.com`, subject: "Planning", text: "Bonjour" },
          cfg,
        )
      )
        n++;
    }
    expect(n).toBe(PLATFORM_FALLBACK_PER_HOUR);
    expect(await teamMailConfig(L.org.id)).toBeNull();
    // Les e-mails de sa propre boîte ne sont pas comptés : la limite ne concerne que la boîte ALTAIR.
    expect(
      (
        await db
          .select()
          .from(O)
          .where(and(eq(O.organizationId, L.org.id), eq(O.via, "plateforme")))
      ).length,
    ).toBe(PLATFORM_FALLBACK_PER_HOUR);
  });
});

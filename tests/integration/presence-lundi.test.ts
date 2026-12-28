/** Audit 360°, chantier 16 : l'alerte du lundi « à corriger en ligne » n'est dite qu'une fois. Données fictives, aucun réseau. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("@/lib/services/marketing/social-connexion", async (original) => ({
  ...(await original<typeof import("@/lib/services/marketing/social-connexion")>()),
  getMetaStatus: async () => ({ state: "connected", pageId: "1", pageName: "Le Lion" }),
  getFacebookPage: async () => ({ about: "", phone: "01 99 00 00 00", website: null, hours: {} }),
}));

const N = schema.notifications;
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lundi", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Lion SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Lion" })).id;
  await saveSeoProfile(A.ctx, {
    establishmentId: est,
    description: "Trattoria de quartier.",
    cuisines: "italienne",
    priceRange: "€€",
    phone: "01 40 00 00 00",
    email: "",
    website: "",
    menuUrl: "",
    links: {},
    keywords: "",
  });
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider: "meta",
    status: "connected",
    publicConfig: { pageName: "Le Lion" },
  });
});
afterAll(async () => {
  await pool.end();
});

/** Comme après une mise en ligne : plus rien en mémoire. */
async function afterRestart(iso: string) {
  vi.resetModules();
  const { runPresenceAlerts } = await import("@/lib/services/marketing/presence");
  return runPresenceAlerts(new Date(iso));
}

it("alerte effacée puis serveur redémarré le même lundi : elle ne revient pas, sauf le lundi suivant (C16-193)", async () => {
  expect(await afterRestart("2026-12-28T09:00:00Z")).toEqual({ notified: 1, checked: 1 });
  expect(await db.select().from(N).where(eq(N.kind, "presence_a_corriger"))).toHaveLength(1);
  await db.delete(N).where(eq(N.kind, "presence_a_corriger"));
  expect(await afterRestart("2026-12-28T11:00:00Z")).toEqual({ notified: 0, checked: 0 });
  const [c] = await db.select().from(schema.integrationConnections);
  expect(c!.publicConfig).toMatchObject({ pageName: "Le Lion" });
  expect(await afterRestart("2027-01-04T09:00:00Z")).toEqual({ notified: 1, checked: 1 });
});

it("serveur arrêté tout le lundi : l'alerte part le mardi, une seule fois ; jamais après le mercredi (C16-306)", async () => {
  expect(await afterRestart("2027-01-12T07:00:00Z")).toEqual({ notified: 0, checked: 0 });
  expect(await afterRestart("2027-01-12T09:00:00Z")).toEqual({ notified: 1, checked: 1 });
  expect(await afterRestart("2027-01-13T09:00:00Z")).toEqual({ notified: 0, checked: 0 });
  // Le lundi suivant garde son alerte ; manqué jusqu'au jeudi, on attend la semaine d'après.
  expect(await afterRestart("2027-01-18T09:00:00Z")).toEqual({ notified: 1, checked: 1 });
  expect(await afterRestart("2027-01-28T09:00:00Z")).toEqual({ notified: 0, checked: 0 });
});

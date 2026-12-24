/** Audit 360°, chantier 08, tour 23 : thermomètres et Marketing en attente dans « À faire ». Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { postsToApprove } from "@/lib/services/marketing/social-suivi";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T10:00:00Z");
const day = 86_400_000;
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, estB: string;

async function waiting(t: Tenant, establishmentId: string) {
  const own = { organizationId: t.ctx.organizationId, establishmentId };
  const post = (status: string, at: number, n: number) => ({
    ...own,
    source: "manuel",
    networks: ["instagram"],
    caption: `Publication fictive ${n}`,
    scheduledAt: new Date(now.getTime() + at),
    status,
    publicToken: `jeton-fictif-${establishmentId}-${n}`,
  });
  const posts = await db
    .insert(schema.socialPosts)
    .values([
      post("a_valider", 3 * day, 1),
      post("a_valider", day, 2),
      post("a_valider", -90 * day, 3),
      post("echec", -day, 4),
      post("echec", -20 * day, 5),
    ])
    .returning({ id: schema.socialPosts.id });
  await db.insert(schema.groupBookings).values({
    ...own,
    externalRef: `REF-${establishmentId}`,
    day: "2027-01-10",
    time: "12:30",
    service: "dejeuner",
    state: "confirmee",
    toValidate: true,
    origin: "pdf",
    pax: 40,
  });
  await db
    .insert(schema.haccpThermometers)
    .values({ ...own, name: "Sonde fictive", createdAt: new Date("2026-11-01") });
  return posts.map((p) => p.id);
}

beforeAll(async () => {
  await resetTestDatabase();
  const make = async (name: string) => {
    const t = await makeTenant(name);
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return { t, id: (await createEstablishment(t.ctx, { companyId: co.id, name })).id };
  };
  ({ t: A, id: est } = await make("Accueil Fictif"));
  ({ t: B, id: estB } = await make("Voisin"));
});
afterAll(async () => {
  await pool.end();
});

const KEYS = ["haccp-thermometre-", "marketing-groupes-", "marketing-echecs-", "marketing-a-valider-"];
const mine = async (ctx: AccessContext) =>
  (await homeTodo(ctx, ["haccp", "marketing"], now)).tasks.filter((t) => KEYS.some((k) => t.key.startsWith(k)));

describe("« À faire » : thermomètres et Marketing", () => {
  it("chaque chose en attente a sa tâche ; les vieux oublis et le voisin n'y sont pas", async () => {
    const ids = await waiting(A, est);
    await waiting(B, estB);
    const tasks = await mine(A.ctx);
    expect(Object.fromEntries(tasks.map((t) => [t.title, t.href]))).toEqual({
      "Thermomètre à vérifier": `/haccp/thermometres?e=${est}`,
      "Groupe à valider sous 48 h": `/groupes?e=${est}`,
      "Publication en échec": `/reseaux-sociaux/${ids[3]}`,
      // La plus proche s'ouvre d'abord ; celle de 90 jours n'est pas comptée.
      "2 publications à valider": `/reseaux-sociaux/${ids[1]}`,
    });
    expect((await homeTodo(A.ctx, ["haccp", "marketing"], now)).failed).toEqual([]);
  });

  it("selon les droits : la lecture seule n'a aucune de ces tâches ; le restaurant d'un autre compte est refusé", async () => {
    expect(await mine({ ...A.ctx, role: "viewer" })).toEqual([]);
    expect((await mine({ ...A.ctx, role: "chef" })).map((t) => t.module)).toEqual(["haccp"]);
    await expect(postsToApprove(A.ctx, estB, now)).rejects.toThrow();
  });
});

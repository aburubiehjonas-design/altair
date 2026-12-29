import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { permissionsForModuleRoles } from "@/lib/auth/module-roles";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Une alerte ne mène jamais à « Accès refusé » (C07-228). Données fictives. */
const N = schema.notifications,
  M = schema.memberships;
let A: Awaited<ReturnType<typeof makeTenant>>, finance: string, acheteur: string;

async function membre(email: string, v: Partial<typeof M.$inferInsert>) {
  const [u] = await db.insert(schema.users).values({ email, displayName: email, passwordHash: "x" }).returning();
  await db.insert(M).values({ organizationId: A.org.id, userId: u!.id, role: "module", allEstablishments: true, ...v });
  return { id: u!.id };
}
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Liens");
  finance = (
    await membre("finance@test.local", { permissionsAdded: permissionsForModuleRoles({ finance: "modification" }) })
  ).id;
  acheteur = (await membre("achats@test.local", { role: "purchasing" })).id;
});
beforeEach(() => db.delete(N));
afterAll(() => pool.end());

const liens = async () => new Map((await db.select().from(N)).map((n) => [n.userId, n.href]));

it("page refusée à une seule personne : elle garde l'information sans le lien, l'autre garde le lien", async () => {
  const href = "/achats/etablissements?p=semaine";
  const r = await dispatchNotification(db, A.org.id, [A.userId, finance], {
    category: "hygiene",
    kind: "ecart_ouvert",
    title: "Essai",
    href,
  });
  expect(r.inApp).toBe(2);
  expect(await liens()).toEqual(
    new Map([
      [A.userId, href],
      [finance, null],
    ]),
  );
});
it("page ouverte à tous : un seul envoi, lien intact", async () => {
  await dispatchNotification(db, A.org.id, [A.userId, acheteur], {
    category: "achats",
    title: "Essai 2",
    href: "/achats/commandes/recurrentes",
  });
  expect([...(await liens()).values()]).toEqual(["/achats/commandes/recurrentes", "/achats/commandes/recurrentes"]);
});
it("sans le lien, l'alerte dit encore de quel restaurant elle parle", async () => {
  const c = await createCompany(A.ctx, { legalName: "Lieux" });
  const port = await createEstablishment(A.ctx, { companyId: c.id, name: "Le Port" });
  await createEstablishment(A.ctx, { companyId: c.id, name: "La Gare" });
  await dispatchNotification(db, A.org.id, [finance], {
    category: "hygiene",
    kind: "ecart_ouvert",
    title: "Frigo trop chaud",
    href: `/haccp/actions-correctives?e=${port.id}`,
  });
  const [n] = await db.select().from(N);
  expect([n!.href, n!.body]).toEqual([null, "Le Port"]);
});

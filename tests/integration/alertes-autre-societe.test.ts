import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { unreadElsewhere } from "@/lib/services/core/feedback";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Compte de deux sociétés : les alertes à lire de l'autre se disent (C16-355). Données fictives. */
const N = schema.notifications,
  M = schema.memberships;
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, C: typeof A;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ouverte");
  B = await makeTenant("Voisine");
  C = await makeTenant("Etrangere");
  await db.insert(M).values({ organizationId: B.org.id, userId: A.userId, role: "manager", allEstablishments: true });
});
beforeEach(() => db.delete(N));
afterAll(() => pool.end());

const alert = (t: typeof A, title: string, category = "hygiene") =>
  dispatchNotification(db, t.org.id, [A.userId, t.userId], { category, kind: "ecart_ouvert", title, href: "/haccp" });
/** Lu comme sur la page : la base ne montre que la société ouverte. */
const elsewhere = () => withTenant(A.org.id, () => unreadElsewhere(A.ctx));

it("compte celles de l'autre société, jamais celles d'une société dont je ne suis pas membre", async () => {
  await alert(A, "Ici");
  expect(await elsewhere()).toEqual([]);
  await alert(B, "Là-bas 1");
  await alert(B, "Là-bas 2");
  await alert(C, "Chez un inconnu");
  expect(await elsewhere()).toEqual([{ id: B.org.id, name: B.org.name, unread: 2 }]);
});

it("lues, ou droit retiré là-bas : plus rien à annoncer", async () => {
  await alert(B, "Là-bas 3");
  expect(await elsewhere()).toHaveLength(1);
  const mine = and(eq(M.organizationId, B.org.id), eq(M.userId, A.userId));
  await db
    .update(M)
    .set({ permissionsRemoved: ["haccp.view", "haccp.manage", "haccp.record"] })
    .where(mine);
  const refused = await elsewhere();
  await db.update(M).set({ permissionsRemoved: [] }).where(mine);
  expect(refused).toEqual([]);
  await db.update(N).set({ readAt: new Date() });
  expect(await elsewhere()).toEqual([]);
});

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { db, pool } from "@/lib/db/pool";
import { loadAccessContext } from "@/lib/services/core/access";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { quiEstPrevenu, SUJETS_EQUIPE } from "@/lib/services/core/notification-equipe";
import { CATEGORIES } from "@/lib/notify/catalog";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 07 (Réglages), tour 184 : « Qui est prévenu » (C07-301).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  const c = await createCompany(A.ctx, { legalName: "Une SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Paris" })).id;
  await db.insert(schema.pushSubscriptions).values({
    organizationId: A.ctx.organizationId,
    userId: A.ctx.userId,
    endpoint: "https://fcm.googleapis.com/fcm/send/x",
    p256dh: "x",
    auth: "x",
    label: "Téléphone",
  } as never);
});
afterAll(async () => {
  await pool.end();
});
const hygiene = async () => (await quiEstPrevenu(A.ctx, est)).find((x) => x.code === "hygiene")!;

it("chaque sujet existe, et le téléphone relié compte", async () => {
  for (const s of SUJETS_EQUIPE) expect(CATEGORIES.some((c) => c.code === s.code)).toBe(true);
  const h = await hygiene();
  expect(h.label).toBe("Hygiène");
  expect(h.personnes).toEqual([expect.objectContaining({ id: A.ctx.userId, telephone: true, cloche: true })]);
  expect(h.joints).toBe(1);
});

it("téléphone et e-mail coupés : plus personne n'est joint, comme pour un vrai envoi", async () => {
  await setPreference(A.ctx, { category: "hygiene", channel: "push", enabled: false });
  await setPreference(A.ctx, { category: "hygiene", channel: "email", enabled: false });
  expect(await hygiene()).toMatchObject({ joints: 0, personnes: [{ telephone: false, email: false, cloche: true }] });
  const r = await dispatchNotification(db, A.ctx.organizationId, [A.ctx.userId], {
    category: "hygiene",
    kind: "temperature_hors_plage",
    title: "Chambre froide à 9 °C",
  });
  expect(r).toMatchObject({ inApp: 1, email: 0, push: 0 });
  const autres = (await quiEstPrevenu(A.ctx, est)).filter((x) => x.code !== "hygiene");
  expect(autres.every((x) => x.joints === 1)).toBe(true);
});

it("un membre dont l'accès est retiré n'y est plus, et la page reste réservée", async () => {
  const B = await makeTenant("Chef");
  await db
    .insert(schema.memberships)
    .values({ organizationId: A.ctx.organizationId, userId: B.ctx.userId, role: "chef", allEstablishments: true });
  const chef = (await loadAccessContext(B.ctx.userId, A.ctx.organizationId))!;
  expect((await hygiene()).personnes.map((p) => p.id)).toContain(chef.userId);
  await db
    .delete(schema.memberships)
    .where(
      and(eq(schema.memberships.userId, chef.userId), eq(schema.memberships.organizationId, A.ctx.organizationId)),
    );
  expect((await hygiene()).personnes.map((p) => p.id)).toEqual([A.ctx.userId]);
  await expect(quiEstPrevenu(chef, est)).rejects.toThrow(PermissionDeniedError);
});

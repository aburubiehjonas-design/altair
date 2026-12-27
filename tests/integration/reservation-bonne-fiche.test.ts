/** Marketing › Réservations : coordonnées corrigées, la réservation suit la fiche du bon client (audit 360°, C04-312). */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer } from "@/lib/services/reservations/customers";
import { createReservation, updateReservation } from "@/lib/services/reservations/reservations";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let ctx: AccessContext, est: string, stranger: string;
const day = addDays(todayParis(), 3);
const input = (name: string, phone: string | null, email: string | null = null) => ({
  establishmentId: est,
  day,
  time: "20:00",
  covers: 2,
  name,
  phone,
  email,
  status: "confirmee" as const,
});
const book = async (name: string, phone: string) => (await createReservation(ctx, input(name, phone))).reservation;
const fix = async (id: string, name: string, phone: string | null, email: string | null = null) =>
  (await updateReservation(ctx, id, input(name, phone, email))).reservation.customerId;

beforeAll(async () => {
  await resetTestDatabase();
  ({ ctx } = await makeTenant("Bonne fiche"));
  const co = await createCompany(ctx, { legalName: "Bonne fiche SAS" });
  est = (await createEstablishment(ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await createDefaultServices(ctx, est, { serviceCapacity: 80 });
  stranger = (
    await createCustomer(ctx, { lastName: "Inconnu", phone: "06 11 11 11 11", allergies: "Lait", allergyConsent: true })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

it("numéro mal saisi puis corrigé : la réservation quitte la fiche de l'inconnu", async () => {
  const known = await createCustomer(ctx, { lastName: "Moreau", phone: "06 22 22 22 22" });
  const a = await book("Moreau", "06 11 11 11 11");
  expect(a.customerId).toBe(stranger);
  expect(await fix(a.id, "Moreau", "06 22 22 22 22")).toBe(known.id);
  // Personne à ce numéro : une fiche au bon nom est créée.
  const b = await book("Petit", "06 11 11 11 11");
  const fresh = await fix(b.id, "Petit", "06 33 33 33 33");
  expect([stranger, known.id]).not.toContain(fresh);
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, fresh!));
  expect(c).toMatchObject({ lastName: "Petit", phone: "+33633333333", allergies: null });
});

it("même client qui change de numéro, ajoute un e-mail ou n'en laisse plus : il garde sa fiche", async () => {
  const r = await book("Roux", "06 44 44 44 41");
  expect(await fix(r.id, "Roux", "06 44 44 44 42")).toBe(r.customerId);
  expect(await fix(r.id, "Roux", "06 44 44 44 41", "roux@example.com")).toBe(r.customerId);
  expect(await fix(r.id, "M. Roux", null)).toBe(r.customerId);
  // Fiche au numéro changé depuis : une simple modification ne la détache pas.
  await db.update(schema.customers).set({ phone: "+33644444449" }).where(eq(schema.customers.id, r.customerId!));
  expect(await fix(r.id, "Roux", null)).toBe(r.customerId);
});

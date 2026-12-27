/** Marketing › Réservations : le client ou un collègue a changé la réservation pendant que la page était ouverte (chantier 21, tour 22). */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation, getReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: session.ctx }) }));
const { editBookingAction, reservationStatusAction } = await import("@/app/(app)/reservations-google/actions");

let ctx: AccessContext, est: string;
const day = addDays(todayParis(), 3);
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const idle = { status: "idle", message: null } as const;
const book = async (status: "en_attente" | "confirmee", time = "20:00") =>
  (
    await createReservation(ctx, {
      establishmentId: est,
      day,
      time,
      covers: 2,
      name: "Client Test",
      source: "google",
      status,
    } as never)
  ).reservation.id;
const read = async (id: string) => (await getReservation(ctx, id)).reservation;

beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Gestes");
  ctx = A.ctx;
  session.ctx = ctx;
  const co = await createCompany(ctx, { legalName: "Gestes SAS" });
  est = (await createEstablishment(ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await createDefaultServices(ctx, est, { serviceCapacity: 50 });
});
afterAll(async () => {
  await pool.end();
});

it("demande annulée par le client : « Confirmer » sur une page ancienne ne la fait pas revenir", async () => {
  const id = await book("en_attente");
  await setReservationStatus(ctx, id, "annulee", { reason: "Annulée par le client" });
  const r = await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "en_attente" }));
  expect(r).toMatchObject({ status: "error", message: expect.stringMatching(/maintenant « Annulée »/) });
  expect((await read(id)).status).toBe("annulee");
  // Remise voulue, depuis la liste des annulées.
  expect(await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "annulee" }))).toMatchObject({
    status: "success",
  });
  expect((await read(id)).status).toBe("confirmee");
});

it("client sans e-mail : la réponse et la liste disent de l'appeler (C04-281)", async () => {
  const id = await book("en_attente");
  const r = await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "en_attente" }));
  const phone = (await read(id)).phone;
  expect(r.message).toMatch(
    phone ? /^Fait\. ALTAIR n'a pas prévenu le client : appelez-le au 0/ : /n'a pas laissé de téléphone/,
  );
  const { days } = await upcomingReservations(ctx, est, day);
  expect(days.flatMap((d) => d.rows).find((x) => x.id === id)).toMatchObject({ told: false });
  // Noter la venue, puis corriger : le client n'attend aucune nouvelle, rien n'est dit.
  await reservationStatusAction(idle, form({ id, status: "arrivee", vu: "confirmee" }));
  expect((await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "arrivee" }))).message).toBe("Fait.");
});

it("réservation déplacée par un collègue : corriger le téléphone ne la remet pas à l'ancienne heure", async () => {
  const id = await book("confirmee", "19:30");
  const lu = { day, time: "19:30", covers: "2", name: "Client Test", phone: "", email: "", request: "" };
  const send = (change: Record<string, string>) =>
    editBookingAction(idle, form({ id, ...lu, ...change, [CHAMPS_LUS]: champsLus(lu) }));
  expect(await send({ time: "20:30", covers: "4" })).toMatchObject({ status: "success" });
  expect(await send({ phone: "06 12 34 56 78" })).toMatchObject({ status: "success" });
  expect(await read(id)).toMatchObject({ time: "20:30", covers: 4, phone: "+33612345678" });
});

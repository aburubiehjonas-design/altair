/**
 * Marketing › Réservations, audit 360° tour 5 (C04-037 à C04-041) : répondre à une demande, annuler, noter la venue, voir
 * les réservations lointaines et fermer des jours. Les gestes passent par les vraies actions des boutons de la page.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  closeDays,
  createDefaultServices,
  createReservation,
  removeException,
  upcomingExceptions,
} from "@/lib/services/reservations/reservations";
import { publicBook, publicTimes, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { makeTenant, resetTestDatabase } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown as AccessContext }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/web/mail-after", () => ({ deliverAfterResponse: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  currentSession: async () => ({ ctx: session.ctx }),
  requirePage: async () => ({ ctx: session.ctx }),
}));
import { closeDaysAction, openPageAction, reservationStatusAction } from "@/app/(app)/reservations-google/actions";

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
const IDLE = { status: "idle", message: null } as const;
const TODAY = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const act = (id: string, status: string) => reservationStatusAction(IDLE, form({ id, status }));
const book = async (day: string, name: string, status: "en_attente" | "confirmee") =>
  (
    await createReservation(A.ctx, {
      establishmentId: est,
      day,
      time: "20:00",
      covers: 2,
      name,
      email: `${name.toLowerCase()}@example.com`,
      status,
    })
  ).reservation;
const row = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0]!;
const mails = (to: string) =>
  db
    .select({ kind: schema.emailOutbox.kind })
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.toEmail, to)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reponses");
  B = await makeTenant("Voisin");
  session.ctx = A.ctx;
  const co = await createCompany(A.ctx, { legalName: "Reponses SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 100 });
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
  });
  token = (
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: false,
      leadMinutes: 0,
      days: 60,
      message: "",
    })
  ).onlineToken!;
});
afterAll(async () => {
  await pool.end();
});

describe("répondre à une réservation", () => {
  it("« Refuser » annule la demande et prévient le client", async () => {
    const r = await book(addDays(TODAY, 3), "Refus", "en_attente");
    expect(await act(r.id, "annulee")).toMatchObject({ status: "success" });
    expect(await row(r.id)).toMatchObject({ status: "annulee" });
    expect(await mails("refus@example.com")).toEqual([{ kind: "reservation_annulation" }]);
  });

  it("« Confirmer » envoie la confirmation promise, une seule fois", async () => {
    const r = await book(addDays(TODAY, 3), "Oui", "en_attente");
    const both = await Promise.all([act(r.id, "confirmee"), act(r.id, "confirmee")]);
    expect(both.some((x) => x.status === "success")).toBe(true);
    expect(await row(r.id)).toMatchObject({ status: "confirmee" });
    expect(await mails("oui@example.com")).toEqual([{ kind: "reservation_confirmation" }]);
  });

  it("une réservation confirmée s'annule ; la venue se note et se corrige sans e-mail", async () => {
    const c = await book(addDays(TODAY, 5), "Annule", "confirmee");
    expect(await act(c.id, "annulee")).toMatchObject({ status: "success" });
    expect(await mails("annule@example.com")).toEqual([{ kind: "reservation_annulation" }]);

    const v = await book(TODAY, "Venu", "confirmee");
    await act(v.id, "no_show");
    let day = (await upcomingReservations(A.ctx, est, TODAY)).days.find((d) => d.day === TODAY)!;
    expect(day).toMatchObject({ covers: 0, rows: [{ status: "no_show" }] }); // visible pour corriger, hors couverts
    await act(v.id, "confirmee");
    await act(v.id, "arrivee");
    day = (await upcomingReservations(A.ctx, est, TODAY)).days.find((d) => d.day === TODAY)!;
    expect(day).toMatchObject({ covers: 2, rows: [{ status: "arrivee" }] });
    expect(await mails("venu@example.com")).toEqual([]);
    expect(await act(v.id, "terminee")).toMatchObject({ status: "error" });
  });

  it("une réservation passée reste à noter ; l'heure d'arrivée est celle de la réservation", async () => {
    const p = await book(addDays(TODAY, -2), "Hier", "confirmee");
    expect((await upcomingReservations(A.ctx, est, TODAY)).toRecord.map((r) => r.id)).toEqual([p.id]);
    await act(p.id, "arrivee");
    expect((await row(p.id)).arrivedAt).toEqual(p.startsAt);
    expect((await upcomingReservations(A.ctx, est, TODAY)).toRecord).toEqual([]);
  });

  it("une demande au-delà de 14 jours se voit et compte dans « À confirmer »", async () => {
    const far = addDays(TODAY, 40);
    const r = await book(far, "Loin", "en_attente");
    const up = await upcomingReservations(A.ctx, est, TODAY);
    expect(up.later.map((d) => d.day)).toEqual([far]);
    expect(up.days.some((d) => d.day === far)).toBe(false);
    expect(up.pending).toBe(1);
    await act(r.id, "confirmee");
    expect((await upcomingReservations(A.ctx, est, TODAY)).pending).toBe(0);
  });
});

describe("jours fermés à la réservation", () => {
  it("une période fermée ne se réserve plus en ligne, puis se rouvre", async () => {
    const d1 = addDays(TODAY, 20),
      d2 = addDays(TODAY, 21);
    await book(d2, "Dejala", "confirmee");
    expect((await publicTimes(token, d1, 2)).length).toBeGreaterThan(0);
    const r = await closeDaysAction(IDLE, form({ establishmentId: est, from: d1, to: d2, note: "Congés" }));
    expect(r.message).toMatch(/2 jours fermés.*1 réservation déjà prise/);
    expect(await publicTimes(token, d1, 2)).toEqual([]);
    await expect(
      publicBook(
        token,
        { day: d1, time: "20:00", covers: 2, name: "Tard", phone: "0611223344" },
        { ip: null, userAgent: null },
      ),
    ).rejects.toThrow(/plus disponible/);
    // Deuxième envoi : rien en double.
    expect(await closeDays(A.ctx, { establishmentId: est, from: d1, to: d2 }, TODAY)).toMatchObject({ closed: 0 });
    const list = await upcomingExceptions(A.ctx, est, TODAY);
    expect(list.map((x) => [x.day, x.note])).toEqual([
      [d1, "Congés"],
      [d2, "Congés"],
    ]);
    await expect(removeException(B.ctx, list[0]!.id)).rejects.toThrow(/introuvable/);
    await removeException(A.ctx, list[0]!.id);
    expect((await publicTimes(token, d1, 2)).length).toBeGreaterThan(0);
  });

  it("garde-fous : date passée, période à l'envers ou trop longue, droits", async () => {
    const at = (from: string, to?: string) => closeDays(A.ctx, { establishmentId: est, from, to }, TODAY);
    await expect(at(addDays(TODAY, -1))).rejects.toThrow(/à venir/);
    await expect(at(addDays(TODAY, 5), addDays(TODAY, 4))).rejects.toThrow(/avant son début/);
    await expect(at(TODAY, addDays(TODAY, 200))).rejects.toThrow(/62 jours/);
    await expect(
      closeDays({ ...A.ctx, role: "viewer" }, { establishmentId: est, from: TODAY }, TODAY),
    ).rejects.toThrow();
    await expect(closeDays(B.ctx, { establishmentId: est, from: TODAY }, TODAY)).rejects.toThrow();
  });

  it("délai, horizon et message se règlent ; un champ absent garde sa valeur", async () => {
    const base = { establishmentId: est, enabled: "1", maxCovers: "8" };
    await openPageAction(IDLE, form({ ...base, leadMinutes: "180", days: "30", message: "Terrasse sur demande" }));
    await openPageAction(IDLE, form(base));
    const [s] = await db
      .select()
      .from(schema.reservationSettings)
      .where(eq(schema.reservationSettings.establishmentId, est));
    expect(s).toMatchObject({ onlineLeadMinutes: 180, onlineDays: 30, onlineMessage: "Terrasse sur demande" });
  });
});

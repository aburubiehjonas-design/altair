/**
 * Marketing › Réservations, audit 360° tour 5 (C04-037 à C04-041) : répondre à une demande, annuler, noter la venue, voir
 * les réservations lointaines et fermer des jours. Les gestes passent par les vraies actions des boutons de la page.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { seal } from "@/lib/auth/secret-box";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  closeDays,
  createDefaultServices,
  removeExceptions,
  upcomingExceptions,
} from "@/lib/services/reservations/reservations-services";
import { createReservation } from "@/lib/services/reservations/reservations";
import { tellUndelivered } from "@/lib/services/core/mail-retours";
import { publicBook, publicTimes, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { makeTenant, resetTestDatabase } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown as AccessContext }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/web/mail-after", () => ({ deliverAfterResponse: vi.fn() }));
const cartes = vi.hoisted(() => vi.fn());
vi.mock("@/lib/web/cartes-after", () => ({ refreshCardsAfterResponse: cartes }));
vi.mock("@/lib/auth/session", () => ({
  currentSession: async () => ({ ctx: session.ctx }),
  requirePage: async () => ({ ctx: session.ctx }),
}));
import {
  addBookingAction,
  closeDaysAction,
  reopenDayAction,
  editBookingAction,
  openPageAction,
  reservationStatusAction,
} from "@/app/(app)/reservations-google/actions";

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
  A = await makeTenant("Reponses", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Voisin", "owner", ["haccp", "rh", "achats", "marketing"]);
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
    cartes.mockClear();
    await act(v.id, "arrivee");
    // La carte de fidélité rangée dans le téléphone du client suit sa venue (C04-069).
    expect(cartes).toHaveBeenCalledWith(A.org.id, (await row(v.id)).customerId);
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
    // Notée par erreur après coup : la ligne reste visible, « Corriger » la remet dans les venues à noter (tour 142).
    const list = () => upcomingReservations(A.ctx, est, TODAY);
    expect((await list()).recorded.map((r) => [r.id, r.status])).toEqual([[p.id, "arrivee"]]);
    expect(await act(p.id, "confirmee")).toMatchObject({ status: "success" });
    expect((await list()).recorded).toEqual([]);
    await act(p.id, "no_show");
    expect((await list()).recorded.map((r) => [r.id, r.status])).toEqual([[p.id, "no_show"]]);
    expect((await list()).toRecord).toEqual([]);
    await act(p.id, "confirmee");
    expect((await list()).toRecord.map((r) => r.id)).toEqual([p.id]);
    expect(await mails("hier@example.com")).toEqual([]);
    await act(p.id, "arrivee");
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
    await expect(removeExceptions(B.ctx, [list[0]!.id])).rejects.toThrow(/introuvable/);
    // Toute la période d'un appui ; un jour déjà rouvert par un collègue ne bloque pas les autres.
    const ids = list.map((x) => x.id);
    await removeExceptions(A.ctx, [ids[0]!]);
    expect((await publicTimes(token, d1, 2)).length).toBeGreaterThan(0);
    expect(await reopenDayAction(IDLE, form({ ids: ids.join(",") }))).toMatchObject({
      status: "success",
      message: "1 jour rouvert.",
    });
    expect(await upcomingExceptions(A.ctx, est, TODAY)).toEqual([]);
    expect(await reopenDayAction(IDLE, form({ ids: ids.join(",") }))).toMatchObject({ status: "error" });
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

  describe("ajouter et modifier une réservation (tour 6, C04-043 et C04-044)", () => {
    const D = addDays(TODAY, 25);
    const base = { day: D, time: "20:00", covers: "2", name: "Appel", phone: "06 11 00 22 33", source: "telephone" };
    const add = (o: Record<string, string> = {}) =>
      addBookingAction(IDLE, form({ establishmentId: est, ...base, ...o }));
    const byName = async (name: string) =>
      db
        .select()
        .from(schema.reservations)
        .where(and(eq(schema.reservations.establishmentId, est), eq(schema.reservations.name, name)));

    it("un appel noté prend sa place dans les disponibilités en ligne", async () => {
      expect(await add()).toMatchObject({ status: "success", message: "Réservation ajoutée." });
      const [r] = await byName("Appel");
      expect(r).toMatchObject({ source: "telephone", status: "confirmee", phone: "+33611002233", covers: 2 });
      expect(r!.customerId).toBeTruthy();
      // Tout le reste du service pris au téléphone : la page publique ne propose plus d'heure.
      const [svc] = await db
        .select()
        .from(schema.reservationServices)
        .where(and(eq(schema.reservationServices.establishmentId, est), eq(schema.reservationServices.name, "Soir")));
      expect((await publicTimes(token, D, 2)).some((t) => t.time >= "19:00")).toBe(true);
      await add({ name: "Tablee", phone: "", covers: String(svc!.serviceCapacity! - 2) });
      expect((await publicTimes(token, D, 2)).some((t) => t.time >= "19:00")).toBe(false);
      const full = await add({ name: "Trop", phone: "" });
      expect(full).toMatchObject({ status: "error" });
      expect(full.message).toMatch(/Accepter quand même/);
      expect(await add({ name: "Trop", phone: "", force: "1" })).toMatchObject({ status: "success" });
    });

    it("le même envoi deux fois ne crée qu'une réservation, avec un seul e-mail", async () => {
      const f = {
        name: "Doublon",
        day: addDays(D, 1),
        email: "doublon@example.com",
        sendEmail: "1",
        _envoi: crypto.randomUUID(),
      };
      const [a, b] = await withTenant(A.ctx.organizationId, () => Promise.all([add(f), add(f)]));
      expect(a.message).toBe("Réservation ajoutée. E-mail envoyé au client.");
      expect(b).toEqual(a);
      expect(await byName("Doublon")).toHaveLength(1);
      expect(await mails("doublon@example.com")).toHaveLength(1);
    });

    it("refuse une date passée, un téléphone illisible et l'établissement d'un autre", async () => {
      expect((await add({ name: "Illisible", day: addDays(TODAY, -1) })).message).toMatch(/à venir/);
      expect((await add({ name: "Illisible", phone: "12" })).message).toMatch(/téléphone mal écrit/);
      expect((await add({ name: "Illisible", establishmentId: crypto.randomUUID() })).status).toBe("error");
      expect(await byName("Illisible")).toHaveLength(0);
    });

    it("une annulation par erreur se remet : client prévenu, avertissement si la place est reprise", async () => {
      const day = addDays(D, 4);
      const r = await book(day, "Erreur", "confirmee");
      const n = (await mails("erreur@example.com")).length;
      await act(r.id, "annulee");
      const list = (await upcomingReservations(A.ctx, est, TODAY)).cancelled;
      expect(list.find((x) => x.id === r.id)).toMatchObject({ reason: "Refusée ou annulée par le restaurant" });
      expect(await act(r.id, "confirmee")).toMatchObject({ message: "Fait · e-mail envoyé au client." });
      expect(await row(r.id)).toMatchObject({ status: "confirmee", cancelledAt: null, cancelReason: null });
      expect(await mails("erreur@example.com")).toHaveLength(n + 2);
      await act(r.id, "annulee");
      const [svc] = await db
        .select()
        .from(schema.reservationServices)
        .where(and(eq(schema.reservationServices.establishmentId, est), eq(schema.reservationServices.name, "Soir")));
      await add({ day, name: "Prise", phone: "", covers: String(svc!.serviceCapacity!) });
      expect((await act(r.id, "confirmee")).message).toMatch(/Attention : il reste 0 place/);
      expect((await upcomingReservations(A.ctx, est, TODAY)).cancelled.some((x) => x.id === r.id)).toBe(false);
    });

    it("modifier prévient le client une fois, garde l'origine et la demande en attente", async () => {
      const r = await book(addDays(D, 2), "Bouge", "en_attente");
      const edit = (o: Record<string, string>) =>
        editBookingAction(
          IDLE,
          form({ id: r.id, day: r.day, time: "20:00", covers: "2", name: "Bouge", sendEmail: "1", ...o }),
        );
      const email = { email: "bouge@example.com" };
      const before = (await mails(email.email)).length;
      expect(await edit({ ...email, request: "Terrasse" })).toMatchObject({ message: "Réservation modifiée." });
      expect(await mails(email.email)).toHaveLength(before);
      expect(await edit({ ...email, covers: "4", time: "20:30" })).toMatchObject({
        message: "Réservation modifiée. E-mail envoyé au client.",
      });
      expect(await row(r.id)).toMatchObject({ covers: 4, time: "20:30", status: "en_attente", source: r.source });
      expect(await mails(email.email)).toHaveLength(before + 1);
      await act(r.id, "annulee");
      expect((await edit({ covers: "5" })).status).toBe("error");
      expect((await row(r.id)).covers).toBe(4);
    });

    it("adresse corrigée : la confirmation repart à la nouvelle, et l'alerte se règle (C16-350)", async () => {
      const r = await book(addDays(D, 3), "Coquille", "confirmee");
      const edit = (o: Record<string, string>) =>
        editBookingAction(
          IDLE,
          form({ id: r.id, day: r.day, time: "20:00", covers: "2", name: "Coquille", sendEmail: "1", ...o }),
        );
      await db.transaction((tx) =>
        tellUndelivered(
          tx,
          {
            id: crypto.randomUUID(),
            org: A.ctx.organizationId,
            kind: "reservation_confirmation",
            to: "coquille@example.com",
            request: null,
          },
          "Adresse inconnue.",
        ),
      );
      const alert = async () =>
        (
          await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "reservation_non_remise"))
        ).find((n) => n.title.includes("Coquille"))!;
      expect((await alert()).body).toContain("la confirmation y repart");
      expect(await edit({ email: "juste@example.com" })).toMatchObject({
        message: "Réservation modifiée. E-mail envoyé au client.",
      });
      expect(await mails("juste@example.com")).toEqual([{ kind: "reservation_confirmation" }]);
      expect((await alert()).readAt).not.toBeNull();
      // Rien de plus ensuite, ni sans la case, ni quand l'adresse est retirée.
      expect(await edit({ email: "Juste@example.com" })).toMatchObject({ message: "Réservation modifiée." });
      expect(await edit({ email: "autre@example.com", sendEmail: "" })).toMatchObject({
        message: "Réservation modifiée.",
      });
      expect(await edit({ email: "" })).toMatchObject({ message: "Réservation modifiée." });
      expect(await mails("juste@example.com")).toHaveLength(1);
      expect(await mails("autre@example.com")).toHaveLength(0);
    });
  });
});

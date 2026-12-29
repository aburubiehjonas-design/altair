/** Groupes du Club et places vendues en ligne (C04-288) : dit, ajusté d'un geste, suivi quand le groupe change. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { applyClubGroups } from "@/lib/services/marketing/group-bookings";
import { marketingToday } from "@/lib/services/marketing/today";
import { addException, closeDays, createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { publicTimes, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import {
  APART_NOTE,
  GROUP_NOTE,
  expectedGroups,
  fitPlacesToGroups,
  groupShortfalls,
} from "@/lib/services/reservations/reservations-groupes";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { repondre } from "@/lib/services/steering/ialtair";
import { serviceBriefing } from "@/lib/services/steering/service-briefing";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2027-01-10T09:00:00Z");

vi.mock("server-only", () => ({}));
const TODAY = "2027-01-10",
  NOW = new Date("2027-01-10T09:00:00Z"),
  D = "2027-01-19",
  D2 = "2027-01-21";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;

const group = (o: Record<string, unknown> = {}) => ({
  externalRef: "EX-1",
  day: D,
  time: "12:00",
  service: "dejeuner" as const,
  state: "confirmee" as const,
  toValidate: false,
  pax: 48,
  agency: "Voyages Exemple",
  ...o,
});
const read = (...groups: ReturnType<typeof group>[]) =>
  applyClubGroups(A.ctx, est, { groups: groups as never }, "compte");
const list = () => groupShortfalls(A.ctx, est, TODAY);
const lunch = async (day: string, covers: number) =>
  (await publicTimes(token, day, covers, NOW)).filter((t) => t.service === "Midi").length;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupes places", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Voisin", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Groupes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 50 });
  const row = await saveOnlineSettings(A.ctx, {
    establishmentId: est,
    enabled: true,
    maxCovers: 8,
    autoConfirm: true,
    leadMinutes: 60,
    days: 60,
  });
  token = row.onlineToken!;
});
afterAll(async () => {
  await pool.end();
});

describe("places en ligne et groupes du Club", () => {
  it("groupe attendu dit à côté des réservations, même un jour sans aucune table (C04-319 à C04-322)", async () => {
    const at = new Date(`${D}T09:00:00Z`);
    const tile = async () => (await serviceBriefing(A.ctx, [], at)).bookings;
    const todo = async () =>
      (await homeTodo(A.ctx, ["marketing"], NOW)).tasks.filter((t) => t.key.startsWith("marketing-groupes-fermeture"));
    const ask = async (q: string) =>
      (await repondre(A.ctx, q, { view: viewOf({ modulePacks: PACKS.map((x) => x.code) }), isDemo: false }, null, at))
        .blocs[0]!.texte;
    expect(await tile()).toBeUndefined();
    await read(group({ childPax: 2 }), group({ externalRef: "EX-2", state: "annulee", pax: 30 }));
    expect(await tile()).toEqual({ count: 0, covers: 0, groups: { count: 1, people: 50 } });
    expect(await expectedGroups(A.ctx, [est], D, D)).toEqual([
      { establishmentId: est, day: D, time: "12:00", people: 50, option: false },
    ]);
    await expect(expectedGroups(B.ctx, [est], D, D)).rejects.toThrow();
    expect(await ask("combien de réservations aujourd'hui")).toContain(
      "1 groupe du Club : 50 personnes, le 19/01/2027",
    );
    expect(await ask("combien de réservations ce soir")).not.toContain("groupe du Club");
    // Congés notés dans HACCP ce jour-là : le groupe est rappelé à l'accueil.
    expect(await todo()).toEqual([]);
    const H = schema.haccpDaySettings;
    await db.insert(H).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closures: [{ from: D, to: D, label: "Travaux" }],
    });
    expect(await todo()).toMatchObject([{ level: "urgent", detail: expect.stringContaining("prévenir le Club") }]);
    await db.delete(H).where(eq(H.establishmentId, est));
    await db.delete(schema.groupBookings).where(eq(schema.groupBookings.establishmentId, est));
  });

  it("le service vendu en trop est dit, puis réduit d'un geste", async () => {
    expect(await list()).toEqual([]);
    await read(group());
    expect(await list()).toMatchObject([{ day: D, service: "Midi", people: 48, places: 50, target: 2 }]);
    // Dit aussi dans Marketing › Aujourd'hui, tant que les places ne suivent pas (C04-290).
    const told = async () =>
      (await marketingToday(A.ctx, est, TODAY, NOW)).alerts.filter((a) => a.href.startsWith("/reservations-google"));
    expect(await told()).toMatchObject([{ text: expect.stringContaining("(1 service)") }]);
    expect(await lunch(D, 8)).toBeGreaterThan(0);
    // Deux personnes en même temps : une seule exception.
    await Promise.all([fitPlacesToGroups(A.ctx, est, TODAY), fitPlacesToGroups(A.ctx, est, TODAY)]);
    expect(await db.select().from(schema.reservationExceptions)).toHaveLength(1);
    expect(await list()).toEqual([]);
    expect(await told()).toEqual([]);
    expect(await lunch(D, 8)).toBe(0);
    expect(await lunch(D, 2)).toBeGreaterThan(0);
    // Le soir n'est pas touché.
    expect((await publicTimes(token, D, 8, NOW)).some((t) => t.service === "Soir")).toBe(true);
  });

  it("le groupe grossit : service fermé ; annulé : les places reviennent", async () => {
    await read(group({ pax: 60 }));
    expect(await list()).toMatchObject([{ people: 60, places: 2, target: 0 }]);
    await fitPlacesToGroups(A.ctx, est, TODAY);
    expect(await lunch(D, 2)).toBe(0);
    expect(await list()).toEqual([]);
    await read(group({ pax: 60, state: "annulee" }));
    expect(await list()).toMatchObject([{ people: 0, places: 0, target: 50 }]);
    expect(await fitPlacesToGroups(A.ctx, est, TODAY)).toBe(1);
    expect(await db.select().from(schema.reservationExceptions)).toHaveLength(0);
    expect(await lunch(D, 8)).toBeGreaterThan(0);
  });

  it("salle à part : décidé une fois, les places restent entières", async () => {
    await read(group({ externalRef: "EX-2", day: D2, time: "19:30", service: "diner", pax: 20 }));
    expect(await list()).toMatchObject([{ day: D2, service: "Soir", target: 30 }]);
    await fitPlacesToGroups(A.ctx, est, TODAY, true);
    expect(await list()).toEqual([]);
    const x = schema.reservationExceptions;
    expect(await db.select().from(x).where(eq(x.day, D2))).toMatchObject([
      { closed: false, serviceCapacity: 50, note: APART_NOTE },
    ]);
  });

  it("limite posée par l'équipe : gardée par les deux boutons et rendue après l'annulation", async () => {
    const day = "2027-01-22",
      x = schema.reservationExceptions,
      s = schema.reservationServices;
    const [midi] = await db
      .select()
      .from(s)
      .where(and(eq(s.establishmentId, est), eq(s.name, "Midi")));
    await addException(A.ctx, {
      establishmentId: est,
      day,
      serviceId: midi!.id,
      closed: false,
      serviceCapacity: 20,
      note: "Travaux",
    });
    const g = { externalRef: "EX-5", day, state: "option", pax: 40 } as never;
    await read(group(g));
    expect(await list()).toMatchObject([{ day, people: 40, option: 40, places: 20, target: 10, capacity: 20 }]);
    await fitPlacesToGroups(A.ctx, est, TODAY);
    expect(await list()).toEqual([]);
    expect(await lunch(day, 8)).toBeGreaterThan(0);
    await read(group({ ...(g as object), pax: 45 }));
    await fitPlacesToGroups(A.ctx, est, TODAY);
    // 5 places restent : une table de 8 ne passe plus.
    expect(await lunch(day, 8)).toBe(0);
    await read(group({ ...(g as object), state: "annulee" }));
    expect(await list()).toMatchObject([{ day, people: 0, target: 20 }]);
    await fitPlacesToGroups(A.ctx, est, TODAY);
    expect(await db.select().from(x).where(eq(x.day, day))).toMatchObject([{ note: "Travaux", serviceCapacity: 20 }]);
    // Salle à part : la limite de l'équipe compte toujours, 60 places ne reviennent pas.
    await read(group(g));
    await fitPlacesToGroups(A.ctx, est, TODAY, true);
    expect(await list()).toEqual([]);
    expect(
      (await db.select().from(x).where(eq(x.day, day)).orderBy(x.serviceCapacity)).map((r) => r.serviceCapacity),
    ).toEqual([20, 50]);
  });

  it("jour déjà fermé par l'équipe, page fermée, autre société, droit manquant", async () => {
    const day = "2027-01-25";
    await closeDays(A.ctx, { establishmentId: est, from: day, note: "Travaux" }, TODAY);
    await read(group({ externalRef: "EX-3", day }));
    expect(await list()).toEqual([]);
    const x = schema.reservationExceptions;
    expect(
      await db
        .select()
        .from(x)
        .where(and(eq(x.day, day), eq(x.note, GROUP_NOTE))),
    ).toHaveLength(0);
    await expect(groupShortfalls(B.ctx, est, TODAY)).rejects.toThrow();
    await expect(fitPlacesToGroups({ ...A.ctx, role: "chef" }, est, TODAY)).rejects.toThrow();
    await read(group({ externalRef: "EX-4", day: "2027-01-26" }));
    expect(await list()).toHaveLength(1);
    await db
      .update(schema.reservationSettings)
      .set({ onlineEnabled: false })
      .where(eq(schema.reservationSettings.establishmentId, est));
    expect(await list()).toEqual([]);
  });
});

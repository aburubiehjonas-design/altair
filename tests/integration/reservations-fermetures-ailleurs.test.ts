/** Congés notés dans HACCP ou jour fermé sur Google, mais page de réservation encore ouverte (C04-291). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { marketingToday } from "@/lib/services/marketing/today";
import {
  bookingsWhileClosed,
  closedAmong,
  closedElsewhere,
  closedWeekdaysBookable,
  openOnGoogle,
} from "@/lib/services/reservations/reservations-fermetures";
import { closeDays, createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { DAYS, emptyWeek } from "@/lib/google/fiche-edit";
import { GOOGLE_PROVIDER } from "@/lib/services/marketing/google-connection";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2027-01-10T09:00:00Z");

vi.mock("server-only", () => ({}));
const TODAY = "2027-01-10",
  NOW = new Date("2027-01-10T09:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const list = () => closedElsewhere(A.ctx, est, TODAY);
const online = (enabled: boolean) =>
  saveOnlineSettings(A.ctx, {
    establishmentId: est,
    enabled,
    maxCovers: 8,
    autoConfirm: true,
    leadMinutes: 60,
    days: 60,
  });
const told = async () =>
  (await marketingToday(A.ctx, est, TODAY, NOW)).alerts.filter((a) => a.text.startsWith("Restaurant fermé"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermetures", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Voisin", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fermetures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 50 });
  await db.insert(schema.haccpDaySettings).values({
    establishmentId: est,
    organizationId: A.ctx.organizationId,
    closures: [
      { from: "2027-02-01", to: "2027-02-07", label: "Congés" },
      { from: "2027-01-05", to: "2027-01-06", label: "Passé" },
    ],
    openDays: ["2027-02-04"],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("restaurant fermé, mais encore réservable en ligne", () => {
  it("page fermée : rien à dire", async () => {
    expect(await list()).toEqual([]);
    expect(await told()).toEqual([]);
  });

  it("les congés HACCP sont dits, sans le jour rouvert, puis réglés en fermant la période", async () => {
    await online(true);
    expect(await list()).toEqual([
      { from: "2027-02-01", to: "2027-02-03", google: false },
      { from: "2027-02-05", to: "2027-02-07", google: false },
    ]);
    expect(await told()).toMatchObject([
      { text: "Restaurant fermé du 1er février au 3 février, mais encore réservable en ligne." },
    ]);
    for (const r of await list())
      await closeDays(A.ctx, { establishmentId: est, from: r.from, to: r.to, note: "Congés" }, TODAY);
    expect(await list()).toEqual([]);
    expect(await told()).toEqual([]);
    expect(await db.select().from(schema.reservationExceptions)).toHaveLength(6);
  });

  it("fiche Google : ouverte pendant les congés, dite ; jour fermé sur Google, attribué à Google", async () => {
    const open = () => openOnGoogle(A.ctx, est, TODAY);
    expect(await open()).toEqual([]);
    const slot = [{ open: "12:00", close: "22:00" }];
    const week = { ...emptyWeek(), ...Object.fromEntries(DAYS.slice(1).map((d) => [d, slot])) };
    const info = (specialDays?: object[]) => ({ insights: { info: { week, openStatus: "OPEN", specialDays } } });
    const IC = schema.integrationConnections;
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: GOOGLE_PROVIDER,
      status: "connected",
      publicConfig: info(),
    });
    // Jours exceptionnels jamais lus : rien n'est affirmé.
    expect(await open()).toEqual([]);
    const closed = (date: string) => ({ date, closed: true, open: "", close: "" });
    // Le 1er février est un lundi, fermé d'habitude sur Google ; le 3 y est déjà marqué fermé.
    await db.update(IC).set({ publicConfig: info([closed("2027-02-03"), closed("2027-02-20")]) });
    expect(await open()).toEqual([
      { from: "2027-02-02", to: "2027-02-02" },
      { from: "2027-02-05", to: "2027-02-07" },
    ]);
    // Plus de 30 jours d'avance : toujours attribué à Google, jamais à HACCP.
    expect(await list()).toEqual([{ from: "2027-02-20", to: "2027-02-20", google: true }]);
    await db.delete(IC);
  });

  it("jour fermé chaque semaine dans HACCP, mais service en ligne ce jour-là", async () => {
    const read = () => closedWeekdaysBookable(A.ctx, est);
    const set = (o: object, t: typeof schema.haccpDaySettings | typeof schema.reservationServices) =>
      db.update(t).set(o).where(eq(t.establishmentId, est));
    expect(await read()).toEqual([]);
    // 0 = lundi, 6 = dimanche dans HACCP.
    await set({ closedWeekdays: [6, 0] }, schema.haccpDaySettings);
    expect(await read()).toEqual([1, 7]);
    await set({ weekdays: [2, 3, 4, 5, 6, 7] }, schema.reservationServices);
    expect(await read()).toEqual([7]);
    await online(false);
    expect(await read()).toEqual([]);
    await online(true);
    await set({ closedWeekdays: null }, schema.haccpDaySettings);
    await expect(closedWeekdaysBookable(B.ctx, est)).rejects.toThrow();
  });

  it("jour où aucun service n'est ouvert : pas signalé ; autre société refusée", async () => {
    await db.delete(schema.reservationExceptions);
    // 1er février 2027 : un lundi.
    await db
      .update(schema.reservationServices)
      .set({ weekdays: [2, 3, 4, 5, 6, 7] })
      .where(eq(schema.reservationServices.establishmentId, est));
    expect((await list())[0]).toMatchObject({ from: "2027-02-02" });
    await expect(closedElsewhere(B.ctx, est, TODAY)).rejects.toThrow();
  });

  it("tables prises avant les congés : dites jusqu'à leur annulation, sauf jour rouvert ou passé (C08-253)", async () => {
    const R = schema.reservations;
    const book = (day: string, status: "confirmee" | "annulee" = "confirmee") =>
      db.insert(R).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        day,
        time: "12:30",
        startsAt: new Date(`${day}T11:30:00Z`),
        endsAt: new Date(`${day}T13:00:00Z`),
        covers: 2,
        name: "Client fictif",
        status,
        createdBy: A.ctx.userId,
      });
    const read = () => bookingsWhileClosed(A.ctx, est, TODAY);
    expect(await read()).toEqual({ count: 0, firstDay: null });
    // Passé, ouvert, rouvert (« On est ouvert »), annulé : personne ne trouvera porte close.
    await Promise.all([book("2027-01-05"), book("2027-01-20"), book("2027-02-04"), book("2027-02-05", "annulee")]);
    expect(await read()).toEqual({ count: 0, firstDay: null });
    await book("2027-02-06");
    await book("2027-02-02");
    expect(await read()).toEqual({ count: 2, firstDay: "2027-02-02" });
    await expect(bookingsWhileClosed(B.ctx, est, TODAY)).rejects.toThrow();
    // La liste dit quels jours affichés sont fermés (C04-315).
    const shown = ["2027-01-05", "2027-01-20", "2027-02-02", "2027-02-04", "2027-02-06"];
    expect([...(await closedAmong(A.ctx, est, TODAY, shown))]).toEqual(["2027-02-02", "2027-02-06"]);
    await expect(closedAmong(B.ctx, est, TODAY, shown)).rejects.toThrow();
    await db.delete(R);
  });
});

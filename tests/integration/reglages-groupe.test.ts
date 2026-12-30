import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { db, pool } from "@/lib/db/pool";
import { listMembers } from "@/lib/services/account/members";
import type { AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { comparerReglages } from "@/lib/services/account/comparer-reglages";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { adminCalendar } from "@/lib/services/finance/admin-calendar";
import { cashPosition, saveCashSettings } from "@/lib/services/finance/cash-position";
import { calendarNotes } from "@/lib/services/finance/goal-pace";
import { saveClosedWeekdays, saveHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { closedDeliveryDays } from "@/lib/services/purchasing/orders-lecture";
import { alertingPriceRises } from "@/lib/services/purchasing/price-rise-alerts";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveShiftTemplate } from "@/lib/services/team/planning-rapide";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

// Audit 360° du 23/12/2026, chantier 07 (Réglages), tour 175 : les réglages vus du groupe.
aLaDate("2026-12-28T11:00:00Z");
const TODAY = "2026-11-28";
const PACKS = ["haccp", "rh", "achats", "finance"] as const;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, ailleurs: string, societe: string;

const seuil = (establishmentId: string | null, riseThresholdPct: string) =>
  savePurchaseControl(A.ctx, { establishmentId, riseThresholdPct });
const enHausse = async (ctx: AccessContext) =>
  (await alertingPriceRises(ctx, TODAY)).rising.map((r) => r.item.name).sort();
const limite = (id: string): AccessContext => ({ ...A.ctx, establishmentIds: [id] });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  societe = (await createCompany(A.ctx, { legalName: "Groupe SAS" })).id;
  paris = (await createEstablishment(A.ctx, { companyId: societe, name: "Paris" })).id;
  const co = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  ailleurs = (await createEstablishment(B.ctx, { companyId: co.id, name: "Ailleurs" })).id;
  const s = (await createSupplier(A.ctx, { name: "Marée" })).id;
  const facture = (n: string, jour: string, prix: string) =>
    createInvoice(A.ctx, {
      establishmentId: paris,
      supplierId: s,
      invoiceNumber: n,
      invoiceDate: jour,
      lines: [
        {
          label: "Saumon",
          category: "food",
          quantity: "10",
          unit: "kg",
          unitPriceHt: prix,
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
  await facture("S1", "2026-11-01", "20.00");
  await facture("S2", "2026-11-20", "22.00"); // +10 %
});
afterAll(async () => {
  await pool.end();
});

describe("C07-289 : le seuil de hausse d'un restaurant sert aussi à la page des prix et à l'alerte de la semaine", () => {
  it("un seul restaurant : son seuil s'applique", async () => {
    expect(await enHausse(A.ctx)).toEqual(["Saumon"]);
    await seuil(paris, "15");
    expect(await enHausse(A.ctx)).toEqual([]);
    expect(await organizationPriceRises(A.ctx, TODAY)).toMatchObject({
      control: { riseThresholdPct: "15" },
      differents: false,
    });
  });

  it("deux restaurants aux seuils différents : celui du groupe pour tous, le sien pour qui n'en gère qu'un", async () => {
    lyon = (await createEstablishment(A.ctx, { companyId: societe, name: "Lyon" })).id;
    await seuil(null, "8");
    expect(await organizationPriceRises(A.ctx, TODAY)).toMatchObject({
      control: { riseThresholdPct: "8" },
      differents: true,
    });
    expect(await enHausse(A.ctx)).toEqual(["Saumon"]);
    expect(await enHausse(limite(paris))).toEqual([]);
    // Même seuil écrit autrement (« 15 » et « 15,00 ») : pas une différence.
    await seuil(lyon, "15,00");
    expect((await organizationPriceRises(A.ctx, TODAY)).differents).toBe(false);
    expect(await enHausse(A.ctx)).toEqual([]);
  });
});

describe("C07-292 à C07-294 : un même réglage lu pareil par tous les modules", () => {
  it("jour de repos : la livraison qui y tombe est signalée, l'objectif du mois ne lui donne rien", async () => {
    // 2026-12-28 est un lundi.
    expect(await closedDeliveryDays(A.ctx, paris, "2026-12-28")).toEqual([]);
    await saveClosedWeekdays(A.ctx, paris, [0]);
    expect(await closedDeliveryDays(A.ctx, paris, "2026-12-28")).toContain("2027-01-04");
    const est = await requireEstablishment(A.ctx, paris);
    const notes = await calendarNotes(A.ctx, est, "2027-01-01", "2027-01-31", db);
    expect(notes.get("2027-01-04")).toMatchObject({ closed: true, labels: [] });
    expect(notes.get("2027-01-05")!.closed).toBe(false);
    await saveClosedWeekdays(A.ctx, paris, null);
  });

  it("jour de repos comparé même sans HACCP, avec la page qui s'ouvre alors", async () => {
    const [l] = await comparerReglages(A.ctx, { a: paris, b: lyon }, ["rh"]);
    expect(l).toMatchObject({ code: "fermeture", a: { href: `/administration/jours?e=${paris}` } });
  });

  it("TVA : une déclaration par société, reprise par l'autre restaurant, écart signalé, une seule échéance", async () => {
    const tresorerie = (id: string) => cashPosition(A.ctx, id, "2026-12-28", 60);
    const regle = (id: string, vatDueDay: string) =>
      saveCashSettings(A.ctx, id, { vatRegime: "monthly", vatDueDay } as never);
    await regle(paris, "19");
    expect(await tresorerie(lyon)).toMatchObject({
      settings: { vatRegime: "monthly", vatDueDay: 19 },
      vatShared: true,
      vatDiffers: false,
    });
    const tva = async () =>
      (await adminCalendar(A.ctx, "2026-12-28", 1)).deadlines.filter((d) => d.kind === "tva").map((d) => d.date);
    expect(await tva()).toEqual(["2027-01-19"]);
    await regle(lyon, "21");
    expect(await tresorerie(lyon)).toMatchObject({ settings: { vatDueDay: 21 }, vatShared: false, vatDiffers: true });
    expect(await tva()).toEqual(["2027-01-19", "2027-01-21"]);
  });
});

describe("C07-295 : un accès qui ne couvre pas le restaurant de la fiche salarié est signalé", () => {
  it("dit où est la fiche, se tait dès que l'accès la couvre, ne nomme pas un restaurant qu'on ne gère pas", async () => {
    const userId = await createUser({
      email: "camille-c07295@test.local",
      displayName: "Camille",
      password: "MotDePasseTest-123",
    });
    const organizationId = A.ctx.organizationId;
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId, role: "manager", allEstablishments: false })
      .returning({ id: schema.memberships.id });
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: paris });
    const vu = async (ctx = A.ctx) => (await listMembers(ctx)).find((x) => x.id === m!.id)!.ficheAilleurs;
    expect(await vu()).toBeNull();
    await db.insert(schema.employees).values({
      organizationId,
      establishmentId: lyon,
      userId,
      team: "salle",
      registryNumber: 1,
      birthName: "Test",
      firstName: "Camille",
      lastName: "Test",
    } as never);
    expect(await vu()).toBe("Lyon");
    expect(await vu(limite(paris))).toBe("un autre restaurant");
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: lyon });
    expect(await vu()).toBeNull();
  });
});

describe("C07-290 : comparer les réglages de deux restaurants", () => {
  const compare = async (ctx = A.ctx, packs: readonly (typeof PACKS)[number][] = PACKS) =>
    new Map((await comparerReglages(ctx, { a: paris, b: lyon }, packs)).map((l) => [l.code, l]));

  it("rien de réglé en propre : tout est identique, sans valeur inventée", async () => {
    const l = await compare();
    expect([...l.values()].filter((x) => !x.pareil).map((x) => x.code)).toEqual([]);
    expect(l.get("heures")!.a.texte).toBe("Non réglé");
    expect(l.get("seuils")!.a.texte).toContain("hausse 15 % sur 90 jours");
    expect(l.get("borne")!.b.texte).toBe("Au hasard");
  });

  it("chaque différence est dite, avec la page du bon restaurant", async () => {
    await seuil(lyon, "20");
    await saveHaccpDaySettings(A.ctx, { establishmentId: paris, readingTimes: ["10:30"], alertAfterMinutes: 45 });
    const shift = (establishmentId: string, name: string, endTime: string) =>
      saveShiftTemplate(A.ctx, null, { establishmentId, name, startTime: "10:00", endTime, breakMinutes: 0 });
    await shift(paris, "Matin", "15:00");
    await shift(lyon, "matin", "16:00");
    await shift(paris, "Extra", "18:00");
    const l = await compare();
    expect([...l.values()].filter((x) => !x.pareil).map((x) => x.code)).toEqual(["heures", "seuils", "horaires"]);
    expect(l.get("heures")).toMatchObject({
      a: { texte: "10:30 · rappel après 45 min", href: `/haccp/heures?e=${paris}` },
      b: { texte: "Non réglé", href: `/haccp/heures?e=${lyon}` },
    });
    expect(l.get("horaires")).toMatchObject({
      a: { texte: "2 horaires" },
      b: { texte: "1 horaire" },
      ecarts: ["Seulement à Paris : Extra", "Matin : 10:00-15:00 / 10:00-16:00"],
    });
  });

  it("chacun voit ce que ses droits et ses modules ouvrent, jamais un restaurant hors de son accès", async () => {
    expect([...(await compare(A.ctx, ["achats"])).keys()]).toEqual(["fermeture", "seuils"]);
    await expect(comparerReglages(limite(paris), { a: paris, b: lyon }, PACKS)).rejects.toThrow();
    await expect(comparerReglages(A.ctx, { a: paris, b: ailleurs }, PACKS)).rejects.toThrow();
    await expect(comparerReglages(A.ctx, { a: paris, b: paris }, PACKS)).rejects.toThrow("deux restaurants différents");
  });
});

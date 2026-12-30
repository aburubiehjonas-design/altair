import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { comparerReglages } from "@/lib/services/account/comparer-reglages";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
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
    expect([...(await compare(A.ctx, ["achats"])).keys()]).toEqual(["seuils"]);
    await expect(comparerReglages(limite(paris), { a: paris, b: lyon }, PACKS)).rejects.toThrow();
    await expect(comparerReglages(A.ctx, { a: paris, b: ailleurs }, PACKS)).rejects.toThrow();
    await expect(comparerReglages(A.ctx, { a: paris, b: paris }, PACKS)).rejects.toThrow("deux restaurants différents");
  });
});

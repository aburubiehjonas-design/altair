import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { auditEntryDetail } from "@/lib/services/compliance/audit-journal";
import { remettreAncienneValeur, retourPossible } from "@/lib/services/compliance/journal-retour";
import { saveCashSettings } from "@/lib/services/finance/cash-position";
import { saveCorporateTaxSettings } from "@/lib/services/finance/profit";
import { saveCalendarSettings } from "@/lib/services/finance/admin-calendar";
import { savePmsSettings } from "@/lib/services/haccp/haccp-pms";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { saveRotationSettings, saveStockPreferences } from "@/lib/services/purchasing/theoretical-stock";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import {
  createCompany,
  createEstablishment,
  updateCompany,
  updateEstablishment,
} from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// C07-276 et C07-277 (audit 360°, 29/12/2026) : lire l'ancienne valeur d'un réglage au journal, et la remettre.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string, co: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retour A");
  B = await makeTenant("Retour B");
  co = (await createCompany(A.ctx, { legalName: "Société fictive" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Restaurant un" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co, name: "Restaurant deux" })).id;
});
afterAll(async () => {
  await pool.end();
});

const L = schema.auditLog;
const derniere = async (action: string) => {
  const [r] = await db
    .select()
    .from(L)
    .where(and(eq(L.organizationId, A.org.id), eq(L.action, action)))
    .orderBy(desc(L.chainSeq))
    .limit(1);
  return r!;
};
const fiche = async () => (await db.select().from(schema.establishments).where(eq(schema.establishments.id, est)))[0]!;

it("fiche du restaurant : l'ancien nom revient, l'e-mail changé depuis reste, et le retour est au journal", async () => {
  await updateEstablishment(A.ctx, est, { name: "Nom faux", contactPhone: "01 02 03 04 05" });
  const r = await derniere("establishment.update");
  const d = (await auditEntryDetail(A.ctx, r.id))!;
  expect(d.changes).toContainEqual({ cle: "name", label: "nom", avant: "Restaurant un", apres: "Nom faux" });
  expect(retourPossible(A.ctx, d)).toBe(true);
  await updateEstablishment(A.ctx, est, { name: "Nom faux", contactPhone: "0102030405", contactEmail: "a@b.fr" });
  const suite = (await auditEntryDetail(A.ctx, (await derniere("establishment.update")).id))!;
  expect(suite.changes.map((c) => c.cle)).toEqual(["contactEmail"]);
  expect(await remettreAncienneValeur(A.ctx, r.id)).toContain("nom");
  expect(await fiche()).toMatchObject({ name: "Restaurant un", contactPhone: null, contactEmail: "a@b.fr" });
  const apres = await derniere("establishment.update");
  expect(apres.id).not.toBe(r.id);
  expect(apres).toMatchObject({ userId: A.userId, before: { name: "Nom faux" }, after: { name: "Restaurant un" } });
  await expect(remettreAncienneValeur(A.ctx, r.id)).rejects.toThrow(/déjà en place/);
});

it("un collègue a choisi autre chose depuis : rien n'est effacé", async () => {
  await updateEstablishment(A.ctx, est, { name: "Deuxième nom" });
  const r = await derniere("establishment.update");
  await updateEstablishment(A.ctx, est, { name: "Troisième nom" });
  await expect(remettreAncienneValeur(A.ctx, r.id)).rejects.toThrow(/Encore changé depuis \(nom/);
  expect((await fiche()).name).toBe("Troisième nom");
});

it("adresse masquée au journal : dite à ressaisir, jamais écrite « [masqué] »", async () => {
  const base = { name: "Troisième nom", addressLine: "1 rue Fictive", postalCode: "75001", city: "Paris" };
  await updateEstablishment(A.ctx, est, base);
  await updateEstablishment(A.ctx, est, { ...base, addressLine: "2 rue Fictive", city: "Lyon" });
  expect(await remettreAncienneValeur(A.ctx, (await derniere("establishment.update")).id)).toMatch(/À ressaisir/);
  expect(await fiche()).toMatchObject({ addressLine: "2 rue Fictive", city: "Paris" });
  await updateEstablishment(A.ctx, est, { ...base, addressLine: "3 rue Fictive" });
  const seule = await derniere("establishment.update");
  expect(retourPossible(A.ctx, seule)).toBe(false);
  await expect(remettreAncienneValeur(A.ctx, seule.id)).rejects.toThrow(/Rien à remettre/);
});

it("chaque réglage de la liste revient à sa valeur d'avant", async () => {
  const tax = { companyId: co, reducedRateEligible: false, reducedThreshold: "42500", normalRatePct: "25" };
  const pms = { establishmentId: est, takeaway: "oui" as const };
  const cas: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    [
      "purchase_settings.update",
      () => savePurchaseControl(A.ctx, { establishmentId: est, riseThresholdPct: "5", requireCustomerRef: "oui" }),
      () => savePurchaseControl(A.ctx, { establishmentId: est, riseThresholdPct: "9", requireCustomerRef: "" }),
    ],
    [
      "purchase_settings.update",
      () => savePurchaseControl(A.ctx, { riseWindowDays: "30" }),
      () => savePurchaseControl(A.ctx, { riseWindowDays: "60" }),
    ],
    [
      "stock.rotation_settings_saved",
      () => saveRotationSettings(A.ctx, est, { overstockDays: "20", lookbackDays: "30" }),
      () => saveRotationSettings(A.ctx, est, { overstockDays: "", lookbackDays: "30" }),
    ],
    [
      "stock.preferences_saved",
      () => saveStockPreferences(A.ctx, est, { levelBasis: "compte", expiryAlertDays: "3" }),
      () => saveStockPreferences(A.ctx, est, { levelBasis: "theorique" }),
    ],
    [
      "organization.stock_valuation",
      () => setValuationMethod(A.ctx, "dernier_prix"),
      () => setValuationMethod(A.ctx, "cump"),
    ],
    [
      "treasury_settings.save",
      () => saveCashSettings(A.ctx, est, { vatRegime: "monthly", vatDueDay: "19", alertThreshold: "500" }),
      () => saveCashSettings(A.ctx, est, { vatRegime: "", vatDueDay: "", alertThreshold: "500" }),
    ],
    [
      "company.tax_settings.save",
      () => saveCorporateTaxSettings(A.ctx, { ...tax, reducedRatePct: "15" }),
      () => saveCorporateTaxSettings(A.ctx, { ...tax, reducedRatePct: "10" }),
    ],
    [
      "calendar.settings",
      () => saveCalendarSettings(A.ctx, { companyId: co, fiscalYearEndMonth: 12, corporateTax: "oui", dsnDay: "5" }),
      () => saveCalendarSettings(A.ctx, { companyId: co, fiscalYearEndMonth: "", corporateTax: "non", dsnDay: "15" }),
    ],
    [
      "haccp.pms_settings",
      () => savePmsSettings(A.ctx, { ...pms, delivery: "non", wasteNote: "Bac vert" }),
      () => savePmsSettings(A.ctx, { ...pms, delivery: "oui", wasteNote: "" }),
    ],
    [
      "company.update",
      () => updateCompany(A.ctx, co, { legalName: "Société fictive", representativeName: "Zoé Martin" }),
      () => updateCompany(A.ctx, co, { legalName: "Autre société", representativeName: "" }),
    ],
  ];
  const sansDate = (v: unknown) => {
    const { updatedAt: _a, updatedBy: _b, ...reste } = v as Record<string, unknown>;
    return reste;
  };
  for (const [action, avant, apres] of cas) {
    await avant();
    await apres();
    const r = await derniere(action);
    expect((await auditEntryDetail(A.ctx, r.id))!.changes.length, action).toBeGreaterThan(0);
    await remettreAncienneValeur(A.ctx, r.id);
    const retour = await derniere(action);
    expect(retour.id, action).not.toBe(r.id);
    expect(sansDate(retour.after), action).toMatchObject(sansDate(r.before));
  }
});

it("droits : lire le journal ne suffit pas, ni un autre restaurant, ni un autre compte", async () => {
  await updateEstablishment(A.ctx, est, { name: "Nom d'essai" });
  const r = await derniere("establishment.update");
  const lecteur: AccessContext = {
    ...A.ctx,
    role: "accountant",
    permissions: new Set(["audit.view"]),
  } as AccessContext;
  expect(retourPossible(lecteur, r)).toBe(false);
  await expect(remettreAncienneValeur(lecteur, r.id)).rejects.toThrow();
  const voisin = { ...A.ctx, establishmentIds: [autre] } as AccessContext;
  await expect(remettreAncienneValeur(voisin, r.id)).rejects.toThrow(/introuvable/i);
  await expect(remettreAncienneValeur(B.ctx, r.id)).rejects.toThrow(/introuvable/i);
  expect((await fiche()).name).toBe("Nom d'essai");
  // Un accès de membre ne se remet pas d'ici.
  expect(retourPossible(A.ctx, { ...r, action: "member.update" })).toBe(false);
});

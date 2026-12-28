/**
 * Formulaires partagés restés sans avertissement (audit 360°, chantier 12, tour 17, C12-057) : Marie enregistre pendant que
 * Léa remplit la même fiche. Léa est prévenue, rien n'est effacé, et son deuxième envoi passe. Données fictives uniquement.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, count, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser } from "@/lib/services/core/auth";
import { OPENED_SINCE } from "@/lib/services/core/edit-conflict";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listCoolingMethods, saveCoolingMethod } from "@/lib/services/haccp/haccp-cooling";
import { saveContract } from "@/lib/services/haccp/pest-control";
import { saveLabContract } from "@/lib/services/haccp/lab-sampling";
import { saveShiftTemplate } from "@/lib/services/team/planning-rapide";
import { createEmployee } from "@/lib/services/team/team";
import { startReviewNow } from "@/lib/services/team/team-development";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { saveFeeRule } from "@/lib/services/purchasing/fee-rules";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { addSafetyDevice } from "@/lib/services/administratif/administratif-registre-equipements";
import { createReservation } from "@/lib/services/reservations/reservations";
import { saveService } from "@/lib/services/reservations/reservations-services";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let ctx: AccessContext;
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (o) => ({ ...(await o<object>()), after: () => undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/web/cartes-after", () => ({
  refreshCardsAfterResponse: () => undefined,
  refreshProgramAfterResponse: () => undefined,
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx, org: { id: ctx.organizationId, visibleModules: null, packs: [] } }),
  refusPrenom: async () => null,
}));

const haccp = await import("@/app/(app)/haccp/actions");
const { saveCoolingMethodAction } = await import("@/app/(app)/haccp/refroidissement/actions");
const { saveContractAction } = await import("@/app/(app)/haccp/nuisibles/actions");
const { saveLabContractAction } = await import("@/app/(app)/haccp/laboratoire/actions");
const { saveTemplateAction } = await import("@/app/(app)/planning/actions");
const { updateDeviceAction } = await import("@/app/(app)/administratif/securite/actions");
const { saveRhPostingAction } = await import("@/app/(app)/administratif/affichage/actions");
const { updateFileAction } = await import("@/app/(app)/mes-fichiers/actions");
const { saveBudgetAction } = await import("@/app/(app)/finance/budget/actions");
const { saveFeeRuleAction } = await import("@/app/(app)/finance/commissions/actions");
const { saveOfferAction } = await import("@/app/(app)/achats/actions");
const { saveLoyaltyProgramAction } = await import("@/app/(app)/clients/actions");
const { rectifyContractAction } = await import("@/app/(app)/equipe/fiche-actions");
const { interviewSheetAction } = await import("@/app/(app)/rh/entretiens/actions");
const { editBookingAction, saveServiceAction } = await import("@/app/(app)/reservations-google/actions");

let lea: AccessContext, marie: AccessContext, est: string;
beforeAll(async () => {
  await resetTestDatabase();
  const t = await makeTenant("Deux personnes");
  lea = ctx = t.ctx;
  const co = await createCompany(lea, { legalName: "Deux Personnes SAS" });
  est = (await createEstablishment(lea, { companyId: co.id, name: "Bistrot Fictif" })).id;
  const id = await createUser({
    email: "marie.deux@test.local",
    displayName: "Marie Fictive",
    password: "Essai-Local-2026",
  });
  marie = { ...lea, userId: id };
});
afterAll(async () => {
  await pool.end();
});

type Champs = Record<string, string>;
// Chaque action a son propre type d'état ; seuls `status` et `message` comptent ici.
type Action = (p: never, f: FormData) => Promise<Pick<FormState, "status" | "message">>;
const envoyer = async (qui: AccessContext, action: Action, champs: Champs, ouvertDepuis: number) => {
  ctx = qui;
  const f = new FormData();
  for (const [k, v] of Object.entries({ establishmentId: est, ...champs })) f.append(k, v);
  f.set(OPENED_SINCE, String(ouvertDepuis));
  try {
    return await action({ status: "idle", message: null } as never, f);
  } catch (e) {
    // Certaines actions renvoient à la liste une fois la fiche enregistrée.
    if (String((e as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT"))
      return { status: "success" as const, message: null };
    throw e;
  }
};
const embaucher = async (firstName: string) => {
  const e = await createEmployee(lea, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Exemple",
    contract: { position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", kind: "cdi", startDate: "2026-01-02" },
  } as never);
  const C = schema.employeeContracts;
  const [c] = await db.select({ id: C.id }).from(C).where(eq(C.employeeId, e.id));
  return { id: e.id, contractId: c!.id };
};
const jour = addDays(todayParis(), 3);

const CAS: [string, Action, () => Promise<Champs>, Champs, Champs][] = [
  [
    "affiche obligatoire",
    saveRhPostingAction,
    async () => ({ code: "secours" }),
    { v_sst: "Marie" },
    { v_sst: "Léa", location: "Vestiaire" },
  ],
  [
    "liste de contrôle",
    haccp.saveChecklistTemplateAction,
    async () => ({
      id: (await saveChecklistTemplate(lea, null, { establishmentId: est, name: "Fermeture", items: ["Gaz"] })).id,
      name: "Fermeture",
    }),
    { items: "Gaz\nLumières" },
    { items: "Gaz\nPorte" },
  ],
  [
    "zone de nettoyage",
    haccp.editCleaningAction,
    async () => ({ kind: "zone", id: (await saveZone(lea, null, { establishmentId: est, name: "Zone A" })).id }),
    { name: "Zone de Marie" },
    { name: "Zone de Léa" },
  ],
  [
    "poste de nettoyage",
    haccp.editCleaningAction,
    async () => {
      const z = await saveZone(lea, null, { establishmentId: est, name: "Zone B" });
      const t = await saveCleaningTask(lea, null, { zoneId: z.id, name: "Four", frequency: "jour" });
      return { kind: "task", id: t.id, zoneId: z.id, name: "Four", frequency: "jour" };
    },
    { method: "Dégraissant" },
    { method: "Eau chaude" },
  ],
  [
    "équipement",
    haccp.saveEquipmentAction,
    async () => ({
      id: (
        await saveEquipment(lea, null, {
          establishmentId: est,
          name: "Frigo 1",
          kind: "refrigerateur",
          tempTracked: false,
          readingsPerDay: "2",
        } as never)
      ).id,
      name: "Frigo 1",
      kind: "refrigerateur",
    }),
    { location: "Cuisine" },
    { location: "Réserve" },
  ],
  [
    "heures des relevés",
    haccp.saveHaccpDaySettingsAction,
    async () => ({ alertAfterMinutes: "30" }),
    { readingTime: "09:00" },
    { readingTime: "10:00" },
  ],
  [
    "jours d'ouverture HACCP",
    haccp.saveClosedWeekdaysAction,
    async () => ({ mode: "fixe" }),
    { closed: "0" },
    { closed: "1" },
  ],
  [
    "méthode de refroidissement",
    saveCoolingMethodAction,
    async () => {
      const base = { name: "Cellule", method: "cellule", targetTemp: "10", maxMinutes: "120" };
      await saveCoolingMethod(lea, { establishmentId: est, ...base } as never);
      return { ...base, id: (await listCoolingMethods(lea, est))[0]!.method.id };
    },
    { steps: "Étapes de Marie" },
    { steps: "Étapes de Léa" },
  ],
  [
    "contrat nuisibles",
    saveContractAction,
    async () => ({
      id: (await saveContract(lea, null, { establishmentId: est, providerName: "Anti Fictif" } as never)).id,
      providerName: "Anti Fictif",
    }),
    { notes: "Note de Marie" },
    { notes: "Note de Léa" },
  ],
  [
    "contrat laboratoire",
    saveLabContractAction,
    async () => ({
      id: (await saveLabContract(lea, null, { establishmentId: est, providerName: "Labo Fictif" } as never)).id,
      providerName: "Labo Fictif",
    }),
    { notes: "Note de Marie" },
    { notes: "Note de Léa" },
  ],
  [
    "shift prédéfini",
    saveTemplateAction as Action,
    async () => ({
      id: (
        await saveShiftTemplate(lea, null, {
          establishmentId: est,
          name: "Midi",
          startTime: "10:00",
          endTime: "15:00",
          breakMinutes: 0,
        } as never)
      ).id,
      name: "Midi",
      startTime: "10:00",
      breakMinutes: "0",
    }),
    { endTime: "16:00" },
    { endTime: "15:30" },
  ],
  [
    "moyen de secours",
    updateDeviceAction,
    async () => ({
      id: (await addSafetyDevice(lea, { establishmentId: est, kind: "extincteur", location: "Bar" })).id,
      kind: "extincteur",
      location: "Bar",
    }),
    { detail: "Eau 6 L" },
    { detail: "CO2 2 kg" },
  ],
  [
    "fichier marketing",
    updateFileAction,
    async () => {
      const [f] = await db
        .insert(schema.marketingFiles)
        .values({
          organizationId: lea.organizationId,
          establishmentId: est,
          kind: "affiche",
          title: "Menu",
          fileName: "menu.pdf",
          mime: "application/pdf",
          size: 1,
          sha256: "0".repeat(64),
          data: Buffer.from("x"),
        } as never)
        .returning({ id: schema.marketingFiles.id });
      return { id: f!.id, kind: "affiche" };
    },
    { title: "Menu de Marie" },
    { title: "Menu de Léa" },
  ],
  [
    "réservation",
    editBookingAction,
    async () => {
      const base = { day: jour, time: "20:00", covers: "2", name: "Client Exemple", phone: "0600000003" };
      const { reservation } = await createReservation(lea, {
        ...base,
        establishmentId: est,
        source: "telephone",
        force: true,
      } as never);
      return { ...base, id: reservation.id, force: "1" };
    },
    { request: "Chaise haute" },
    { covers: "4" },
  ],
  [
    "contrat nuisibles créé à deux",
    saveContractAction,
    async () => ({}),
    { providerName: "Un" },
    { providerName: "Deux" },
  ],
  [
    "contrat laboratoire créé à deux",
    saveLabContractAction,
    async () => ({}),
    { providerName: "Un" },
    { providerName: "Deux" },
  ],
  ["objectif du mois", saveBudgetAction, async () => ({ month: "2026-11" }), { revenueHt: "80000" }, { covers: "900" }],
  [
    "règle de commission",
    saveFeeRuleAction,
    async () => {
      const base = {
        kind: "plateforme",
        label: "Plateforme fictive",
        basis: "ttc",
        matchPayment: "fictif",
        validFrom: "2026-01-01",
      };
      const r = await saveFeeRule(lea, null, { ...base, establishmentId: est, ratePct: "30" } as never);
      return { ...base, id: r };
    },
    { ratePct: "25" },
    { ratePct: "28" },
  ],
  [
    "service de réservation",
    saveServiceAction,
    async () => {
      const base = { name: "Brunch", weekday: "7", firstTime: "11:00", lastTime: "13:00", durationMinutes: "90" };
      const r = await saveService(lea, null, {
        ...base,
        establishmentId: est,
        weekdays: [7],
        slotMinutes: 30,
        serviceCapacity: 20,
      } as never);
      return { ...base, id: r.id, slotMinutes: "30" };
    },
    { serviceCapacity: "30" },
    { serviceCapacity: "40" },
  ],
  [
    "programme de fidélité",
    saveLoyaltyProgramAction,
    async () => {
      const base = { rewardLabel: "Café offert", startsOn: "2026-12-01" };
      await saveProgram(lea, { ...base, establishmentId: est, active: true, visitsPerReward: 5 } as never);
      return { ...base, active: "1" };
    },
    { visitsPerReward: "6" },
    { visitsPerReward: "7" },
  ],
  [
    "prix d'un fournisseur",
    saveOfferAction,
    async () => {
      const item = await createProduct(lea, { name: "Beurre fictif", unit: "kg", category: "food" } as never);
      const sup = await createSupplier(lea, { name: "Crémier fictif" } as never);
      const base = { itemId: item.id, supplierId: sup.id, contentQuantity: "1", contentUnit: "kg" };
      await saveOffer(lea, { ...base, priceHt: "8" } as never);
      const O = schema.supplierOffers;
      const [o] = await db.select({ id: O.id }).from(O).where(eq(O.itemId, item.id));
      return { ...base, id: o!.id };
    },
    { priceHt: "9" },
    { priceHt: "10" },
  ],
  [
    "contrat de travail rectifié",
    rectifyContractAction,
    async () => {
      const e = await embaucher("Paul");
      return { employeeId: e.id, contractId: e.contractId, category: "employe", reason: "Erreur de saisie" };
    },
    { position: "Chef de rang" },
    { position: "Serveur de nuit" },
  ],
  [
    "fiche d'entretien",
    interviewSheetAction,
    async () => ({ id: await startReviewNow(lea, (await embaucher("Zoé")).id) }),
    { career: "Texte de Marie" },
    { career: "Texte de Léa" },
  ],
];

describe("un collègue enregistre pendant que je remplis le même formulaire", () => {
  const ecritures = async () => {
    const A = schema.auditLog;
    const [r] = await db
      .select({ n: count() })
      .from(A)
      .where(and(eq(A.organizationId, lea.organizationId), inArray(A.userId, [lea.userId, marie.userId])));
    return r!.n;
  };
  it.each(CAS)("%s", async (_nom, action, preparer, deMarie, deLea) => {
    const base = await preparer();
    const m = await envoyer(marie, action, { ...base, ...deMarie }, 0);
    expect(m, String(m.message)).toMatchObject({ status: "success" });
    const avant = await ecritures();
    const refus = await envoyer(lea, action, { ...base, ...deLea }, 60_000);
    expect(refus.status).toBe("error");
    expect(refus.message).toMatch(/^Marie Fictive a modifié .* Rien n'est enregistré\./);
    expect(await ecritures()).toBe(avant);
    // Prévenue, elle garde sa version : le deuxième envoi compte depuis le premier.
    expect(await envoyer(lea, action, { ...base, ...deLea }, 0)).toMatchObject({ status: "success" });
  });

  it("objectif d'un autre mois changé par un collègue : pas d'avertissement pour rien", async () => {
    await envoyer(marie, saveBudgetAction, { month: "2026-09", revenueHt: "70000", untilDecember: "0" }, 0);
    expect(await envoyer(lea, saveBudgetAction, { month: "2026-10", revenueHt: "75000" }, 5_000)).toMatchObject({
      status: "success",
    });
    // Marie remplit de juillet à décembre : octobre est concerné.
    await envoyer(marie, saveBudgetAction, { month: "2026-07", revenueHt: "70000", untilDecember: "1" }, 0);
    const refus = await envoyer(lea, saveBudgetAction, { month: "2026-10", revenueHt: "76000" }, 5_000);
    expect(refus.message).toMatch(/^Marie Fictive a modifié cet objectif/);
  });
});

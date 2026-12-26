import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { D, addDays, weekdayOf } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { objectiveMonth } from "@/lib/services/administratif/administratif-objectifs";
import { budgetVsActual, budgetYearGoal, saveBudget } from "@/lib/services/finance/budget";
import { goalPace } from "@/lib/services/finance/goal-pace";
import { importSalesFile } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let closedMonday: string, everyDay: string;
/** Ventes TTC d'un jour : 110 € en semaine, 330 € le vendredi et le samedi. */
const sales = (d: string) => ([5, 6].includes(weekdayOf(d)) ? "330,00" : "110,00");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour89");
  const co = await createCompany(A.ctx, { legalName: "Tour 89 SAS" });
  closedMonday = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  everyDay = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café" })).id;
  for (const id of [closedMonday, everyDay]) {
    const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
    // Juin 2026 commence un lundi. Ventes reçues jusqu'au 9 juin.
    for (let d = "2026-03-01"; d <= "2026-06-09"; d = addDays(d, 1))
      if (id === everyDay || weekdayOf(d) !== 1)
        lines.push(`${d};T${d};Cuisine;${id === everyDay ? "110,00" : sales(d)};10;4`);
    await importSalesFile(A.ctx, {
      establishmentId: id,
      fileName: "ventes.csv",
      content: lines.join("\n"),
      today: "2026-06-10",
    });
    // Exactement le rythme habituel : 25 jours ouverts, dont 8 vendredis et samedis, soit 4 100 € HT ; 30 × 100 € au café.
    await saveBudget(A.ctx, {
      establishmentId: id,
      month: "2026-06",
      revenueHt: id === everyDay ? "3000" : "4100",
      covers: id === everyDay ? "120" : "100",
      chargesHt: "3000",
    });
  }
});
afterAll(async () => {
  await pool.end();
});

const revenue = async (ids: string[], today: string) =>
  (await budgetVsActual(A.ctx, ids, "2026-06", today)).lines.find((l) => l.key === "revenueHt")!;

describe("objectif à ce jour : une seule règle (C19-267)", () => {
  it("fermé le lundi : ni retard le mardi matin, ni avance après un week-end", async () => {
    // Le mardi 2 : seul le lundi de fermeture est passé, rien n'était attendu.
    expect(await revenue([closedMonday], "2026-06-02")).toMatchObject({ targetToDate: "0.00", attainment: null });
    // Le lundi 8 : mardi, mercredi, jeudi, dimanche à 100 €, vendredi et samedi à 300 €.
    expect(await revenue([closedMonday], "2026-06-08")).toMatchObject({
      targetToDate: "1000.00",
      attainment: "100.0",
      favourable: true,
    });
    const b = await budgetVsActual(A.ctx, [closedMonday], "2026-06", "2026-06-10");
    expect(b.openDaysLeft).toBe(18);
    // Les charges restent au prorata des jours : loyer et abonnements courent aussi les jours fermés.
    expect(b.lines.find((l) => l.key === "chargesHt")!.targetToDate).toBe("900.00");
  });

  it("Budget et Administratif › Objectif annoncent la même avance", async () => {
    for (const today of ["2026-06-03", "2026-06-05", "2026-06-07", "2026-06-10"]) {
      const pct = (await objectiveMonth(A.ctx, closedMonday, "2026-06", today)).done.pct;
      expect((await revenue([closedMonday], today)).attainment, today).toBe(pct);
    }
  });

  it("plusieurs restaurants : chacun selon ses propres jours ; l'année suit la même règle", async () => {
    const both = await revenue([closedMonday, everyDay], "2026-06-08");
    expect(both).toMatchObject({ targetToDate: "1700.00", attainment: "100.0" });
    for (const id of [closedMonday, everyDay])
      for (const m of ["01", "02", "03", "04", "05"])
        await saveBudget(A.ctx, { establishmentId: id, month: `2026-${m}`, revenueHt: "1000" });
    const year = await budgetYearGoal(A.ctx, [closedMonday, everyDay], 2026, "2026-06-08");
    expect(year.targetToDate).toBe("11700.00");
  });

  it("une fermeture notée ne compte pas ; sans assez de ventes, les jours comptent tous pareil", async () => {
    const share = async (id: string, through: string) =>
      (await goalPace(A.ctx, [id], "2026-06", through, "2026-06-10", db)).shares.get(id)!;
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: everyDay,
      day: "2026-06-20",
      closed: true,
      createdBy: A.userId,
    });
    expect((await share(everyDay, "2026-06-09")).toFixed(6)).toBe(new D(9).div(29).toFixed(6));
    const co = await createCompany(A.ctx, { legalName: "Neuf SAS" });
    const fresh = (await createEstablishment(A.ctx, { companyId: co.id, name: "Neuf" })).id;
    expect((await share(fresh, "2026-06-15")).toFixed(6)).toBe("0.500000");
    expect((await share(fresh, "2026-05-31")).toFixed(0)).toBe("0");
    expect((await share(fresh, "2026-06-30")).toFixed(0)).toBe("1");
  });
});

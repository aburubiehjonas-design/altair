import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deleteEquipment, listEquipment, saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import {
  addCoolingPoint,
  archiveCoolingMethod,
  cancelCoolingPoint,
  finishCooling,
  listCoolingMethods,
  listCoolings,
  saveCoolingMethod,
  startCooling,
} from "@/lib/services/haccp/haccp-cooling";
import { finishProductTemperature, startProductTemperature } from "@/lib/services/haccp/haccp-trace-temperatures";
import { traceStats } from "@/lib/services/haccp/haccp-trace-lecture";
import { haccpHistory } from "@/lib/services/haccp/haccp-history";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { cellulesAuChoix } from "@/lib/haccp/cooling";
import { serviceDay } from "@/lib/haccp/service-time";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext;
const all = { from: "2020-01-01", to: "2030-12-31" };
const t0 = new Date();
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
/** Journée HACCP (jusqu'à 4 h) : ces tests passent aussi la nuit. */
const today = () => serviceDay(new Date());
// La veille : un refroidissement reculé de 3 h tombe sur la journée HACCP d'avant entre 4 h et 7 h (heure de Paris).
const yesterday = () => serviceDay(new Date(Date.now() - 86_400_000));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Refroidissement");
  B = await makeTenant("Autre");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Froid SAS" })).id,
      name: "Brasserie Froid",
    })
  ).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("méthodes de refroidissement (réglages)", () => {
  it("cellule reliée à l'équipement, volume conseillé, seuils jamais moins stricts que la règle", async () => {
    const cell = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Cellule cuisine",
      kind: "cellule",
      tempMax: "3",
    });
    const m = await saveCoolingMethod(A.ctx, {
      establishmentId: est,
      name: "Cellule cuisine",
      method: "cellule",
      equipmentId: cell.id,
      maxQuantityKg: "10",
      container: "bac GN 1/1, 5 cm",
      targetTemp: "3",
      maxMinutes: "90",
      checkEveryMinutes: "30",
    });
    expect(m.targetTemp).toBe("3.0");
    expect(m.maxQuantityKg).toBe("10.00");
    await expect(
      saveCoolingMethod(A.ctx, { establishmentId: est, name: "Trop lent", method: "bain_glace", maxMinutes: "180" }),
    ).rejects.toThrow(/120/);
    await expect(
      saveCoolingMethod(A.ctx, { establishmentId: est, name: "Trop chaud", method: "bain_glace", targetTemp: "12" }),
    ).rejects.toThrow(/10 °C/);
    await expect(
      saveCoolingMethod(cook, { establishmentId: est, name: "Cuisinier", method: "bain_glace" }),
    ).rejects.toThrow(PermissionDeniedError);
    await saveCoolingMethod(A.ctx, {
      establishmentId: est,
      name: "Paliers sauce",
      method: "paliers",
      steps: "Bain glacé\nCellule",
    });
    expect((await listCoolingMethods(A.ctx, est)).map((x) => x.method.name)).toEqual([
      "Cellule cuisine",
      "Paliers sauce",
    ]);
    await expect(db.execute(sql`update cooling_methods set max_minutes = 200 where id = ${m.id}`)).rejects.toThrow();
  });
});

describe("refroidissement tracé : départ, points, fin", () => {
  it("courbe complète, sortie de zone de danger à la première mesure sous la cible, seuils de la méthode figés", async () => {
    const [m] = await listCoolingMethods(A.ctx, est);
    const s = await startCooling(cook, {
      establishmentId: est,
      productLabel: "Blanquette",
      methodId: m!.method.id,
      quantityKg: "12,5",
      temperature: "78",
    });
    expect(s.warning).toMatch(/au-dessus du conseillé/);
    expect(s.targetTemp).toBe("3.0");
    expect(s.maxMinutes).toBe(90);
    expect(s.container).toBe("bac GN 1/1, 5 cm");
    await addCoolingPoint(cook, { id: s.id, temperature: "41", note: "passage en cellule" }, at(30));
    await addCoolingPoint(cook, { id: s.id, temperature: "2,8" }, at(75));
    const f = await finishCooling(cook, { id: s.id, temperature: "2" }, at(85));
    expect(f.conform).toBe(true);
    expect(f.dangerMinutes).toBe(75);
    expect(new Date(f.dangerExitAt!).getTime()).toBe(at(75).getTime());
    const [row] = await listCoolings(A.ctx, [est], all, { id: s.id });
    expect(row!.curve.map((p) => [p.kind, p.temp])).toEqual([
      ["debut", "78.0"],
      ["point", "41.0"],
      ["point", "2.8"],
      ["fin", "2.0"],
    ]);
    expect(row!.curve[1]!.note).toBe("passage en cellule");
    await expect(addCoolingPoint(cook, { id: s.id, temperature: "1" })).rejects.toThrow(/terminé/);
    // Registre inviolable : ni la fin ni les points ne se réécrivent.
    await expect(
      db.execute(sql`update product_temperatures set danger_minutes = 10 where id = ${s.id}`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`update product_temperature_points set temperature = '50' where product_temperature_id = ${s.id}`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`delete from product_temperature_points where product_temperature_id = ${s.id}`),
    ).rejects.toThrow();
  });

  it("hors délai : action corrective obligatoire ; point mal saisi annulé avec motif et exclu de la courbe", async () => {
    const s = await startCooling(cook, {
      establishmentId: est,
      productLabel: "Fond de veau",
      method: "bain_glace",
      temperature: "70",
    });
    expect(s.coolingMethodName).toBe("Bain glacé");
    const wrong = await addCoolingPoint(cook, { id: s.id, temperature: "5" }, at(20));
    await expect(cancelCoolingPoint(cook, wrong.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await cancelCoolingPoint(A.ctx, wrong.id, "Faute de frappe : 50 °C");
    await addCoolingPoint(cook, { id: s.id, temperature: "50" }, at(21));
    await expect(finishCooling(cook, { id: s.id, temperature: "9" }, at(140))).rejects.toThrow(/plus de 2 h/);
    await expect(finishCooling(cook, { id: s.id, temperature: "9", correctiveAction: "vu" }, at(140))).rejects.toThrow(
      /Action corrective/,
    );
    const f = await finishCooling(cook, { id: s.id, temperature: "9", correctiveAction: "Produit jeté" }, at(140));
    expect(f.conform).toBe(false);
    expect(f.dangerMinutes).toBe(140);
    const ca = await pool.query(
      `select source from haccp_corrective_actions where source_id = $1 and source = 'refroidissement'`,
      [s.id],
    );
    expect(ca.rows).toHaveLength(1);
  });

  it("HACCP-09 : mesures faites sans réseau, heure de l'appareil gardée, jamais comptées deux fois", async () => {
    // Établissement à part : les comptes des autres tests ne bougent pas.
    const est2 = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Froid Bis SAS" })).id,
        name: "Brasserie Froid Bis",
      })
    ).id;
    const s = await startCooling(cook, {
      establishmentId: est2,
      productLabel: "Bolognaise",
      method: "cellule",
      temperature: "75",
    });
    const ref = "8f0c1f8e-3c55-4c1b-9d6c-0a6f2f6f0a01";
    const off = (min: number, clientRef = crypto.randomUUID()) => ({ at: at(min).toISOString(), clientRef });
    // Envoyée 20 min plus tard : l'heure retenue est celle de la mesure sur l'appareil.
    const p = await addCoolingPoint(
      cook,
      { id: s.id, temperature: "30", note: "remué", offline: off(30, ref) },
      at(50),
    );
    expect(new Date(p.measuredAt).getTime()).toBe(at(30).getTime());
    expect(p.note).toBe("remué · saisi hors ligne");
    const again = await addCoolingPoint(cook, { id: s.id, temperature: "30", offline: off(30, ref) }, at(51));
    expect(again.id).toBe(p.id);
    // Tour 12 (v0.880) : envoi en ligne parti malgré le délai, puis la copie gardée renvoyée : une seule mesure.
    const ref2 = "8f0c1f8e-3c55-4c1b-9d6c-0a6f2f6f0a02";
    const live = await addCoolingPoint(cook, { id: s.id, temperature: "25", clientRef: ref2 }, at(40));
    const resent = await addCoolingPoint(cook, { id: s.id, temperature: "25", offline: off(40, ref2) }, at(41));
    expect(resent.id).toBe(live.id);
    await expect(addCoolingPoint(cook, { id: s.id, temperature: "20", offline: off(-5) }, at(52))).rejects.toThrow(
      /avant le début/,
    );
    await expect(addCoolingPoint(cook, { id: s.id, temperature: "20", offline: off(70) }, at(52))).rejects.toThrow(
      /futur/,
    );
    await expect(finishCooling(cook, { id: s.id, temperature: "8", offline: off(20) }, at(60))).rejects.toThrow(
      /avant la dernière mesure/,
    );
    const f = await finishCooling(cook, { id: s.id, temperature: "8", offline: off(60) }, at(95));
    expect(new Date(f.endAt!).getTime()).toBe(at(60).getTime());
    expect(f.conform).toBe(true);
    expect(f.comment).toMatch(/fin saisi hors ligne/);
    // C01-124 : la même fin renvoyée est reconnue ; une autre mesure est refusée et dite, jamais perdue en silence.
    const twice = await finishCooling(cook, { id: s.id, temperature: "8", offline: off(60) }, at(96));
    expect(twice.id).toBe(f.id);
    await expect(finishCooling(cook, { id: s.id, temperature: "14", offline: off(61) }, at(97))).rejects.toThrow(
      /terminé entre-temps avec une autre mesure \(8,0 °C\)/,
    );
  });

  it("HACCP-15 : passé sous la cible dans le délai = mesure de fin à prendre, pas « hors délai »", async () => {
    const est3 = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Froid Ter SAS" })).id,
        name: "Brasserie Froid Ter",
      })
    ).id;
    const ok = await startCooling(cook, {
      establishmentId: est3,
      productLabel: "Purée",
      method: "cellule",
      temperature: "70",
    });
    await startCooling(cook, { establishmentId: est3, productLabel: "Sauce", method: "cellule", temperature: "70" });
    await addCoolingPoint(cook, { id: ok.id, temperature: "8" }, at(40));
    const st = await traceStats(A.ctx, est3, at(300));
    expect(st.cooling).toEqual({ inProgress: 2, late: 1, endDue: 1 });
  });

  it("un refroidissement démarré à l'ancienne (2 mesures) se termine avec la même analyse", async () => {
    const { startProductTemperature } = await import("@/lib/services/haccp/haccp-trace-temperatures");
    const s = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "refroidissement",
      productLabel: "Riz",
      temperature: "65",
    });
    const f = await finishProductTemperature(cook, { id: s.id, temperature: "8" }, at(60));
    expect(f.conform).toBe(true);
    const st = await traceStats(A.ctx, est);
    expect(st.cooling.inProgress).toBe(0);
  });

  it("en cours et hors délai : compté dans la synthèse ; registre, export et vue contrôleur répondent avec les heures", async () => {
    const s = await startCooling(cook, {
      establishmentId: est,
      productLabel: "Sauce tomate",
      method: "paliers",
      temperature: "72",
    });
    await db.execute(sql`alter table product_temperatures disable trigger product_temperatures_guard`);
    await db.execute(sql`update product_temperatures set start_at = now() - interval '3 hours' where id = ${s.id}`);
    await db.execute(sql`alter table product_temperatures enable trigger product_temperatures_guard`);
    const st = await traceStats(A.ctx, est);
    expect(st.cooling).toEqual({ inProgress: 1, late: 1, endDue: 0 });
    const h = await haccpHistory(A.ctx, [est], "refroidissement", { from: today(), to: today() });
    const blanquette = h.find((r) => r.item === "Blanquette")!;
    expect(blanquette.detail).toBe("Cellule cuisine · 12,5 kg · bac GN 1/1, 5 cm");
    expect(blanquette.value).toMatch(/→ .* 41,0 °C \(passage en cellule\) → .* sous 3 °C en 1 h 15/);
    expect((await haccpHistory(A.ctx, [est], "produit", { from: today(), to: today() })).length).toBe(0);
    const sum = await haccpPeriodSummary(A.org.id, est, { from: yesterday(), to: today() });
    expect(sum.counts.find((c) => c.label === "Refroidissements rapides")).toEqual({
      label: "Refroidissements rapides",
      total: 4,
      nonConform: 1,
    });
    expect(sum.cooling).toEqual({ done: 3, measured: 3, unfinished: 1, maxMinutes: 140, medianMinutes: 75, late: 1 });
  });

  it("C01-377 et 378 : cellule supprimée, la méthode garde son nom et une modification ne l'efface pas", async () => {
    const cell = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Cellule sous-sol",
      kind: "cellule",
      tempMax: "3",
    });
    const base = { establishmentId: est, name: "Cellule du sous-sol", method: "cellule" as const };
    const m = await saveCoolingMethod(A.ctx, { ...base, equipmentId: cell.id });
    expect(await deleteEquipment(A.ctx, cell.id)).toBe("archived");
    const [row] = (await listCoolingMethods(A.ctx, est)).filter((x) => x.method.id === m.id);
    expect(row).toMatchObject({ equipmentName: "Cellule sous-sol", method: { equipmentId: cell.id } });
    const tout = await listEquipment(A.ctx, [est], { includeArchived: true });
    expect(cellulesAuChoix(tout, cell.id)).toContainEqual({ id: cell.id, name: "Cellule sous-sol (retirée)" });
    // Une nouvelle méthode ne la propose plus.
    expect(cellulesAuChoix(tout).map((c) => c.id)).not.toContain(cell.id);
  });

  it("un départ déjà froid, ou une remise en température déjà chaude, est refusé (C01-498)", async () => {
    const depart = (temperature: string) =>
      startCooling(cook, { establishmentId: est, productLabel: "Faute de frappe", temperature });
    await expect(depart("7")).rejects.toThrow(/déjà sous 10 °C, il n'y a rien à refroidir/);
    const remise = (temperature: string) =>
      startProductTemperature(cook, {
        establishmentId: est,
        kind: "remise_en_temperature",
        productLabel: "Faute de frappe",
        temperature,
      });
    await expect(remise("70")).rejects.toThrow(/déjà à 63 °C ou plus/);
    const lignes = await db
      .select()
      .from(schema.productTemperatures)
      .where(eq(schema.productTemperatures.productLabel, "Faute de frappe"));
    expect(lignes).toHaveLength(0);
  });

  it("cloisonnement : une autre organisation ne voit ni n'écrit rien", async () => {
    const [m] = await listCoolingMethods(A.ctx, est);
    await expect(listCoolings(B.ctx, [est], all)).rejects.toThrow(PermissionDeniedError);
    await expect(startCooling(B.ctx, { establishmentId: est, productLabel: "X", temperature: "70" })).rejects.toThrow();
    await expect(archiveCoolingMethod(B.ctx, m!.method.id, true)).rejects.toThrow();
    await archiveCoolingMethod(A.ctx, m!.method.id, true);
    await expect(
      startCooling(cook, { establishmentId: est, productLabel: "X", methodId: m!.method.id, temperature: "70" }),
    ).rejects.toThrow(/archivée/);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { listAlerts } from "@/lib/services/core/alerts";
import { nonConformLink } from "@/lib/haccp/non-conform";
import { serviceDay } from "@/lib/haccp/service-time";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { traceStats } from "@/lib/services/haccp/haccp-trace";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { reportCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { haccpGroupBoard } from "@/lib/services/haccp/haccp-group";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

/** HX-20 (audit HACCP v0.610) : vue de groupe, sites classés par gravité, en lecture seule, rapide à 50 sites. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let s1: string, s2: string, s3: string, company: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  company = (await createCompany(A.ctx, { legalName: "Groupe SAS" })).id;
  s1 = (await createEstablishment(A.ctx, { companyId: company, name: "A – Relevés incomplets" })).id;
  s2 = (await createEstablishment(A.ctx, { companyId: company, name: "B – Écart ouvert" })).id;
  s3 = (await createEstablishment(A.ctx, { companyId: company, name: "C – Tout va bien" })).id;
  const frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: s1,
      name: "Frigo",
      kind: "refrigerateur",
      tempMax: "4",
      readingsPerDay: "2",
    })
  ).id;
  await recordTemperatures(A.ctx, { establishmentId: s1, entries: [{ equipmentId: frigo, temperature: "3" }] });
  await reportCorrectiveAction(A.ctx, { establishmentId: s2, title: "Porte de chambre froide restée ouverte" });
  const other = (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id;
  await createEstablishment(B.ctx, { companyId: other, name: "Voisin" });
});
afterAll(async () => {
  await pool.end();
});

describe("HX-20 : vue de groupe HACCP", () => {
  it("classe les sites : écart ouvert, puis relevés incomplets, puis ceux à jour ; jamais un autre compte", async () => {
    const demain = new Date(Date.parse(`${todayParis()}T11:30:00Z`) + 86_400_000);
    const board = await haccpGroupBoard(A.ctx, demain);
    expect(board.map((s) => [s.name, s.level])).toEqual([
      ["B – Écart ouvert", "rouge"],
      ["A – Relevés incomplets", "orange"],
      ["C – Tout va bien", "vert"],
    ]);
    expect(board[0]).toMatchObject({ openActions: 1 });
    expect(board[1]).toMatchObject({ readings: { done: 0, expected: 2 }, lateReadings: 1 });
    // C01-352 : au petit matin, aucune heure de relevé n'est passée ; le site n'est pas encore « à surveiller ».
    const matin = await haccpGroupBoard(A.ctx, new Date(demain.getTime() - 5 * 3_600_000));
    expect(matin.find((s) => s.establishmentId === s1)).toMatchObject({ level: "vert", lateReadings: 0 });
  });
  it("mêmes chiffres que le tableau par établissement (haccpDashboard)", async () => {
    const [d] = await haccpDashboard(A.ctx, [s1]);
    const g = (await haccpGroupBoard(A.ctx)).find((s) => s.establishmentId === s1)!;
    expect(g.readings).toEqual({ done: d!.today.done, expected: d!.today.expected });
    expect(g.nonConform7d).toBe(d!.nonConform7d);
  });
  it("compte tous les registres et les mêmes 7 journées que l'accueil HACCP du site (C01-425, C01-426)", async () => {
    const H = await makeTenant("Huile");
    const societe = (await createCompany(H.ctx, { legalName: "Huile SAS" })).id;
    const site = (await createEstablishment(H.ctx, { companyId: societe, name: "D – Huile et riz" })).id;
    const friteuse = (
      await saveEquipment(H.ctx, null, { establishmentId: site, name: "Friteuse", kind: "friteuse", tempMax: "180" })
    ).id;
    const base = { organizationId: H.ctx.organizationId, establishmentId: site, recordedBy: H.ctx.userId };
    // Journée de service, comme les alertes : entre minuit et 4 h, la journée en cours est encore celle de la veille.
    const midi = (jours: number) => new Date(Date.parse(`${serviceDay(new Date())}T11:00:00Z`) - jours * 86_400_000);
    // Le 7e jour compte, le 8e non : la page ouverte par le lien montre exactement ces lignes.
    await db.insert(schema.oilChecks).values([
      {
        ...base,
        equipmentId: friteuse,
        checkedAt: midi(6),
        kind: "controle",
        polarPct: "27",
        conform: false,
        correctiveAction: "Huile changée",
      },
      {
        ...base,
        equipmentId: friteuse,
        checkedAt: midi(7),
        kind: "controle",
        polarPct: "28",
        conform: false,
        correctiveAction: "Huile changée",
      },
    ]);
    await db.insert(schema.productTemperatures).values({
      ...base,
      kind: "refroidissement",
      productLabel: "Riz",
      startAt: midi(1),
      startTemp: "70",
      conform: false,
      status: "termine",
      correctiveAction: "Jeté",
    });
    const fin = new Date(midi(0).getTime() + 10 * 3_600_000);
    const g = (await haccpGroupBoard(H.ctx, fin)).find((s) => s.establishmentId === site)!;
    const [d] = await haccpDashboard(H.ctx, [site], fin);
    const r = await routineStats(H.ctx, site, fin);
    const t = await traceStats(H.ctx, site, fin);
    const accueil = nonConformLink({ ...d!.nonConform, ...r.nonConform, ...t.nonConform }, site, serviceDay(fin));
    expect(accueil).toMatchObject({ total: 2, hint: "Huiles 1 · Refroidissements 1" });
    expect(g.nonConform).toEqual(accueil);
    expect(g).toMatchObject({ nonConform7d: 2, level: "orange" });
    // Les alertes : un seul total, le même (C01-439).
    const alertes = (await listAlerts(H.ctx, [site], todayParis())).filter(
      (a) => a.title.includes("non conform") || a.title.includes("non-conform"),
    );
    expect(alertes.map((a) => [a.title, a.detail])).toEqual([
      [
        "D – Huile et riz : 2 non-conformités HACCP à traiter",
        "Sur les 7 derniers jours, pas encore clos : Huiles 1 · Refroidissements 1.",
      ],
    ]);
  });
  it("un accès limité à un établissement ne voit que lui", async () => {
    const board = await haccpGroupBoard({ ...A.ctx, role: "manager", establishmentIds: [s3] });
    expect(board.map((s) => s.establishmentId)).toEqual([s3]);
  });
  it("50 sites classés en moins d'une seconde", async () => {
    for (let i = 0; i < 47; i++) {
      const id = (await createEstablishment(A.ctx, { companyId: company, name: `Site ${String(i).padStart(2, "0")}` }))
        .id;
      await saveEquipment(A.ctx, null, { establishmentId: id, name: "Frigo", kind: "refrigerateur", tempMax: "4" });
    }
    await haccpGroupBoard(A.ctx); // préchauffage
    const t0 = performance.now();
    const board = await haccpGroupBoard(A.ctx);
    const ms = performance.now() - t0;
    expect(board).toHaveLength(50);
    console.info(`HX-20 : 50 sites en ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(1000);
  });
});

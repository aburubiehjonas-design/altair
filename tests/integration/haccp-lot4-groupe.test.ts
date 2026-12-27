import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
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

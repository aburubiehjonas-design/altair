/** Audit 360°, chantier 06, tour 39 : de l'écart de température à la panne, et fin de garantie annoncée. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { gapEquipment } from "@/lib/services/compliance/maintenance-gaps";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { listCorrectiveActions, reportCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, fridge: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ecart");
  B = await makeTenant("EcartVoisin");
  const co = await createCompany(A.ctx, { legalName: "Écart SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Écart" })).id;
  fridge = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("écart de température → panne (C06-143)", () => {
  it("l'écart retrouve son équipement, puis la panne en cours une fois signalée", async () => {
    await recordTemperatures(A.ctx, {
      establishmentId: est,
      entries: [{ equipmentId: fridge, temperature: "9", correctiveAction: "Produits déplacés dans le frigo 2" }],
    });
    await reportCorrectiveAction(A.ctx, { establishmentId: est, title: "Colis ouvert à la réception" });
    const gaps = (await listCorrectiveActions(A.ctx, [est])).map((x) => x.action);
    const gap = gaps.find((g) => g.source === "releve_hors_plage")!;
    expect(gap.detail).toContain("signalez-le");
    expect(gap.detail).not.toContain("Maintenance");
    const seen = () => gapEquipment(A.ctx, est, gaps);
    expect([...(await seen())]).toEqual([[gap.id, { equipmentId: fridge, issueId: null }]]);
    const { id } = await reportIssue(
      A.ctx,
      { equipmentId: fridge, title: "Température hors plage", severity: "bloquant" },
      null,
    );
    expect((await seen()).get(gap.id)!.issueId).toBe(id);
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Joint changé" });
    expect((await seen()).get(gap.id)!.issueId).toBeNull();
    await expect(gapEquipment(B.ctx, est, gaps)).rejects.toThrow();
    // Appareil retiré : plus rien à signaler.
    await setEquipmentArchived(A.ctx, fridge, true);
    expect((await seen()).size).toBe(0);
    await setEquipmentArchived(A.ctx, fridge, false);
  });
});

describe("fin de garantie (C06-144)", () => {
  const todo = async (until: string) => {
    await saveEquipmentDetails(A.ctx, fridge, { warrantyUntil: until });
    const list = await maintenanceTodos(A.ctx, { id: est, name: "Bistrot Écart" }, { multi: false, today: T });
    return list.find((t) => t.key.startsWith("entretien-garanties"));
  };
  it("annoncée le mois qui précède, le dernier jour compris, jamais après", async () => {
    expect(await todo(addDays(T, 31))).toBeUndefined();
    expect(await todo(addDays(T, 30))).toMatchObject({
      title: "Garantie bientôt terminée : Frigo 1",
      level: "semaine",
    });
    expect(await todo(T)).toBeDefined();
    expect(await todo(addDays(T, -1))).toBeUndefined();
  });
});

/** Audit 360°, chantier 06, tour 162 : « Point sécurité » ne dit jamais « rien à faire » à tort. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { reportIssue } from "@/lib/services/compliance/maintenance";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { setAbsence } from "@/lib/services/team/planning";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let ctx: AccessContext, est: string;
const VUE: Vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const point = async (c = ctx) => {
  const b = (await repondre(c, "La sécurité, on en est où ?", VUE)).blocs[0]!;
  return { ...b, dits: b.points?.join(" | ") ?? "" };
};

beforeAll(async () => {
  await resetTestDatabase();
  ctx = (await makeTenant("Tours162")).ctx;
  const co = await createCompany(ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C06-368 : le point sécurité dit tout ce qui manque", () => {
  it("un restaurant qui n'a rien noté n'est pas en règle", async () => {
    const b = await point();
    expect(b.texte).not.toMatch(/Rien à faire/);
    expect(b.dits).toMatch(/contrôles jamais notés au registre/);
    expect(b.dits).toMatch(/aucune version publiée/);
  });

  it("un appareil à l'arrêt est dit, en premier", async () => {
    await addStarterEquipment(ctx, est, [{ name: "Four Fictif", kind: "four", location: "" }]);
    const [four] = await listEquipment(ctx, [est]);
    await reportIssue(ctx, { equipmentId: four!.id, title: "Ne chauffe plus", severity: "bloquant" }, null);
    const b = await point();
    expect(b.texte).toMatch(/dont 1 urgent\./);
    expect(b.points![0]).toMatch(/^Panne bloquante : Four Fictif, .*\(urgent\)$/);
  });

  it("un accident avec arrêt à déclarer est dit, sans le nom de la personne", async () => {
    const e = await createEmployee(ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noa",
      birthName: "Fictif",
      lastName: "Fictif",
    });
    await setAbsence(ctx, { employeeId: e.id, date: T, kind: "accident_travail" });
    const b = await point();
    expect(b.points![0]).toMatch(/^Accident avec arrêt : à déclarer sous 48 h, .*\(urgent\)$/);
    expect(b.dits).not.toMatch(/Noa/);
  });

  it("qui lit le registre sans le tenir voit aussi un contrôle en retard", async () => {
    await addRegisterEntry(
      ctx,
      {
        establishmentId: est,
        kind: "controle",
        topic: "extincteurs",
        performedOn: addDays(T, -400),
        organism: "Sécu Fictive",
        result: "conforme",
      },
      T,
    );
    const lecteur: AccessContext = { ...ctx, role: "viewer" as Role };
    const b = await point(lecteur);
    expect(b.titre).toBe("Point sécurité");
    expect(b.dits).toMatch(/extincteurs, prévu le .* \(urgent\)/);
    expect(b.dits).not.toMatch(/Accident/);
    expect(b.aSavoir?.join(" ")).toMatch(/droit de gérer la conformité/);
  });
});

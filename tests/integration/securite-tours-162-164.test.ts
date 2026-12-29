/** Audit 360°, chantier 06, tours 162 à 164 : « Point sécurité » ne dit jamais « rien à faire » à tort, questions de l'équipe. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { securiteDite } from "@/lib/ialtair/securite-dites";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { setAbsence } from "@/lib/services/team/planning-absences";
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

describe("C06-369 : les questions de l'équipe", () => {
  const demander = async (q: string) =>
    (await repondre({ ...ctx, role: "staff" as Role } as AccessContext, q, VUE)).blocs[0]!;

  it("une blessure donne les premiers gestes, et non la déclaration à faire", async () => {
    expect((await demander("Je me suis coupé, je fais quoi ?")).titre).toBe("Une coupure");
    expect((await demander("Je me suis brûlé la main, que faire ?")).titre).toBe("Une brûlure");
    expect(securiteDite(normaliser("Comment déclarer un accident du travail ?"))).toBeNull();
  });

  it("équipements, risques du poste, panne à signaler et passage du dépanneur", async () => {
    for (const q of ["Je veux des gants anti-coupure", "Mes chaussures sont usées", "J'ai reçu quels équipements ?"])
      expect((await demander(q)).titre, q).toBe("Vos équipements de protection");
    for (const q of ["Quels sont les risques de mon poste ?", "Où lire le document unique ?"])
      expect((await demander(q)).titre, q).toBe("Les risques de votre poste");
    expect(securiteDite(normaliser("Je peux signaler une panne ?"))).toBe("comment signaler une panne");
    expect(securiteDite(normaliser("Quelqu'un vient réparer le four ?"))).toBe("passage prevu pour le four");
  });

  it("les questions voisines gardent leur réponse", () => {
    for (const q of [
      "Mes équipements en panne",
      "Quels équipements sont en panne ?",
      "Combien de paires de chaussures commander ?",
      "Quels équipements ont besoin d'un entretien ?",
    ])
      expect(regleSecurite(normaliser(q))?.titre, q).not.toBe("Vos équipements de protection");
  });
});

describe("C06-370 : « en règle » sans parler de sécurité", () => {
  it.each([
    "Je ne suis plus en règle avec l'URSSAF",
    "Le restaurant n'est plus en règle avec les impôts",
    "On est plus en règle pour les congés ?",
  ])("%s", (q) => expect(securiteDite(normaliser(q))).toBeNull());
});

describe("C06-370 : la sécurité d'un seul restaurant, ou la comparaison", () => {
  it("le nom du restaurant ne cache plus la question", async () => {
    const co = await createCompany(ctx, { legalName: "Autre SAS" });
    const cantine = (await createEstablishment(ctx, { companyId: co.id, name: "Cantine Fictive" })).id;
    const hotte = { kind: "controle" as const, topic: "hotte", organism: "Hotte Fictive", result: "conforme" as const };
    await addRegisterEntry(ctx, { ...hotte, establishmentId: cantine, performedOn: addDays(T, -500) }, T);
    const r = await repondre(ctx, "La sécurité à Cantine Fictive ?", VUE);
    expect(r.blocs[0]!.titre).toBe("Point sécurité");
    expect(r.blocs[0]!.portee).toBe("Cantine Fictive");
    const h = await repondre(ctx, "La hotte de Cantine Fictive date de quand ?", VUE);
    expect(h.blocs[0]!.titre).toBe("Nettoyage de la hotte et des conduits");
    const tous = await repondre(ctx, "Quel restaurant est le moins en règle ?", VUE);
    expect(tous.blocs[0]!.points!.join(" ")).toMatch(/Bistrot Fictif : .*Cantine Fictive : /);
  });
});

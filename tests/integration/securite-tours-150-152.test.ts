/** Audit 360°, chantier 06, tours 150 à 152 : questions de sécurité posées à la suite dans IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { suiteSecurite } from "@/lib/ialtair/suite-securite";
import type { Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { repondre } from "@/lib/services/steering/ialtair";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours150");
  const company = (await createCompany(A.ctx, { legalName: "Tours SAS" })).id;
  const est = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Suite" })).id;
  await addRegisterEntry(
    A.ctx,
    {
      establishmentId: est,
      kind: "controle",
      topic: "hotte",
      performedOn: addDays(T, -500),
      organism: "Hotte Fictive",
    },
    T,
  );
});
afterAll(async () => {
  await pool.end();
});

const suite = async (questions: string[]) => {
  const vue = {
    view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
    isDemo: false,
    guides: async () => HELP_GUIDES,
  };
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null);
  return r!.blocs[0]!;
};

it("C06-357 : « et la hotte ? » après les contrôles en retard lit son dernier passage", async () => {
  const b = await suite(["Quels contrôles sont en retard ?", "et la hotte ?"]);
  expect(b.titre).toBe("Nettoyage de la hotte et des conduits");
  expect(b.texte).toContain("Hotte Fictive");
  expect((await suite(["Quels contrôles sont en retard ?", "et le gaz ?", "et l'électricité ?"])).titre).toBe(
    "Vérification des installations électriques",
  );
});

it.each([
  [["Une guêpe a piqué un client", "et s'il est allergique ?"], "Une réaction allergique"],
  [["Une issue de secours est bloquée", "j'ai le droit de garder les clients ?"], "Une sortie de secours bloquée"],
  [["L'alarme sonne", "c'est une fausse alerte"], "Une fausse alarme incendie"],
  [["Ça sent le gaz", "j'ai fermé le gaz, et maintenant ?"], "Odeur de gaz"],
  [["Combien de secouristes faut-il ?", "combien de temps c'est valable ?"], "Refaire la formation de secouriste"],
  [["Puis-je mettre des bougies sur les tables ?", "et un sapin ?"], "Un sapin et des décorations en salle"],
  [["Le document unique est à jour ?", "comment je le mets à jour ?"], "Faire le document unique"],
  [["Un feu dans la salle, la nappe brûle"], "Un feu dans la salle"],
  [["Un feu dans la friteuse"], "Un feu en cuisine"],
])("C06-357 et C06-358 : %j", async (questions, titre) => {
  expect((await suite(questions)).titre).toBe(titre);
});

it("une suite d'un autre sujet n'est pas prise, et une question entière n'est jamais relue", () => {
  expect(suiteSecurite("et le gaz", "combien j ai depense en electricite")).toBeNull();
  expect(suiteSecurite("et la hotte", "le four est en panne")).toBeNull();
  expect(suiteSecurite("et la hotte", null)).toBeNull();
  expect(suiteSecurite("il est allergique", "quels plats sans gluten")).toBeNull();
  for (const q of ["fausse alarme incendie que faire", "quand refaire la formation secouriste"])
    expect(suiteSecurite(q, q)).toBeNull();
});

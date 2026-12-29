/** Un contrôle d'huile refusé, puis l'huile changée : la réponse d'IA.LTAIR suit ce qui est écrit (tour 126, C01-497). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, bac: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Friture");
  const co = await createCompany(A.ctx, { legalName: "Friture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Friterie" })).id;
  bac = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Bac 1",
      kind: "friteuse",
      tempMin: null,
      tempMax: "180",
    } as never)
  ).id;
});
afterAll(() => pool.end());

it("à changer, changée depuis, ou seulement trop chaude", async () => {
  const noter = (valeurs: { temperature?: string; polarPct?: string; correctiveAction: string }) =>
    recordOilCheck(A.ctx, { establishmentId: est, equipmentId: bac, kind: "controle", ...valeurs });
  const lire = async () => (await repondre(A.ctx, "Quand changer l'huile ?", vue, null, new Date())).blocs[0]!.texte;
  await noter({ polarPct: "28", correctiveAction: "Huile à changer ce soir" });
  expect(await lire()).toContain("L'huile est à changer : dernier contrôle non conforme pour Bac 1.");
  await noter({ polarPct: "28", correctiveAction: "Huile changée tout de suite" });
  expect(await lire()).toContain("l'huile a été changée ensuite");
  await noter({ temperature: "195", correctiveAction: "Thermostat baissé" });
  expect(await lire()).toContain("baissez le thermostat");
  await noter({ polarPct: "28", correctiveAction: "Huile à changer ce soir" });
  expect(await lire()).toContain("L'huile est à changer");
});

it("la plus haute et la plus basse d'une période, et la limite sans date (CA01-16)", async () => {
  const vitrine = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Vitrine desserts",
    kind: "vitrine",
    tempMin: "0",
    tempMax: "4",
  } as never);
  const lu = (temperature: string, conform: boolean, readAt: string) => ({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    equipmentId: vitrine.id,
    temperature,
    conform,
    correctiveAction: conform ? null : "Porte refermée",
    readAt: new Date(readAt),
    recordedBy: A.userId,
  });
  await db
    .insert(schema.temperatureReadings)
    .values([
      lu("9", false, "2026-11-10T08:00:00Z"),
      lu("1", true, "2026-11-11T08:00:00Z"),
      lu("3", true, "2026-11-20T08:00:00Z"),
    ]);
  const lire = async (q: string) =>
    (await repondre(A.ctx, q, vue, null, new Date("2026-12-28T10:00:00Z"))).blocs[0]!.texte;
  expect(await lire("Quelle est la température la plus haute de la vitrine le mois dernier ?")).toMatch(
    /^Le plus haut : Vitrine desserts, 9(?:,0)? °C, le mardi 10\/11\/2026/,
  );
  expect(await lire("Température minimale de la vitrine le mois dernier")).toMatch(
    /^Le plus bas : Vitrine desserts, 1(?:,0)? °C, le mercredi 11\/11\/2026/,
  );
  expect(await lire("Température minimale de la vitrine")).toContain("0 à 4 °C");
});

// Le lundi 28 décembre 2026 : « cette semaine » ne contient qu'aujourd'hui.
it("un lundi, les relevés oubliés cette semaine ne sont pas ceux de la semaine d'avant (C01-508)", async () => {
  const lire = async (q: string, le: string) => (await repondre(A.ctx, q, vue, null, new Date(le))).blocs[0]!;
  const lundi = await lire("On a oublié les relevés cette semaine ?", "2026-12-28T10:00:00Z");
  expect(lundi.titre).toBe("Relevés de température aujourd'hui");
  expect((await lire("On a oublié des nettoyages cette semaine ?", "2026-12-28T10:00:00Z")).titre).toBe("Nettoyage");
  const mercredi = await lire("On a oublié les relevés cette semaine ?", "2026-12-30T10:00:00Z");
  expect(mercredi.titre).toBe("Contrôles HACCP oubliés");
  expect(mercredi.aSavoir?.join(" ")).toContain("Je m'arrête à hier");
});

it("les nettoyages d'une semaine ou d'un mois, et la température de l'huile (C01-509, C01-511)", async () => {
  const lire = async (q: string) => (await repondre(A.ctx, q, vue, null, new Date("2026-12-28T10:00:00Z"))).blocs[0]!;
  for (const q of [
    "Les nettoyages ce mois-ci",
    "Le tableau de nettoyage du mois",
    "les nettoyages de la semaine dernière",
  ])
    expect((await lire(q)).titre, q).toBe("Nettoyages notés");
  const huile = await lire("À quelle température chauffer l'huile de friture ?");
  expect(huile.titre).toBe("La température de l'huile de friture");
  expect(huile.texte).toContain("180 °C");
  expect((await lire("L'huile est à quel taux ?")).titre).toBe("Huile de friture");
});

it.each([
  ["J'ai coupé un poulet cru sur la planche à légumes", "Du cru au contact d'un aliment prêt à manger"],
  ["J'ai utilisé le même couteau pour le poulet et la salade", "Du cru au contact d'un aliment prêt à manger"],
  ["Mayonnaise avec des œufs crus", "Servir des œufs crus"],
  ["Le lait cru pour les enfants", "Le lait cru et ses fromages"],
  ["Nettoyer la machine à glaçons", "Des glaçons propres"],
  ["Coupé court, on peut travailler samedi ?", "Je n'ai pas compris"],
  ["Quelle couleur de planche pour le poisson ?", "Une planche par type de produit"],
  ["Faut-il porter des gants en cuisine ?", "Les gants en cuisine"],
  ["Je me suis coupé, je peux cuisiner ?", "Cuisiner avec une plaie"],
  ["Comment laver la salade ?", "Laver les légumes et les salades"],
  ["Le vinaigre peut remplacer le désinfectant ?", "Nettoyer, puis désinfecter"],
])("les gestes d'hygiène de base (C01-512, C01-514, C01-515) : %s", async (q, titre) => {
  expect((await repondre(A.ctx, q, vue, null, new Date("2026-12-28T10:00:00Z"))).blocs[0]!.titre).toBe(titre);
});

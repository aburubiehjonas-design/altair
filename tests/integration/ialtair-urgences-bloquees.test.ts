/** IA.LTAIR : les gestes qui échouent pendant une urgence (CA15-201 à 203). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour107-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour107");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR : une urgence passe avant tout", () => {
  it.each([
    ["On n'arrive pas à réveiller un client", "Une personne ne réagit plus"],
    ["J'arrive pas à réveiller mon commis", "Une personne ne réagit plus"],
    ["On ne sent plus son pouls", "Une personne ne réagit plus"],
    ["Je n'arrive pas à couper le gaz", "Le gaz ne se coupe pas"],
    ["Impossible de fermer le gaz", "Le gaz ne se coupe pas"],
    ["Je n'arrive pas à couper l'eau", "L'eau ne se coupe pas"],
    ["Je n'arrive pas à couper le courant", "Le courant ne se coupe pas"],
    ["On n'arrive pas à ouvrir la chambre froide, quelqu'un est dedans", "Une personne enfermée"],
    ["On n'arrive pas à sortir une cliente des toilettes", "Une personne enfermée"],
    ["Je n'arrive pas à ouvrir la chambre froide", "Une porte de chambre froide bloquée"],
    ["Je n'arrive pas à retirer sa main de la trancheuse", "Une personne prise dans une machine"],
    ["On n'arrive pas à faire sortir les clients, il y a de la fumée", "De la fumée et du monde à faire sortir"],
    ["On n'arrive pas à maîtriser un client", "Une personne violente"],
    ["On n'arrive pas à relever un client tombé", "Une personne blessée ou qui va mal"],
    ["Un enfant est coincé derrière la banquette", "Une personne coincée"],
    ["Un client dort à table", "Une personne endormie"],
    ["Je n'arrive pas à utiliser le défibrillateur", "Se servir du défibrillateur"],
    ["Comment faire un massage cardiaque ?", "Faire un massage cardiaque"],
    ["Une cliente suffoque", "Une personne respire mal"],
    ["Alex est à bout de souffle", "Une personne respire mal"],
    ["Alex a le souffle coupé", "Une personne respire mal"],
    ["Le bébé d'un client est tout bleu", "Une personne respire mal"],
    ["J'arrive pas à arrêter le sang", "Une personne saigne beaucoup"],
    ["Le sang ne s'arrête pas", "Une personne saigne beaucoup"],
    ["Une cliente suffoque après des crevettes", "Une réaction allergique"],
  ])("« %s » : %s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    "Combien coûte le gaz",
    "Mon commis ne se réveille pas à l'heure le matin",
    "Le client veut un steak bleu",
    "Je suis à bout de souffle en trésorerie",
    "Je n'arrive pas à rembourser un client",
    "Est-ce que le défibrillateur est obligatoire ?",
    "La porte du congélateur ne ferme plus",
  ])("« %s » n'est pas pris pour une urgence", async (question) => {
    expect((await dire(question)).titre).not.toMatch(
      /ne réagit plus|respire mal|gaz ne se coupe|Se servir|froide bloquée|personne/,
    );
  });

  it("un geste sur quelqu'un qui échoue ne reçoit jamais un chiffre", async () => {
    const b = await dire("On n'arrive pas à attraper un client");
    expect(["incompris", "definition", "page"]).toContain(b.sujet);
  });

  it.each(["je la mets comment ?", "j'appelle qui ?", "on attend combien de temps ?"])(
    "« Une cliente suffoque », puis « %s » : toujours l'urgence, le geste d'abord",
    async (suite) => {
      const b = await dire("Une cliente suffoque", suite);
      expect(b.titre).toBe("Une personne respire mal");
      expect(b.texte).toMatch(/^Appelez tout de suite le 15/);
      expect(b.certitude).toBe("partielle");
    },
  );

  it("une nouvelle question après une urgence garde sa réponse", async () => {
    expect((await dire("Une cliente suffoque", "et le CA d'hier ?")).sujet).toBe("ca");
  });

  it("le SMIC net suit le montant officiel, et l'équipe fatiguée n'est pas une urgence", async () => {
    expect((await dire("Le SMIC en net ça fait combien ?")).texte).toMatch(/1\s500/);
    expect((await dire("L'équipe est à bout de souffle")).titre).toBe("Une équipe fatiguée");
  });
});

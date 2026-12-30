/** IA.LTAIR : tour 188, des questions de tous les jours, écrites comme on parle. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const suite = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let blocs: Awaited<ReturnType<typeof repondre>>["blocs"] = [];
  for (const q of questions) {
    const r: Awaited<ReturnType<typeof repondre>> = await repondre(
      T.ctx,
      q,
      vue,
      avant,
      new Date("2026-12-24T11:00:00Z"),
    );
    avant = r.contexte;
    blocs = r.blocs;
  }
  return blocs;
};
const poser = (q: string) => suite(q);

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-188");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

const plat = (t: string) => t.replace(/[\u202f\u00a0]/g, " ");

describe("IA.LTAIR, tour 188", () => {
  it.each([
    ["Il y a des vacances scolaires en ce moment ?", "Vacances scolaires"],
    ["J'ai un contrôle d'hygiène demain, je suis prêt ?", "Prêt pour un contrôle"],
    ["C'est quoi le plat du jour ?", "Le plat du jour"],
    ["Idée de dessert pour Noël", "Choisir le plat du jour"],
    ["J'ouvre à quelle heure le 31 ?", "Heures d'ouverture"],
    ["C'est ouvert demain ?", "Ouvert ou fermé"],
    ["Combien je gagne par bière ?", "La marge sur un verre"],
    ["Le chef commande trop, non ?", "Des commandes trop grosses"],
    ["La clim consomme trop", "Baisser la note d'énergie"],
    ["Trop de gaspi ou pas ?", "Pertes et gaspillage"],
    ["J'ai du saumon en stock ?", "Stock : saumon"],
    ["J'ai reçu toutes mes factures ?", "Factures qui manquent"],
    ["J'ai payé deux fois une facture ?", "Traiter une facture reçue ou payée deux fois"],
    ["Si je supprime un serveur je gagne combien ?", "Se passer d'un poste"],
    ["C'est quoi mon SIRET ?", "Le SIRET et l'adresse"],
    ["Combien de femmes et d'hommes ?", "Femmes et hommes dans l'équipe"],
    ["Mme Durand a réservé pour quand ?", "Réservation au nom de « Durand »"],
  ])("%s", async (question, titre) => {
    expect((await poser(question)).map((b) => b.titre)).toEqual([titre]);
  });
  it.each([
    ["Un prêt de 30000 euros sur 5 ans à 4 %, je rembourse combien par mois ?", "552,50 € par mois pendant 5 ans"],
    ["Combien de bières pression dans un fût de 30 litres ?", "120 verres de 25 cl"],
    ["Combien de TVA sur 1200 euros TTC à 10 ?", "109,09 € de TVA"],
    ["J'ai 3500 euros de factures et 5000 sur le compte, ça passe ?", "Oui, il reste 1 500,00 €"],
    ["J'ai 6000 euros de factures et 5000 sur le compte, ça passe ?", "Non : il manque 1 000,00 €"],
  ])("calcule : %s", async (question, attendu) => {
    const [b] = await poser(question);
    expect(plat(b!.texte)).toContain(attendu);
    expect(b!.certitude).toBe("sure");
  });
  it("dit partiel un prêt dont le taux n'est qu'un exemple", async () => {
    const [b] = await poser("Je veux un prêt de 30000 euros, je rembourse combien par mois ?");
    expect(b!.texte).toContain("un taux d'exemple");
    expect(b!.certitude).toBe("partielle");
  });
  it("ne dit pas combien de places restent sans connaître les tables", async () => {
    const [b] = await poser("On a combien de tables libres ce soir ?");
    expect(b!.texte).toMatch(/^Je ne sais pas combien de places il reste/);
    expect(b!.certitude).toBe("partielle");
  });
  it.each([
    ["Si je perds 10 % de clients il se passe quoi ?", "Simulation"],
    ["Quelles sont mes dépenses fixes ?", "Charges fixes"],
    ["Quel est mon record ?", "Meilleures journées"],
    ["Combien je produis par heure travaillée ?", "Ventes par heure travaillée"],
    ["Le café me rapporte combien ?", "Ventes : café"],
  ])("lit le bon sujet : %s", async (question, titre) => {
    expect((await poser(question)).map((b) => b.titre).join()).toContain(titre);
  });
  it("compte les places du plan de salle quand il existe", async () => {
    const { id: establishmentId } = (await db.select({ id: schema.establishments.id }).from(schema.establishments))[0]!;
    const base = { organizationId: T.ctx.organizationId, establishmentId };
    const [salle] = await db
      .insert(schema.floorRooms)
      .values({ ...base, name: "Salle", widthCm: 800, heightCm: 600, createdBy: T.ctx.userId })
      .returning();
    await db.insert(schema.floorItems).values(
      ["1", "2"].map((label, i) => ({
        ...base,
        roomId: salle!.id,
        kind: "table",
        shape: "square",
        label,
        seats: 4,
        x: 100 + 200 * i,
        y: 100,
        w: 80,
        h: 80,
      })),
    );
    expect((await poser("On est complet ce soir ?"))[0]!.texte).toMatch(/^Environ 8 places libres sur 8/);
  });
});

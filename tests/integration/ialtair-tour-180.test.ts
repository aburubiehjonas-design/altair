/** IA.LTAIR : tour 180, les clients et les réservations. */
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
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-180");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  const est = (await createEstablishment(T.ctx, { companyId, name: "Café Rive" })).id;
  const reservation = (time: string, covers: number, source: "telephone" | "thefork") => ({
    organizationId: T.ctx.organizationId,
    establishmentId: est,
    day: "2026-12-24",
    time,
    startsAt: new Date(`2026-12-24T${time}:00+01:00`),
    endsAt: new Date("2026-12-24T23:30:00+01:00"),
    covers,
    name: "Client Essai",
    source,
    createdBy: T.ctx.userId,
  });
  await db
    .insert(schema.reservations)
    .values([
      reservation("20:30", 6, "telephone"),
      reservation("19:15", 2, "thefork"),
      reservation("20:00", 3, "telephone"),
    ]);
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 180", () => {
  it("donne l'origine des réservations, et celle qui est demandée", async () => {
    const [b] = await poser("D'où viennent mes réservations ?");
    expect(b!.texte).toBe("Téléphone vient en tête : 2 réservations sur 3.");
    const [c] = await poser("Combien de réservations par TheFork ?");
    expect(c!.texte).toBe("TheFork : 1 réservation pour 2 couverts, sur 3 réservations.");
    const [z] = await poser("Combien de réservations par OpenTable ?");
    expect(z!.texte).toBe("OpenTable : 0 réservation, sur 3 réservations.");
  });
  it("donne la première réservation, et non le premier salarié", async () => {
    const [b] = await poser("Combien de réservations ce soir ?", "à quelle heure arrive la première ?");
    expect(b!.titre).toBe("Réservations");
    expect(b!.texte).toMatch(/^La première arrive le 24\/12\/2026 à 19:15, pour 2 couverts\. 3 réservations/);
  });
  it("compare les réservations de deux mois", async () => {
    const blocs = await poser("Mes réservations augmentent ?");
    expect(blocs.map((x) => x.portee?.split(" ·")[0])).toEqual(["décembre 2026", "novembre 2026"]);
  });
  it("n'ouvre pas le compte rendu quand une des deux périodes n'a pas de vente", async () => {
    const [b, ...reste] = await poser("CA de décembre", "et cette semaine ?", "et les deux ensemble ?");
    expect(reste).toHaveLength(0);
    expect(b!.titre).toBe("Chiffre d'affaires : deux périodes ensemble");
  });
  it.each([
    [["Une table de 8 n'est pas venue", "je peux leur faire payer ?"], "Faire payer une table qui ne vient pas"],
    [["Je peux facturer un no-show ?"], "Faire payer une table qui ne vient pas"],
    [["Un client veut parler au patron"], "Un client mécontent"],
    [["Mon client a changé d'avis"], "Un client change d'avis"],
    [["Une cliente a réservé sur TheFork mais n'est pas dans ALTAIR"], "Une réservation qui manque dans ALTAIR"],
    [["j'ai avalé du liquide"], "Un produit chimique avalé, respiré ou reçu"],
    [["D'où viennent mes clients ?"], "D'où viennent vos clients"],
  ] as [string[], string][])("%j", async (questions, titre) => {
    expect((await poser(...questions))[0]!.titre).toBe(titre);
  });
  it("donne aussi l'heure de la dernière table", async () => {
    const [b] = await poser(
      "Combien de réservations ce soir ?",
      "la première arrive à quelle heure ?",
      "et la dernière ?",
    );
    expect(b!.texte).toContain("La dernière arrive le 24/12/2026 à 20:30, pour 6 couverts.");
  });
});

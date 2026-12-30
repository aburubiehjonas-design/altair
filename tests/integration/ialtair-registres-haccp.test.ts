/** IA.LTAIR répond d'après les registres de l'appli HACCP (tour 132). */
import { saveLabContract } from "@/lib/services/haccp/lab-sampling";
import { saveContract } from "@/lib/services/haccp/pest-control";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { controlsIn } from "@/lib/haccp/now";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { startCooling } from "@/lib/services/haccp/haccp-cooling";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { addHygieneProof } from "@/lib/services/haccp/haccp-personnel";
import { createSensor } from "@/lib/services/haccp/haccp-sensors";
import { printKitchenLabel } from "@/lib/services/haccp/kitchen-labels";
import { exemples, indiceQuestion } from "@/lib/services/steering/ialtair-exemples";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
const NOW = new Date("2026-12-24T11:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const dire = async (q: string, t = A) => (await repondre(t.ctx, q, vue, null, NOW)).blocs[0]!;
const org = () => ({ organizationId: A.ctx.organizationId, establishmentId: est });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres");
  const co = await createCompany(A.ctx, { legalName: "Registres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("registres vides", () => {
  it.each([
    ["Quels lots sont rappelés ?", "Aucun rappel officiel"],
    ["Quels produits périment aujourd'hui ?", "Aucun produit entamé"],
    ["Combien d'écarts sont ouverts ?", "Aucun écart n'est ouvert"],
    ["Quels refroidissements sont en cours ?", "Aucun refroidissement n'est en cours"],
    ["Quelles livraisons ont été refusées ?", "Aucune réception n'est notée"],
    ["Le nettoyage est-il fait ?", "Aucun plan de nettoyage"],
    ["montre-moi les relevés d'hier", "Aucune température n'a été relevée"],
  ])("%s", async (q, attendu) => {
    const b = await dire(q);
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain(attendu);
  });
});

it("à 1 h 30 du matin, « hier » reste hier (contre-audit de la PR 3035)", async () => {
  const nuit = new Date("2026-12-24T00:30:00Z");
  const b = (await repondre(A.ctx, "température du frigo hier à 14h", vue, null, nuit)).blocs[0]!;
  expect(b.texte).toContain("Aucune température n'a été relevée sur cette période");
});

describe("registres remplis", () => {
  beforeAll(async () => {
    const CA = schema.haccpCorrectiveActions;
    const ecart = (source: "rappel_fournisseur" | "tiac" | "huile", title: string) => ({
      ...org(),
      source,
      title,
      dedupKey: `${source}:essai`,
      detectedAt: new Date("2026-12-23T09:00:00Z"),
    });
    await db
      .insert(CA)
      .values([
        ecart("rappel_fournisseur", "Rappel fournisseur : Crème, lot L-T33"),
        ecart("tiac", "Suspicion : 3 malades"),
        ecart("huile", "Huile à changer"),
      ]);
    const etiquette = (productLabel: string, dlc: string, cancelledAt: Date | null = null) => ({
      ...org(),
      productLabel,
      usage: "ouverture",
      dlc,
      takenAt: new Date("2026-12-22T09:00:00Z"),
      recordedBy: A.userId,
      cancelledAt,
      cancelledBy: cancelledAt ? A.userId : null,
      cancelReason: cancelledAt ? "Erreur" : null,
    });
    await db
      .insert(schema.traceLabels)
      .values([
        etiquette("Sauce tomate", "2026-12-23"),
        etiquette("Crème liquide", "2026-12-24"),
        etiquette("Lait annulé", "2026-12-24", NOW),
        etiquette("Fond de veau", "2027-01-10"),
      ]);
    const reception = (supplierName: string, decision: string, conform: boolean, receivedAt: string) => ({
      ...org(),
      supplierName,
      decision,
      conform,
      receivedAt: new Date(receivedAt),
      problem: conform ? null : "Camion trop chaud",
      correctiveAction: conform ? null : "Marchandise renvoyée",
      recordedBy: A.userId,
    });
    await db
      .insert(schema.receptionControls)
      .values([
        reception("Halles", "accepte", true, "2026-12-23T07:00:00Z"),
        reception("Marée", "refuse", false, "2026-12-24T07:00:00Z"),
        reception("Primeur", "accepte_reserve", false, "2026-12-20T07:00:00Z"),
      ]);
    await startCooling(A.ctx, {
      establishmentId: est,
      productLabel: "Blanquette",
      method: "cellule",
      temperature: "75",
    });
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plan de travail", frequency: "jour", method: null });
  });

  // Questions de cuisine qui recevaient les ventes, les absences ou une règle générale (C01-427 à C01-434).
  it.each([
    ["Des malades signalés ?", "1 suspicion notée"],
    ["Le dernier écart c'était quoi ?", "constaté le 23/12/2026 10:00. Il reste à traiter."],
    ["Quel fournisseur a le plus de refus ?", "Le plus souvent : Marée (1 fois)."],
    ["Quels écarts à cause des livraisons ?", "1 livraison refusée"],
    ["Fais-moi le bilan HACCP du mois", "6 contrôles enregistrés, dont 2 non conformes."],
    ["On a fait combien de contrôles aujourd'hui ?", "1 contrôle enregistré, dont 1 non conforme."],
    ["Quels frigos n'ont pas été relevés ce matin ?", "Aucun appareil n'est suivi"],
    ["Qui a contrôlé la livraison de Marée ?", "La dernière : Marée, le 24/12/2026 08:00, refusée."],
    ["Quels produits périment demain ?", "aucun pour demain."],
    ["Quels produits périment après-demain ?", "aucun autre d'ici le 26/12/2026."],
    ["Combien de livraisons contrôlées ce mois ?", "réceptions notées"],
    ["Quel produit jeter en premier ?", "1 produit à jeter"],
    ["Qui a la formation hygiène ?", "Aucun salarié n'est enregistré"],
    ["Quand expire l'attestation hygiène de Paul ?", "Aucun salarié n'est enregistré"],
    ["Quels jours on a oublié les relevés ?", "Aucun contrôle n'était attendu"],
    ["La liste d'ouverture est faite ?", "Aucune liste de contrôle"],
    ["Quand j'ai vérifié la sonde ?", "Aucun thermomètre"],
    ["La dernière analyse était conforme ?", "Aucun contrat ni prélèvement"],
    ["Le lot L-T33 ?", "Aucun registre ne porte le lot"],
    ["Quel est le taux de composés polaires ?", "Aucune friteuse"],
    ["Quel est le numéro de certibiocide ?", "Aucun contrat contre les nuisibles"],
    ["Les plats témoins d'hier ?", "Aucun plat témoin n'est étiqueté"],
  ])("%s", async (q, attendu) => {
    const b = await dire(q);
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain(attendu);
  });
  // Posées sur 18 mois de registres fictifs (C01-435 à C01-438).
  it.each([
    ["Quels écarts viennent des huiles ?", "1 écart est encore ouvert. Le plus ancien date du 23/12/2026."],
    ["Combien d'écarts sur les frigos ce mois-ci ?", "Aucun écart de ce type n'est noté"],
    ["Quels écarts sur les températures ?", "Aucun écart de ce type n'est ouvert, sur 3 en tout."],
    ["Quels écarts traînent depuis plus d'un mois ?", "Aucun écart de ce type n'est ouvert"],
    ["Combien de temps en moyenne pour fermer un écart ?", "Aucun écart n'a été clos"],
    ["Quel frigo a eu le plus de relevés hors limites ?", "Aucune température n'a été relevée"],
    ["Combien d'étiquettes ce mois-ci ?", "Aucune étiquette imprimée"],
    ["Qui doit repasser sa formation hygiène ?", "Aucun salarié n'est enregistré"],
    ["D'où vient le poulet ?", "Aucune réception ni étiquette ne nomme « poulet »"],
  ])("%s", async (q, attendu) => {
    const b = await dire(q);
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain(attendu);
  });
  it("« qui » : le registre, et où lire le nom", async () => {
    expect((await dire("Qui a contrôlé la livraison de Marée ?")).aSavoir).toContain(
      "Le nom de la personne est dans l'historique, pas ici.",
    );
  });
  it("les conseils restent des conseils", async () => {
    for (const q of [
      "J'ai oublié un relevé hier, je fais comment ?",
      "Je peux jeter les plats témoins de quel jour ?",
      "Un client a été malade ?",
    ])
      expect((await dire(q)).sujet).toBe("definition");
  });
  it("un lot rappelé par le fournisseur est dit en premier, sans la suspicion de malades", async () => {
    const b = await dire("Quels lots sont rappelés ?");
    expect(b.texte).toMatch(/^1 rappel signalé par votre équipe est encore ouvert : ne servez pas ces produits\./);
    expect(b.points).toEqual(["Crème, lot L-T33, signalé le 23/12/2026."]);
    expect(b.liens![0]!.href).toContain("/haccp/actions-correctives");
  });
  it("les produits entamés dépassés et du jour, sans l'étiquette annulée", async () => {
    const b = await dire("Quels produits périment aujourd'hui ?");
    expect(b.tableau!.lignes).toEqual([
      ["Sauce tomate", "23/12/2026", "À jeter"],
      ["Crème liquide", "24/12/2026", "Dernier jour"],
    ]);
  });
  it("les écarts ouverts, avec leur origine", async () => {
    const b = await dire("Combien d'écarts sont ouverts ?");
    expect(b.texte).toBe("3 écarts sont encore ouverts. Le plus ancien date du 23/12/2026.");
    expect(b.tableau!.lignes).toHaveLength(3);
  });
  it("les livraisons refusées, celle de ce matin comprise", async () => {
    const b = await dire("Quelles livraisons ont été refusées ?");
    expect(b.texte).toContain("1 livraison refusée, 1 autre acceptée malgré un problème");
    expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Marée", "Primeur"]);
    expect(b.liens![0]!.href).toContain("/haccp/receptions");
  });
  it("les refus d'un seul fournisseur, et le dire quand il n'est dans aucune réception (C01-467)", async () => {
    const b = await dire("Les livraisons refusées de Marée ?");
    expect(b.texte).toContain("Marée : 1 livraison refusée");
    expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Marée"]);
    expect((await dire("Les livraisons refusées de Halles ?")).texte).toContain("Halles : aucune livraison refusée");
    const c = await dire("Les livraisons refusées de Dupont ?");
    expect(c.texte).toContain("Aucune réception de « dupont » n'est notée. Tous fournisseurs confondus : 1 livraison");
    for (const q of ["Quelles livraisons ont été refusées pour température ?", "Les livraisons refusées en décembre ?"])
      expect((await dire(q)).texte, q).not.toContain("Tous fournisseurs");
  });
  it("le motif connu d'une livraison, et un produit refusé qui n'est pas « accepté » (C01-399)", async () => {
    const [c] = await db
      .insert(schema.receptionControls)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        supplierName: "Crèmerie",
        decision: "accepte_reserve",
        conform: false,
        correctiveAction: "Refusé",
        receivedAt: new Date("2026-11-10T07:00:00Z"),
        recordedBy: A.userId,
      })
      .returning();
    await db.insert(schema.receptionControlLines).values({
      organizationId: A.ctx.organizationId,
      controlId: c!.id,
      position: 1,
      label: "Beurre doux",
      category: "laitier",
      temperature: "12",
      tempMax: "8",
      conform: false,
      note: "Refusé à la livraison (quantité reçue : 0)",
    });
    const b = await dire("Quelles livraisons ont été refusées le 10 novembre ?");
    expect(b.texte).toContain("Aucune livraison refusée, 1 autre avec un produit refusé :");
    const [ligne] = b.tableau!.lignes;
    expect(ligne![2]).toContain("Beurre doux (12 °C pour 8 °C au plus)");
    expect(ligne![3]).toBe("Produit refusé");
    const q = "Combien de réceptions le 10 novembre ?";
    const r = (await repondre({ ...A.ctx, role: "cuisine" }, q, vue, null, NOW)).blocs[0]!;
    expect(r.tableau!.lignes[0]![2]).toBe("1 produit");
  });
  it("la direction lit aussi les réceptions contrôlées, et non les seules commandes (C01-465)", async () => {
    const b = await dire("Quelles réceptions cette semaine ?");
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain("2 réceptions notées");
    expect((await dire("Combien de livraisons contrôlées cette semaine ?")).texte).toContain("2 réceptions notées");
    // Rien de noté ce jour-là : la question sur le contrôle le dit, au lieu des livraisons attendues.
    expect((await dire("Qui a fait la réception avant-hier ?")).texte).toContain("Aucune réception n'est notée");
    expect((await dire("Les réceptions à venir ?")).sujet).toBe("livraisons");
  });
  it("« quels rappels sont en cours ? » donne les produits à retirer (C01-458)", async () => {
    const b = await dire("Quels rappels sont en cours ?");
    expect(b.titre).toBe("Rappels de produits");
    expect(b.texte).toContain("encore ouvert");
  });
  it.each(["aujourd'hui", "ce matin", "ce soir"])(
    "combien de relevés %s : les températures (C01-449)",
    async (jour) => {
      const b = await dire(`Combien de relevés de température ${jour} ?`);
      expect(b.titre).toBe("Températures relevées");
      expect(b.texte).not.toContain("à faire");
    },
  );
  it("les étiquettes à identifier, au lieu des tâches du jour (C01-478)", async () => {
    await db.insert(schema.traceLabels).values({
      ...org(),
      productLabel: UNIDENTIFIED_TRACE_LABEL,
      usage: "reception",
      takenAt: new Date("2026-12-23T09:00:00Z"),
      recordedBy: A.userId,
    });
    const b = await dire("Combien d'étiquettes à identifier ?");
    expect(b.texte).toContain("1 étiquette à identifier");
    expect((await dire("Quelles étiquettes n'ont pas de lot ?")).titre).toBe("Étiquettes sans lot");
  });
  it("les contrôles restants comptent chaque appareil, comme sur le HACCP du jour (C01-474)", async () => {
    const r = await haccpNow(A.ctx, est, NOW);
    const b = await dire("Combien de contrôles il reste ?");
    expect(b.texte).toContain(`${controlsIn(r.tasks)} contrôle`);
  });
  it("le refroidissement en cours et le nettoyage qui reste", async () => {
    expect((await dire("Quels refroidissements sont en cours ?")).tableau!.lignes[0]![0]).toBe("Blanquette");
    expect((await dire("Le nettoyage est-il fait ?")).texte).toContain("Pas encore : 1 nettoyage reste à faire sur 1");
  });
  it("un nettoyage du mois fait il y a trois jours n'entre pas dans le total du jour", async () => {
    // L'accueil dit 0 sur 1 ; IA.LTAIR disait 1 sur 2, comme si l'autre était fait aujourd'hui (C01-597).
    const [plan] = await db
      .select()
      .from(schema.cleaningTasks)
      .where(eq(schema.cleaningTasks.organizationId, A.ctx.organizationId))
      .limit(1);
    await saveCleaningTask(A.ctx, null, { zoneId: plan!.zoneId, name: "Murs", frequency: "mois", method: null });
    const murs = (
      await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.organizationId, A.ctx.organizationId))
    ).find((t) => t.name === "Murs")!;
    await db.insert(schema.cleaningRecords).values({
      ...org(),
      taskId: murs.id,
      doneAt: new Date(NOW.getTime() - 3 * 86_400_000),
      recordedBy: A.userId,
    });
    try {
      expect((await dire("Le nettoyage est-il fait ?")).texte).toContain("1 nettoyage reste à faire sur 1");
    } finally {
      await db.update(schema.cleaningTasks).set({ archivedAt: NOW }).where(eq(schema.cleaningTasks.id, murs.id));
    }
  });
  it("à 1 h du matin, « aujourd'hui » reste la journée HACCP de la veille (C01-393)", async () => {
    const nuit = new Date("2026-12-25T00:30:00Z");
    const b = (await repondre(A.ctx, "Quelles livraisons ont été refusées aujourd'hui ?", vue, null, nuit)).blocs[0]!;
    expect(b.texte).toContain("1 livraison refusée");
    expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Marée"]);
    // À 4 h, la journée suivante commence.
    const matin = new Date("2026-12-25T03:30:00Z");
    const c = (await repondre(A.ctx, "Quelles livraisons ont été refusées aujourd'hui ?", vue, null, matin)).blocs[0]!;
    expect(c.texte).toContain("Aucune réception n'est notée");
  });
  describe("avec les droits d'un cuisinier, sans achats ni chiffres (tour 135)", () => {
    const cuisine = async (q: string) => (await repondre({ ...A.ctx, role: "cuisine" }, q, vue, null, NOW)).blocs[0]!;
    beforeAll(async () => {
      await db.insert(schema.labVisits).values({
        ...org(),
        visitOn: "2026-12-10",
        result: "non_conforme",
        recordedBy: A.userId,
      });
      await db
        .insert(schema.checklistTemplates)
        .values({ ...org(), name: "Ouverture cuisine", items: ["Gaz"], createdBy: A.userId });
    });
    it("les réceptions contrôlées, au lieu d'un refus", async () => {
      const b = await cuisine("Combien de réceptions cette semaine ?");
      expect(b.sujet).toBe("haccp");
      expect(b.texte).toContain("2 réceptions notées");
      expect(b.texte).toContain("La dernière : Marée");
    });
    it("les écarts à la place des alertes de ventes", async () => {
      expect((await cuisine("Il y a des alertes ?")).texte).toContain("3 écarts sont encore ouverts");
      expect((await dire("Il y a des alertes ?")).sujet).toBe("anomalies");
    });
    it.each([
      ["Quels produits je dois jeter ?", "à jeter"],
      ["Y a des trucs périmés dans la chambre froide ?", "à jeter"],
      ["Résultat de la dernière analyse labo", "Dernier prélèvement le 10/12/2026, non conforme"],
      ["La checklist d'ouverture est faite ?", "Ouverture cuisine : pas encore faite aujourd'hui."],
      ["La checklist de fermeture est faite ?", "Aucune liste n'a « fermeture » dans son nom"],
      ["Mes thermomètres sont étalonnés ?", "Aucun thermomètre"],
      ["Décongélations en cours", "Aucune décongélation en cours"],
      ["Combien d'étiquettes imprimées aujourd'hui ?", "Aucune étiquette imprimée"],
      ["Qu'est-ce qu'on a nettoyé hier ?", "Aucun nettoyage n'est noté"],
      ["Quels refroidissements ont été ratés ?", "Aucun refroidissement non conforme n'est noté depuis 30 jours"],
      ["C'est quand la DLC de la crème ?", "à utiliser avant le 24/12/2026"],
      ["Quelle DLC pour un tiramisu ?", "Je ne donne pas de durée"],
    ])("%s", async (q, attendu) => expect((await cuisine(q)).texte).toContain(attendu));
    it("la date d'un lot rappelé ne va pas sans l'avertissement (tour 136)", async () => {
      await db.insert(schema.haccpCorrectiveActions).values({
        ...org(),
        source: "rappel_fournisseur",
        title: "Rappel fournisseur : Saumon fumé (lot S-42)",
        dedupKey: `rappel_fournisseur:${est}:S-42`,
        detectedAt: new Date("2026-12-23T09:00:00Z"),
      });
      await db.insert(schema.traceLabels).values({
        ...org(),
        productLabel: "Saumon fumé",
        usage: "ouverture",
        dlc: "2026-12-30",
        lotNumber: "S-42",
        takenAt: new Date("2026-12-22T09:00:00Z"),
        recordedBy: A.userId,
      });
      expect((await cuisine("C'est quand la DLC du saumon ?")).points).toEqual([
        "Lot rappelé par le fournisseur : S-42. Ne l'utilisez pas, mettez-le à part.",
      ]);
      expect((await cuisine("C'est quand la DLC de la crème ?")).points).toBeUndefined();
    });
    it("l'appli HACCP propose neuf questions, toutes avec une réponse (tour 136)", async () => {
      const ctx = { ...A.ctx, role: "cuisine" as const };
      const xs = exemples(ctx, vue.view, 9, "haccp");
      expect(xs).toHaveLength(9);
      expect(xs[0]!.question).toBe("Que reste-t-il à faire en HACCP aujourd'hui ?");
      for (const { question } of xs)
        expect(["haccp", "a_faire"], question).toContain(
          (await repondre(ctx, question, vue, null, NOW)).blocs[0]!.sujet,
        );
      expect(exemples(ctx, vue.view, 9)).toHaveLength(2);
      expect((await cuisine(indiceQuestion(ctx, vue.view, "haccp"))).sujet).toBe("haccp");
      expect(indiceQuestion(ctx, vue.view)).toBe("Votre question");
    });
    it("« et mercredi ? » reste sur les réceptions, plusieurs fois de suite (tour 137)", async () => {
      const ctx = { ...A.ctx, role: "cuisine" as const };
      const un = await repondre(ctx, "Quelles réceptions aujourd'hui ?", vue, null, NOW);
      const deux = await repondre(ctx, "et mercredi ?", vue, un.contexte, NOW);
      const trois = await repondre(ctx, "et dimanche ?", vue, deux.contexte, NOW);
      expect([un, deux, trois].map((r) => r.blocs[0]!.tableau!.lignes[0]![0])).toEqual(["Marée", "Halles", "Primeur"]);
    });
    it("les contrôles de plats, sans les refroidissements ni les annulés (tour 139)", async () => {
      const plat = (productLabel: string, kind: string, conform: boolean, cancelledAt: Date | null = null) => ({
        ...org(),
        productLabel,
        kind,
        conform,
        startAt: new Date("2026-12-24T09:30:00Z"),
        startTemp: "58.0",
        status: "termine",
        correctiveAction: conform ? null : "Remis en cuisson",
        recordedBy: A.userId,
        cancelledAt,
        cancelledBy: cancelledAt ? A.userId : null,
        cancelReason: cancelledAt ? "Erreur" : null,
      });
      await db
        .insert(schema.productTemperatures)
        .values([plat("Poulet rôti", "coeur_chaud", false), plat("Annulé", "coeur_chaud", true, NOW)]);
      const b = await cuisine("les contrôles de plats d'aujourd'hui");
      expect(b.texte).toContain("1 contrôle noté");
      expect(b.texte).toContain("dont 1 non conforme");
      expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Poulet rôti"]);
    });
    it("« qui a livré ce matin » et « ya des ecart » ne sont plus refusés", async () => {
      expect((await cuisine("qui a livré ce matin")).texte).toContain("La dernière : Marée");
      expect((await cuisine("ya des ecart")).titre).toBe("Écarts à traiter");
    });
    it("une étiquette annulée n'est jamais donnée", async () => {
      expect((await cuisine("C'est quand la DLC du lait annulé ?")).texte).toContain(
        "Aucune étiquette des 90 derniers jours",
      );
    });
  });
  it("le produit et la fréquence écrits au plan de nettoyage (C01-494)", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Pâtisserie" });
    await saveCleaningTask(A.ctx, null, {
      zoneId: zone.id,
      name: "Laminoir",
      frequency: "semaine",
      method: "Dégraissant alimentaire, rinçage",
    } as never);
    const b = await dire("Avec quel produit nettoyer le laminoir ?");
    expect(b.titre).toBe("Plan de nettoyage : laminoir");
    expect(b.texte).toContain("chaque semaine. Produit et méthode : Dégraissant alimentaire, rinçage.");
  });
  it("la durée d'une panne de froid vient des relevés, par appareil (C01-484)", async () => {
    const armoire = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Armoire dessert",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    } as never);
    const relever = async (temperature: string, conform: boolean, readAt: string) =>
      (
        await db
          .insert(schema.temperatureReadings)
          .values({
            ...org(),
            equipmentId: armoire.id,
            temperature,
            conform,
            correctiveAction: conform ? null : "Produits déplacés",
            tempMin: "0",
            tempMax: "4",
            readAt: new Date(readAt),
            recordedBy: A.userId,
          })
          .returning()
      )[0]!;
    await relever("3", true, "2026-12-24T05:00:00Z");
    const chaud = await relever("9", false, "2026-12-24T07:00:00Z");
    await relever("3", true, "2026-12-24T09:30:00Z");
    await db.insert(schema.haccpCorrectiveActions).values({
      ...org(),
      source: "releve_hors_plage",
      sourceId: chaud.id,
      title: "Armoire dessert : 9 °C (plage 0 à 4 °C)",
      detectedAt: chaud.readAt,
      createdBy: A.userId,
    });
    const b = await dire("Combien de temps l'armoire dessert est restée trop chaude ?");
    expect(b.titre).toBe("Durée hors plage");
    expect(b.texte).toContain("Armoire dessert");
    expect(b.texte).toContain("2 h");
    expect((await dire("Depuis quand la vitrine est trop chaude ?")).texte).toContain("Aucun écart");
  });
  describe("dates, analyses, personnel et sondes (C01-404 à 408)", () => {
    beforeAll(async () => {
      const { ouverture, fermeture } = {
        ouverture: await saveChecklistTemplate(A.ctx, null, liste("Ouverture bar")),
        fermeture: await saveChecklistTemplate(A.ctx, null, liste("Fermeture cuisine")),
      };
      await db
        .update(schema.checklistTemplates)
        .set({ createdAt: new Date("2026-12-01T08:00:00Z") })
        .where(inArray(schema.checklistTemplates.id, [ouverture.id, fermeture.id]));
      await db.insert(schema.checklistRuns).values({
        ...org(),
        templateId: ouverture.id,
        templateName: "Ouverture bar",
        answers: [{ label: "Plan propre", answer: "oui", comment: null }],
        yesCount: 1,
        noCount: 0,
        naCount: 0,
        doneAt: new Date("2026-12-23T08:00:00Z"),
        recordedBy: A.userId,
      });
      const salarie = (firstName: string) =>
        createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName, birthName: "Fictif" });
      const l = await salarie("Lina");
      await salarie("Marc");
      await addHygieneProof(A.ctx, { establishmentId: est, employeeId: l.id, doneOn: "2025-03-10" }, null);
      const frigo = await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Frigo essai",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
      } as never);
      const { sensor } = await createSensor(A.ctx, { equipmentId: frigo.id, name: "Sonde essai" });
      await db
        .update(schema.temperatureSensors)
        .set({ createdAt: new Date("2026-12-01T08:00:00Z"), lastSeenAt: new Date("2026-12-20T08:00:00Z") })
        .where(eq(schema.temperatureSensors.id, sensor.id));
      await db.insert(schema.labVisits).values([
        { ...org(), visitOn: "2026-11-12", result: "non_conforme", recordedBy: A.userId },
        { ...org(), visitOn: "2026-12-15", result: "conforme", recordedBy: A.userId },
      ]);
    });
    const liste = (name: string) => ({ establishmentId: est, name, items: ["Plan propre"] });

    it("la liste d'hier, et non celle d'aujourd'hui", async () => {
      const b = await dire("La checklist d'hier a été faite ?");
      expect(b.texte).toContain("1 liste remplie");
      expect(b.texte).toContain("Fermeture cuisine");
      expect(b.tableau!.lignes).toEqual([["Ouverture bar", expect.stringContaining("23/12/2026"), "Conforme"]]);
      expect((await dire("La checklist de fermeture d'hier a été faite ?")).texte).toMatch(/^Aucune liste remplie/);
    });
    it("les analyses du mois demandé", async () => {
      const b = await dire("Résultats des analyses de novembre");
      expect(b.texte).toContain("1 prélèvement noté");
      expect(b.tableau!.lignes).toEqual([["12/11/2026", "Non conforme"]]);
      expect((await dire("Résultat de la dernière analyse labo")).texte).toContain("15/12/2026, conforme");
    });
    it("qui est formé, et qui n'a pas signé", async () => {
      const b = await dire("Qui est formé à l'hygiène ?");
      expect(b.texte).toContain("1 personne formée à l'hygiène sur 2.");
      expect(b.tableau!.lignes).toEqual([["Lina Fictif", "10/03/2025", "Attestation manquante", "À jour"]]);
      const s = await dire("Qui n'a pas signé les règles d'hygiène ?");
      expect(s.tableau!.lignes.map((x) => x[0])).toEqual(["Lina Fictif", "Marc Fictif"]);
    });
    it("une sonde muette, au lieu des ventes d'un plat « sondes »", async () => {
      const b = await dire("Les sondes marchent ?");
      expect(b.sujet).toBe("haccp");
      expect(b.texte).toBe("1 sonde n'envoie plus de mesure, sur 1.");
    });
    it("prêt pour un contrôle : la visite blanche, pas les seules tâches du jour (C01-410)", async () => {
      const b = await dire("Suis-je prêt pour un contrôle sanitaire ?");
      expect(b.titre).toBe("Prêt pour un contrôle");
      expect(b.texte).toMatch(/^À corriger d'urgence\. \d+ points à reprendre/);
      expect(b.liens![0]!.href).toContain("/haccp/visite-blanche");
    });
    it("le plan de maîtrise sanitaire : validé ou non, et ce qui manque (C01-409)", async () => {
      const b = await dire("Le PMS est validé ?");
      expect(b.texte).toMatch(/^Pas encore validé ; \d+ parties? à compléter\.$/);
      expect(b.tableau!.lignes.length).toBeGreaterThan(0);
    });
    it("un lot est cherché dans les registres (C01-411)", async () => {
      await db.insert(schema.traceLabels).values({
        ...org(),
        productLabel: "Mozzarella",
        usage: "reception",
        lotNumber: "MZ-7741",
        dlc: "2026-12-30",
        takenAt: new Date("2026-12-23T09:00:00Z"),
        recordedBy: A.userId,
      });
      const b = await dire("Où est le lot MZ-7741 ?");
      expect(b.tableau!.lignes).toEqual([
        ["Mozzarella", "MZ-7741", "Étiquette", "Le 23/12/2026, à utiliser avant le 30/12/2026"],
      ]);
      expect(b.liens![0]!.href).toBe("/haccp/tracabilite/lot?q=MZ-7741");
      expect((await dire("Où est le lot ZZ-9999 ?")).texte).toContain("Aucun registre ne porte le lot « ZZ-9999 »");
    });
    it("après minuit, un décongelé de la veille n'est plus valable, comme sur la page", async () => {
      await printKitchenLabel(
        A.ctx,
        { establishmentId: est, kind: "decongelation", productLabel: "Crevettes", days: "1" } as never,
        new Date("2026-12-22T10:00:00Z"),
      );
      const a = async (at: string) =>
        (await repondre(A.ctx, "Quelles décongélations sont en cours ?", vue, null, new Date(at))).blocs[0]!.texte;
      expect(await a("2026-12-23T20:00:00Z")).toContain("1 produit décongelé");
      expect(await a("2026-12-24T00:30:00Z")).toContain("Aucune décongélation");
    });
  });
  describe("un produit, un fournisseur, un poste, une personne ou un contrat nommé (C01-412 à 418)", () => {
    beforeAll(async () => {
      await db.insert(schema.haccpCorrectiveActions).values({
        ...org(),
        source: "huile",
        title: "Huile changée",
        dedupKey: "huile:clos",
        detectedAt: new Date("2026-12-10T09:00:00Z"),
        closedAt: new Date("2026-12-22T09:00:00Z"),
        closedBy: A.userId,
        actionTaken: "Huile changée",
      });
      await db.insert(schema.traceLabels).values({
        ...org(),
        productLabel: "Mozzarella",
        usage: "reception",
        supplierName: "Halles",
        dlc: "2026-12-30",
        takenAt: new Date("2026-12-23T10:00:00Z"),
        recordedBy: A.userId,
      });
      const contratFictif = (providerName: string, contactPhone: string, endsOn: string) => ({
        establishmentId: est,
        providerName,
        contactPhone,
        startsOn: "2026-01-01",
        endsOn,
        visitsPerYear: "4",
      });
      await saveContract(A.ctx, null, {
        ...contratFictif("Anti Fictif", "0102030405", "2027-01-31"),
        certibiocideNumber: "CB-1234",
      } as never);
      await saveLabContract(A.ctx, null, contratFictif("Labo Fictif", "0102030406", "2027-02-28") as never);
    });

    it("les écarts clos à leur date de clôture, et le plus ancien encore ouvert (C01-412)", async () => {
      const b = await dire("Les écarts clos cette semaine");
      expect(b.texte).toMatch(/^1 écart clos/);
      expect(b.tableau!.lignes).toEqual([["Huile changée", expect.any(String), "10/12/2026", "22/12/2026"]]);
      expect((await dire("Combien de temps en moyenne pour fermer un écart ?")).texte).toMatch(
        /En moyenne, 1[12] jours entre le constat et la clôture\./,
      );
      expect((await dire("Quel est l'écart le plus ancien ?")).texte).toContain("Le plus ancien date du 23/12/2026");
      expect((await dire("Combien d'écarts ce mois-ci ?")).titre).toBe("Écarts notés");
    });
    it("la durée d'un refroidissement, le certibiocide, les dates de la semaine (C01-430, 433, 434)", async () => {
      await db.insert(schema.productTemperatures).values({
        ...org(),
        productLabel: "Velouté",
        kind: "refroidissement",
        conform: true,
        startAt: new Date("2026-12-23T13:00:00Z"),
        endAt: new Date("2026-12-23T14:35:00Z"),
        startTemp: "70.0",
        endTemp: "8.0",
        status: "termine",
        recordedBy: A.userId,
      });
      await db.insert(schema.traceLabels).values({
        ...org(),
        productLabel: "Coulis",
        usage: "ouverture",
        dlc: "2026-12-27",
        takenAt: new Date("2026-12-23T10:00:00Z"),
        recordedBy: A.userId,
      });
      expect((await dire("Combien de temps a mis le velouté à refroidir ?")).texte).toContain("terminé en 1 h 35");
      expect((await dire("Quel est le numéro de certibiocide ?")).texte).toContain("certibiocide CB-1234");
      const b = await dire("Quels produits périment cette semaine ?");
      expect(b.texte).toContain("1 produit de plus jusqu'au 27/12/2026");
      expect(b.tableau!.lignes.at(-1)).toEqual(["Coulis", "27/12/2026", "Plus tard"]);
    });
    it("ce qui reste à relever, et non la valeur du stock (C01-413)", async () => {
      const b = await dire("Qu'est-ce qui reste à relever ?");
      expect(b.sujet).toBe("haccp");
      expect(b.titre).toBe("Relevés de température aujourd'hui");
    });
    it("les refroidissements d'un jour, ou ceux d'un seul plat (C01-414)", async () => {
      expect((await dire("Les plats refroidis hier")).titre).toBe("Refroidissements");
      const b = (await repondre(A.ctx, "La blanquette a refroidi ?", vue, null, new Date())).blocs[0]!;
      expect(b.texte).toMatch(/^Blanquette : refroidissement encore en cours/);
    });
    it("le fournisseur d'un produit et les réceptions d'un fournisseur (C01-415)", async () => {
      for (const q of ["Quel fournisseur a livré la mozzarella ?", "On a reçu la mozzarella quand ?"])
        expect((await dire(q)).texte).toContain("Mozzarella : Halles, étiquette faite le 23/12/2026");
      const b = await dire("La dernière livraison de Halles");
      expect(b.texte).toContain("La dernière : Halles, le 23/12/2026");
      expect((await dire("Quelle température avait la livraison de Marée ?")).texte).toContain(
        "aucune température n'est notée",
      );
      // Un produit jamais noté suit son chemin habituel : rien n'est inventé.
      expect((await dire("Quel fournisseur a livré le caviar ?")).titre).not.toBe("Fournisseur de ce produit");
    });
    it("les réceptions d'un produit ou d'une famille, et la congélation sans registre (C01-500, C01-502)", async () => {
      const lait = await dire("Les dernières réceptions de beurre");
      expect(lait.titre).toBe("Réceptions : beurre");
      expect(lait.texte).toMatch(/^1 réception notée/);
      expect((await dire("La livraison de volaille était à quelle température ?")).texte).toMatch(
        /^Aucune réception de volaille n'est notée/,
      );
      for (const q of ["Qu'est-ce qu'on a congelé ?", "On a congelé quoi hier ?"])
        expect((await dire(q)).titre).toBe("Produits congelés sur place");
      expect((await dire("Quel jour on a eu le plus d'écarts ?")).titre).toBe("Écarts par jour");
      expect((await dire("Combien de lots avons-nous ?")).titre).toBe("Vos lots");
    });
    it("la viande hachée est de la viande, et un nom jamais reçu est dit (C01-540)", async () => {
      expect((await dire("Les réceptions de Metro")).texte).toMatch(/^Aucune réception ne nomme « metro »/);
      expect((await dire("Les réceptions de saumon fumé")).texte).toMatch(/^Aucune réception ne nomme « saumon fume »/);
      const [controle] = await db
        .insert(schema.receptionControls)
        .values({
          ...org(),
          supplierName: "Boucherie",
          decision: "accepte",
          conform: true,
          receivedAt: new Date("2026-10-12T07:00:00Z"),
          recordedBy: A.userId,
        })
        .returning();
      await db.insert(schema.receptionControlLines).values({
        organizationId: controle!.organizationId,
        controlId: controle!.id,
        position: 0,
        label: "Bœuf haché 15 %",
        category: "viande_hachee",
        temperature: "1.5",
        conform: true,
      });
      for (const q of ["Les réceptions de viande en octobre", "Les réceptions de viande hachée en octobre"])
        expect((await dire(q)).texte).toMatch(/^1 réception notée.*La dernière : Boucherie/);
      // Une réception sans ligne de produit peut contenir ce qu'on cherche : « aucune » ne se dit pas sans réserve.
      await db.insert(schema.receptionControls).values({
        ...org(),
        establishmentId: controle!.establishmentId,
        supplierName: "Grossiste Fictif",
        decision: "accepte",
        conform: true,
        receivedAt: new Date("2026-10-13T07:00:00Z"),
        recordedBy: A.userId,
      });
      expect((await dire("Les réceptions de volaille en octobre")).texte).toMatch(
        /^Aucune réception de volaille.*Une réception de ces dates ne précise pas ses produits : Grossiste Fictif/,
      );
      expect((await dire("Les réceptions de viande en octobre")).aSavoir?.join(" ")).toContain("Grossiste Fictif");
      // Le contrôle rapide ne note qu'une ligne pour tout le frais ; une livraison d'épicerie n'a pas de volaille.
      const rapide = (supplierName: string, goods: string[]) => ({
        ...org(),
        supplierName,
        goods,
        decision: "accepte",
        conform: true,
        receivedAt: new Date("2026-10-14T07:00:00Z"),
        recordedBy: A.userId,
      });
      const [frais] = await db
        .insert(schema.receptionControls)
        .values([rapide("Halle Fictive", ["frais"]), rapide("Épicerie Fictive", ["sec"])])
        .returning();
      await db.insert(schema.receptionControlLines).values({
        organizationId: frais!.organizationId,
        controlId: frais!.id,
        position: 0,
        label: "Produits frais de la livraison",
        category: "frais_global",
        temperature: "3",
        conform: true,
      });
      const volaille = (await dire("Les réceptions de volaille en octobre")).texte;
      expect(volaille).toContain("2 réceptions de ces dates ne précisent pas leurs produits");
      expect(volaille).toContain("Halle Fictive");
      expect(volaille).not.toContain("Épicerie Fictive");
      expect((await dire("Les réceptions de surgelés en octobre")).texte).toContain("Une réception de ces dates");
    });
    it("la fin et le contact d'un contrat (C01-416)", async () => {
      expect((await dire("Le contrat du labo se termine quand ?")).texte).toBe(
        "Labo Fictif : contrat jusqu'au 28/02/2027, contact 01 02 03 04 06.",
      );
      expect((await dire("Le contrat nuisibles se termine quand ?")).texte).toContain("31/01/2027");
      expect((await dire("Quel est le numéro du labo ?")).texte).toContain("01 02 03 04 06");
    });
    it("la formation et la signature d'une seule personne (C01-417)", async () => {
      expect((await dire("Lina est formée à l'hygiène ?")).texte).toBe(
        "Lina Fictif : formation à l'hygiène notée le 10/03/2025, attestation manquante.",
      );
      expect((await dire("Marc a une attestation d'hygiène ?")).texte).toContain("aucune formation");
      expect((await dire("Lina a signé les règles d'hygiène ?")).texte).toContain("n'a pas encore signé");
      // Sans nom, la réponse porte toujours sur toute l'équipe.
      expect((await dire("Qui est formé à l'hygiène ?")).texte).toContain("sur 2");
    });
    it("le nettoyage d'un seul poste (C01-418)", async () => {
      expect((await dire("Le nettoyage du plan de travail est fait ?")).texte).toMatch(/^Non, .*Plan de travail/);
    });
  });
  it("la même question sur un autre nom, puis son lot et sa date (C01-422)", async () => {
    await db.insert(schema.traceLabels).values({
      ...org(),
      productLabel: "Cabillaud",
      usage: "reception",
      supplierName: "Marée",
      lotNumber: "SA-120",
      dlc: "2026-12-22",
      takenAt: new Date("2026-12-20T09:00:00Z"),
      recordedBy: A.userId,
    });
    const suite = async (questions: string[]) => {
      let r = await repondre(A.ctx, questions[0]!, vue, null, NOW);
      for (const q of questions.slice(1)) r = await repondre(A.ctx, q, vue, r.contexte, NOW);
      return r.blocs[0]!.texte;
    };
    const cabillaud = ["Quel fournisseur a livré la mozzarella ?", "et le cabillaud ?"];
    expect(await suite(cabillaud)).toContain("Cabillaud : Marée");
    expect(await suite([...cabillaud, "et son lot ?"])).toContain("lot SA-120");
    expect(await suite(["Lina est formée à l'hygiène ?", "et Marc ?"])).toContain("Marc Fictif : aucune formation");
    expect(await suite(["Le contrat du labo se termine quand ?", "et celui des nuisibles ?"])).toContain("Anti Fictif");
    expect(await suite(["La dernière livraison de Halles", "et Marée ?"])).toContain("La dernière : Marée");
    expect(await suite(["Les écarts clos cette semaine", "et le mois dernier ?"])).toContain(
      "Aucun écart n'a été clos",
    );
    // Une date dépassée est dite avant tout, au lieu des paiements en « liquide » (C01-423).
    expect((await dire("Je peux servir le cabillaud ?")).texte).toContain(
      "date dépassée depuis le 22/12/2026, ne l'utilisez pas",
    );
    expect((await dire("Je peux servir la crème liquide ?")).texte).toContain("à utiliser avant le 24/12/2026");
  });
  it("un registre relu sur un mois ou pour un seul nom (C01-541 à C01-544)", async () => {
    const [poste] = await db
      .select()
      .from(schema.cleaningTasks)
      .where(eq(schema.cleaningTasks.organizationId, A.ctx.organizationId));
    // Dates d'août : aucune autre question de ce fichier ne porte sur ce mois.
    await db.insert(schema.cleaningRecords).values({
      ...org(),
      taskId: poste!.id,
      doneAt: new Date("2026-08-12T09:00:00Z"),
      recordedBy: A.userId,
    });
    await db
      .insert(schema.pestControlVisits)
      .values({ ...org(), visitOn: "2026-08-05", kind: "curatif", recordedBy: A.userId });
    expect((await dire("Les nettoyages du plan de travail en août")).texte).toMatch(/^1 nettoyage noté/);
    expect((await dire("Les nettoyages du plan de travail en septembre")).texte).toMatch(/^Aucun nettoyage/);
    const absent = await dire("Les nettoyages du four à pizza");
    expect(absent.texte).toContain("Aucun nettoyage n'est noté pour « four a pizza »");
    expect(absent.aSavoir?.[0]).toContain("Un nom écrit autrement");
    const visites = await dire("Les passages nuisibles d'août");
    expect(visites.texte).toMatch(/^1 passage noté/);
    expect(visites.tableau!.lignes[0]![1]).toBe("Intervention ponctuelle");
    expect((await dire("Les contrôles d'huile en août")).texte).toMatch(/^Aucun contrôle d'huile n'est noté/);
    expect((await dire("Les décongélations de crevettes")).texte).toMatch(/^1 décongélation étiquetée/);
    expect((await dire("Les décongélations d'août")).texte).toMatch(/^Aucune décongélation/);
    expect((await dire("Les étiquettes de tiramisu en août")).texte).toContain("pour « tiramisu »");
    // Le refroidissement de ce fichier est daté du jour réel : la question est donc posée ce jour-là.
    const froid = await repondre(A.ctx, "Les refroidissements de blanquette", vue, null, new Date());
    expect(froid.blocs[0]!.texte).toMatch(/^1 refroidissement noté/);
    expect((await dire("Les écarts du frigo cuisine")).texte).toMatch(/^Aucun écart n'est noté/);
  });
  it("les œufs ne sont pas du bœuf : l'étiquette d'un autre produit n'est jamais donnée (C01-545)", async () => {
    await db.insert(schema.traceLabels).values({
      ...org(),
      productLabel: "Bœuf bourguignon",
      usage: "reception",
      dlc: "2026-12-21",
      takenAt: new Date("2026-12-19T09:00:00Z"),
      recordedBy: A.userId,
    });
    for (const q of ["Les œufs sont périmés", "C'est quoi la DLC des œufs ?"])
      expect(JSON.stringify(await dire(q)), q).not.toContain("bourguignon");
    expect((await dire("La DLC du bœuf ?")).texte).toContain("Bœuf bourguignon");
  });
  it("les heures de relevé réglées et les nettoyages de demain (C01-547)", async () => {
    expect((await dire("À quelle heure on relève les températures ?")).texte).toContain("Aucune heure de relevé");
    await db.insert(schema.haccpDaySettings).values({ ...org(), readingTimes: ["09:00", "17:30"] });
    const h = await dire("À quelle heure on relève les températures ?");
    expect(h.texte).toBe("Relevés de température prévus à : 09 h 00, 17 h 30.");
    expect(h.liens![0]!.href).toContain("/haccp/heures");
    // Le poste est créé le jour réel de l'essai : la question est posée ce jour-là.
    const demain = (await repondre(A.ctx, "Le plan de nettoyage de demain", vue, null, new Date())).blocs[0]!;
    expect(demain.texte).toMatch(/^\d nettoyages? à faire demain, le /);
    expect(demain.tableau!.lignes.map((l) => l[0])).toContain("Plan de travail");
    expect((await dire("Exporter les températures")).liens![0]!.href).toContain("/haccp/historique");
  });
  it("une année entière est comptée en entier, au-delà de 5 000 lignes (C01-549)", async () => {
    const [poste] = await db
      .select()
      .from(schema.cleaningTasks)
      .where(eq(schema.cleaningTasks.organizationId, A.ctx.organizationId));
    // Le plus ancien nettoyage de 2024 porte sur l'autre poste : il tombait hors des 5 000 lignes lues.
    const [ancien] = await db
      .insert(schema.cleaningTasks)
      .values({ ...poste!, id: undefined, name: "Trancheuse" })
      .returning();
    const ligne = (taskId: string, at: number) => ({
      ...org(),
      taskId,
      doneAt: new Date(at),
      recordedBy: A.userId,
    });
    const debut = Date.parse("2024-02-01T10:00:00Z");
    await db.insert(schema.cleaningRecords).values(ligne(ancien!.id, debut - 3_600_000));
    for (let lot = 0; lot < 3; lot++)
      await db
        .insert(schema.cleaningRecords)
        .values(Array.from({ length: 1700 }, (_, i) => ligne(poste!.id, debut + (lot * 1700 + i) * 60_000)));
    expect((await dire("Combien de nettoyages en 2024 ?")).texte.replace(/\s/g, " ")).toMatch(
      /^5 101 nettoyages notés/,
    );
    expect((await dire("Les nettoyages de la trancheuse en 2024")).texte).toMatch(/^1 nettoyage noté/);
    // Une date en plusieurs mots n'est pas le nom d'un poste (C01-554).
    expect((await dire("Les nettoyages du 1er février 2024")).texte).toMatch(/^1\s021 nettoyages notés/);
    expect((await dire("Les nettoyages de janvier 2024 à mars 2024")).texte.replace(/\s/g, " ")).toMatch(
      /^5 101 nettoyages/,
    );
  });
  it("la traçabilité, les listes et les thermomètres d'un mois passé (C01-557, C01-558)", async () => {
    const vide = "Les vérifications de thermomètres de mars 2024";
    expect((await dire(vide)).texte).toBe("Aucune vérification n'est notée : mars 2024.");
    const [modele] = await db
      .select()
      .from(schema.checklistTemplates)
      .where(eq(schema.checklistTemplates.organizationId, A.ctx.organizationId));
    const passage = (jour: string, noCount: number) => ({
      ...org(),
      templateId: modele!.id,
      templateName: modele!.name,
      answers: [{ label: "Plan propre", answer: noCount ? ("non" as const) : ("oui" as const), comment: null }],
      yesCount: noCount ? 0 : 1,
      noCount,
      naCount: 0,
      doneAt: new Date(`${jour}T09:00:00Z`),
      recordedBy: A.userId,
    });
    await db.insert(schema.checklistRuns).values([passage("2024-03-04", 0), passage("2024-03-05", 1)]);
    expect((await dire("Les listes de contrôle de mars 2024")).texte).toMatch(
      /^2 listes remplies : mars 2024, dont 1 avec un point non conforme\./,
    );
    await db.insert(schema.traceLabels).values({
      ...org(),
      productLabel: "Saumon fictif",
      usage: "reception",
      takenAt: new Date("2024-03-05T09:00:00Z"),
      recordedBy: A.userId,
    });
    const traces = await dire("La traçabilité de mars 2024");
    expect(traces.texte).toBe("1 produit tracé : mars 2024.");
    expect(traces.tableau?.lignes[0]).toContain("Donnée manquante");
    // Tour 152 : seulement les listes en défaut quand elles sont demandées.
    const defaut = await dire("Les checklists non conformes de mars 2024");
    expect(defaut.texte).toMatch(/^2 listes remplies/);
    expect(defaut.tableau?.lignes).toHaveLength(1);
  });

  it("une date impossible ou à venir est dite, jamais remplacée (C01-562)", async () => {
    expect((await dire("Les écarts du 31 novembre")).texte).toBe("Le 31 novembre n'existe pas : vérifiez la date.");
    expect((await dire("Les nettoyages du 30 février")).texte).toContain("n'existe pas");
    expect((await dire("Les relevés de l'année prochaine")).titre).toBe("Période à venir");
    expect((await dire("Les nettoyages d'après-demain")).titre).toBe("Nettoyages d'après-demain");
  });

  it("le jour où l'on reçoit le plus de livraisons vient des réceptions (C01-563)", async () => {
    const r = await dire("Quel jour on reçoit le plus de livraisons ?");
    expect(r.titre).toMatch(/^Réceptions/);
    expect(r.sources).toEqual(["HACCP › réceptions"]);
  });
  it("les écarts d'une origine ne donnent pas ceux des autres (C01-564)", async () => {
    const tous = (await dire("Les écarts de l'année")).tableau?.lignes ?? [];
    const lignes = (await dire("Les écarts de réception de cette année")).tableau?.lignes ?? [];
    expect(lignes.every((l) => l[1] === "Livraison non conforme")).toBe(true);
    expect(lignes.length).toBeLessThanOrEqual(tous.length);
    expect((await dire("Y a-t-il une panne de sonde ?")).titre).toBe("Sondes connectées");
  });

  it("rien d'un autre restaurant", async () => {
    const B = await makeTenant("Voisin");
    const co = await createCompany(B.ctx, { legalName: "Voisin SAS" });
    await createEstablishment(B.ctx, { companyId: co.id, name: "Voisin" });
    expect((await dire("Combien d'écarts sont ouverts ?", B)).texte).toContain("Aucun écart");
    expect((await dire("C'est quand la DLC de la crème ?", B)).texte).toContain("Aucune étiquette");
    expect((await dire("Résultat de la dernière analyse labo", B)).texte).toContain("Aucun contrat");
    expect((await dire("Quels lots sont rappelés ?", B)).texte).not.toContain("signalé");
  });
});

import { describe, expect, it } from "vitest";
import { INTENTIONS, lireQuestion } from "@/lib/ialtair/intentions";
import { phrasesConnues, ressemblance } from "@/lib/ialtair/ressemblance";

/**
 * Lot témoin du 24/12/2026 : écrit avant la mesure, jamais ajouté aux phrases connues (il mesure la compréhension de
 * questions nouvelles). Première lecture : 51 sur 59, contre 41 avec les règles seules. Ne pas le recopier dans `phrases.ts`.
 */
const TEMOIN: readonly (readonly [string, string])[] = [
  ["le total de samedi dernier s'il te plaît", "ca"],
  ["depuis l'ouverture on a fait combien", "ca"],
  ["les ventes ont chuté cette semaine ?", "ca|anomalies"],
  ["compare ce lundi au lundi d'avant", "ca"],
  ["chiffre du 24 au soir", "ca|prevision_ca"],
  ["combien de fois on a dépassé 3000 euros", "ca|ventes_detail"],
  ["combien de gens à midi aujourd'hui", "couverts"],
  ["le panier moyen par table", "couverts"],
  ["on a refusé du monde hier ?", "couverts"],
  ["à partir de quelle heure on ne fait plus rien", "ventes_detail"],
  ["le mercredi est-il rentable", "ventes_detail"],
  ["la vente à emporter progresse ?", "ventes_detail"],
  ["les cafés représentent quelle part", "ventes_detail|meilleures_ventes"],
  ["les trois plats les plus commandés", "meilleures_ventes"],
  ["nos formules se vendent-elles", "meilleures_ventes|plats"],
  ["quel dessert abandonner", "plats|meilleures_ventes"],
  ["tva du mois d'octobre à déclarer", "tva"],
  ["montant payé en tickets resto", "paiements"],
  ["résume-moi cette année", "compte_rendu"],
  ["donne-moi l'essentiel sur hier", "compte_rendu|ca"],
  ["rien de grave dans les comptes ?", "anomalies"],
  ["une dépense inhabituelle ?", "anomalies"],
  ["trois conseils pour augmenter mon bénéfice", "rentabilite"],
  ["par quoi commencer pour réduire les frais", "rentabilite"],
  ["noël va rapporter combien", "prevision_ca"],
  ["demain soir on sera complet ?", "prevision_ca|couverts"],
  ["à quel point suis-je loin du budget", "objectif"],
  ["objectif raté ou pas", "objectif"],
  ["combien d'additions pour payer le loyer", "seuil"],
  ["mes employés me coûtent-ils trop", "personnel"],
  ["coût total des salaires chargés", "personnel"],
  ["combien d'heures a fait l'équipe la semaine dernière", "personnel"],
  ["les ingrédients prennent quelle part du ca", "matiere"],
  ["personnel et nourriture ça fait quel total", "prime_cost"],
  ["combien me reste après les achats de nourriture", "marge"],
  ["est-ce qu'on a perdu de l'argent en novembre", "resultat"],
  ["mon bénéfice depuis janvier", "resultat"],
  ["combien je dépense en assurance", "charges"],
  ["la facture d'eau du trimestre", "charges"],
  ["le compte est-il dans le rouge", "tresorerie|resultat"],
  ["solde de ce matin", "tresorerie"],
  ["combien de factures traînent", "a_payer"],
  ["je dois payer qui en premier", "a_payer"],
  ["est-ce que mes fournisseurs m'ont augmenté", "hausses"],
  ["les produits qui ont le plus grimpé", "hausses"],
  ["quelle livraison est prévue lundi", "livraisons"],
  ["tout a été livré ce matin ?", "livraisons"],
  ["un remboursement de fournisseur traîne ?", "avoirs"],
  ["il reste combien de poulet", "stock"],
  ["ma cave vaut combien", "stock"],
  ["le prix de la crème chez metro", "prix_produit"],
  ["combien d'euros de poisson ce mois", "achats"],
  ["la pizza du chef est-elle rentable", "plats"],
  ["faut-il plus de monde vendredi", "planning_propose"],
  ["qui ferme samedi soir", "equipe_jour"],
  ["qui est en repos demain", "absences|equipe_jour"],
  ["le plan de nettoyage est respecté ?", "haccp"],
  ["notre réputation sur internet", "avis"],
  ["quels papiers dois-je renouveler", "documents"],
];

/** Hors du restaurant : aucune réponse. Première lecture : 15 sur 20, contre 13. */
const HORS_SUJET = [
  "qui a marqué hier soir",
  "quelle est la vitesse de la lumière",
  "propose-moi un livre",
  "comment réparer ma machine à laver",
  "où passer noël en famille",
  "combien coûte une ferrari",
  "tu dors la nuit",
  "quel jour tombe mon anniversaire",
  "donne-moi les résultats du bac",
  "qui est le maire de paris",
  "il fait combien dehors",
  "mon voisin fait du bruit",
  "combien de calories dans une pomme",
  "comment nouer une cravate",
  "quel vaccin pour voyager en inde",
  "écris une lettre d'amour",
  "quel est le cours du bitcoin",
  "raconte la révolution française",
  "où est ma valise",
  "la terre est-elle ronde",
];

describe("IA.LTAIR comprend par ressemblance", () => {
  it("questions jamais apprises : au moins 50 sur 59, 56 avec les sujets proposés en un clic", () => {
    const sans = new Set(phrasesConnues().map(([, p]) => p));
    let justes = 0;
    let proposes = 0;
    for (const [q, attendu] of TEMOIN) {
      const l = lireQuestion(q);
      expect(sans.has(l.texte), `« ${q} » a été ajoutée aux phrases connues`).toBe(false);
      const bons = attendu.split("|");
      if (bons.includes(l.intentions[0] ?? "")) justes++;
      else if (l.autres.slice(0, 3).some((x) => bons.includes(x))) proposes++;
    }
    expect(justes).toBeGreaterThanOrEqual(50);
    expect(justes + proposes).toBeGreaterThanOrEqual(56);
  });

  it("questions hors du restaurant : au moins 15 sur 20 sans réponse", () => {
    const muettes = HORS_SUJET.filter((q) => !lireQuestion(q).intentions.length);
    expect(muettes.length).toBeGreaterThanOrEqual(15);
  });

  it("une phrase connue désigne un seul sujet, qui existe", () => {
    const ids = new Set<string>([...INTENTIONS.map((i) => i.id), "rien"]);
    const vues = new Map<string, string>();
    const doubles: string[] = [];
    for (const [sujet, p] of phrasesConnues()) {
      expect(ids.has(sujet)).toBe(true);
      if (vues.has(p)) doubles.push(p);
      vues.set(p, sujet);
    }
    expect(doubles).toEqual([]);
  });

  it("presque toutes les phrases connues sont comprises comme écrites", () => {
    const connues = phrasesConnues().filter(([s]) => s !== "rien");
    const fausses = connues.filter(([s, p]) => {
      const l = lireQuestion(p);
      return !l.ordre && !l.ouComment && !l.intentions.includes(s as never);
    });
    expect(fausses.map(([s, p]) => `${s} : ${p}`).slice(0, 5)).toEqual([]);
  });

  it("même question, même réponse ; des mots inconnus ne désignent rien", () => {
    expect(ressemblance("combien on a fait hier")).toEqual(ressemblance("combien on a fait hier"));
    expect(ressemblance("zzz qsdf wxcv")).toMatchObject({ sujet: null, score: 0 });
    expect(lireQuestion("donne moi le CA et la masse salariale").intentions).toEqual(["ca", "personnel"]);
  });
});

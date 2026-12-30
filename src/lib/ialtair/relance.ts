/**
 * Une question qui ne se comprend qu'après la réponse d'avant (IA.LTAIR, audit 360°, C15-098) : « pourquoi ? », « c'est
 * trop ? », « d'où vient ce chiffre ? », « montre-les ». Lue seule, elle partait vers un autre sujet.
 */
import { toDecimal } from "@/lib/finance";
import type { IntentionId } from "./intentions";
import { evolution, minuscule, type Bloc } from "./reponse";

/**
 * - `meme` : le même sujet, sur la même période (« qui ? », « laquelle est en retard ? ») ;
 * - `pourquoi`, `juger` : la même réponse, lue pour expliquer ou situer le chiffre ;
 * - `formule` : le calcul et les sources du chiffre.
 */
export type Relance =
  | { genre: "meme" | "pourquoi" | "juger" | "formule" }
  | {
      genre: "autre";
      question: string;
      sujets?: IntentionId[];
      /** La question d'avant portait sur une période, celle-ci non : « que dit-il ? » lit le dernier avis, même ancien. */
      sansPeriode?: true;
    };

const toute = (re: string) => new RegExp(`^(?:(?:et|mais|ok|oui|ah|bon|alors|donc) )*(?:${re})$`);
const POURQUOI = toute(
  "pourquoi(?: (?:ca|cela|c est)(?: (?:baisse|monte|augmente|diminue|chute|bouge))|(?: (?:ca|cela|donc|si (?:bas|haut|peu|eleve|cher)|autant|c est (?:(?:si |aussi |plus |moins )?(?:bas|haut|eleve|peu|bien|bon|faible|fort|cher)|plus|moins|mieux|pire|moins bien))))?|pourquoi (?:il|elle|ils|elles) (?:est|sont|a|ont) (?:si |aussi |trop )?\\w+|comment (?:ca se fait|ca|l expliquer)|a cause de quoi|(?:et )?(?:la |cette )?(?:difference|baisse|hausse|ecart|l ecart) (?:vient|viens) d ou|d ou vient (?:la |cette |l |cet )?(?:difference|baisse|hausse|ecart)|qu est ce qui explique (?:ca|cela)|explique moi pourquoi",
);
const JUGER = toute(
  "(?:est ce que )?(?:c est|est ce)(?: que c est)? (?:pas )?(?:bien|bon|mal|mauvais|trop|beaucoup|peu|normal(?: pour (?:un|une|mon|ma) \\w+)?|correct|grave|cher|eleve|inquietant|bon signe)(?: ou (?:pas|non|mauvais|mal))?|(?:c est |est ce |(?:il|elle|ils|elles) (?:est|sont) )?(?:trop|un peu|assez) (?:hauts?|hautes?|bas|basses?|elevee?s?|cher|chere)|ca va|bien ou pas|(?:c est quoi |quelle est |et )?la (?:moyenne (?:du secteur|des (?:autres )?restaurants|en restauration)|norme)|c est quoi un bon (?:chiffre|taux|niveau)|(?:elle|il|ca|elles|ils) (?:(?:a|ont) )?(?:augmente|baisse|monte|diminue|progresse)(?:nt)?",
);
const HABITUDE =
  /^(?:c est|on est) (?:mieux|plus|moins|pire)(?: \w+)? (?:que|qu) (?:d habitude|d ordinaire|la normale|la moyenne|avant)$/;
const FORMULE = toute(
  "c est quoi(?: ca)?|ca veut dire quoi|(?:tu peux )?(?:m )?(?:explique\\w*|detaille\\w*)(?: moi)?(?: (?:ca|le calcul|ce chiffre))?|(?:c est quoi|quelle est|donne)(?: moi)? (?:la |ta )?(?:formule|source|methode)|(?:est ce que )?(?:je peux|on peut) (?:(?:me |se )?fier a|faire confiance a|croire) (?:ce chiffre|ca|cela)|comment (?:tu |c est |est ce |as tu )?(?:l as |as )?(?:calculee?|calcules?|trouvee?|trouves?|obtenue?)(?: (?:ca|ce chiffre))?|d ou (?:vient|sort|viennent|sortent)(?: (?:ce|ces|ca|le|tes))?(?: (?:chiffres?|calcul))?|tu es sur|c est (?:sur|fiable|exact)",
);
const MEME = toute(
  "combien|(?:quelle est |c est quoi )?(?:la |l )?(?:difference|ecart)(?: en euros)?|c est (?:mieux ou moins bien|mieux ou pire|bien ou pas)|(?:combien )?en euros|les dernier(?:e)?s|c est quoi (?:le|la|les) plus \\w+|(?:qu est ce qu il|qu est ce qui) y a dedans|et (?:le|la|les) prochaine?s?|qui(?: (?:ca|donc|exactement))?|(?:le|la|les)?(?:quels?|quelles?)|lequel|laquelle|lesquels|lesquelles|(?:montre|donne|affiche|liste)(?: (?:moi|les|la|le))+|(?:le |la )?(?:detail|liste)|a quelle heure|(?:le|la) plus (?:vieux|vieille|ancien|ancienne|recente?|gros|grosse|grande?|haute?|chere?|urgente?)|(?:lequel|laquelle|lesquels|lesquelles) (?:est|sont) .+|(?:chez|avec|pour|a|de) qui(?: surtout| exactement| d autre)?|(?:chez qui|ou) (?:c est|est ce)(?: le)? moins cher|(?:ca|cela) (?:fait|represente) (?:quelle part|combien de (?:mon|mes|ma) \\w+|quel pourcentage)|quelle part|(?:a )?quel prix|(?:(?:et )?(?:ca|cela) )?(?:c est )?(?:(?:en )?ht ou (?:en )?ttc|en (?:ht|ttc|pourcentage|pourcent))|(?:qui|lequel|laquelle) en (?:a |fait |ont )?(?:\\w+ )?(?:le )?(?:plus|moins)|(?:lequel|laquelle|lesquels|lesquelles) (?:se |s )?(?:vend|marche|part|sort|vendent|marchent)(?: \\w+){0,2}|(?:a (?:faire|payer|rendre) )?avant quand|(?:c est )?pour quand|(?:le|la) (?:deuxieme|second|seconde|cinquieme|quatrieme|troisieme|dernier|derniere)|quel(?:le)?s? (?:frigo|appareil|congelateur|produit|plat|fournisseur|facture|charge|document|personne)s?|(?:il|elle|ca|c est) (?:date|remonte)(?: a)?(?: de)? quand|(?:j ai|on a) (?:deja )?(?:repondu|paye|regle|commande)|(?:j |on |je )?en (?:suis|est|sommes)(?: je| on)? ou|ca (?:represente|fait) combien|quoi(?: exactement)?|(?:combien )?(?:en tout|au total)|(?:tu peux )?(?:dis m en|m en dire|en dire) plus|(?:je |on )?(?:l |y )(?:ai |a |est |suis )?(?:deja )?atteinte?|c est atteint|(?:combien )?(?:en (?:cuisine|salle)|au bar|a la plonge)|(?:faut il|je dois|dois je|il faut) en (?:re)?(?:commander|racheter|prendre)|(?:je vais|on va|vais je) y arriver|c est tout|(?:et )?apres|quand|(?:pour )?quand au plus tard|depuis quand|jusqu a quand|(?:pour|de) combien|c est (?:urgent|souvent|frequent)|(?:en |plus de )(?:detail|details|precis)|en resume|resume|(?:qui (?:doit|peut) le faire)|(?:ca|je) (?:va |vais )?ten(?:ir|dra|iendra)(?: jusqu a quand)?|et si je paie tout",
);
/** Sujets dont la réponse est un classement ou des ventes : « et le moins bien ? » en demande le bas. */
const DE_VENTES: readonly IntentionId[] = ["ca", "meilleures_ventes"];
const COUT = toute(
  "(?:combien )?(?:ca |cela |il |elle )?(?:va |vont )?(?:me |nous )?cout(?:er?|era|ait|ent)(?: combien)?|combien (?:ca|cela|il|elle) (?:va )?(?:me |nous )?cout\\w+|(?:ils|elles) (?:m |nous |me )?(?:ont |vont )?cout\\w+(?: combien)?",
);
/** « Non, je voulais dire la semaine dernière » : seule la correction compte. */
const CORRIGE =
  /^(?:non )?(?:(?:je (?:voulais|veux) (?:dire|parler)|je parle|c etait|plutot|pardon|non)(?: (?:de|du|d|pour))? )+(?=\w)/;

/** Sans `sujets`, la question d'avant est gardée, avec ces mots en plus. */
const AUTRES: readonly {
  mots: RegExp;
  apres?: readonly IntentionId[];
  question?: string;
  sujets?: IntentionId[];
}[] = [
  {
    mots: toute(
      "(?:(?:la |les |le |juste |seulement )*(?:nourriture|boissons?|bar|cuisine|solide|liquide))(?: seulement| seule| seules)?",
    ),
    apres: ["matiere"],
    question: "",
  },
  // « C'est plus que le mois dernier ? », « et par rapport à l'an dernier ? » : le même chiffre, comparé.
  {
    mots: /^(?:(?:mais )?pourquoi )?(?:et )?(?:(?:il|elle|ils|elles) (?:est|sont|a ete|etait) (?:si |aussi |bien )?(?:plus|moins|mieux|pire)(?: \w+)? (?:que|qu)|par rapport (?:a|au|aux)|compare a|contre|versus|vs|(?:c est|c etait|on est|on etait|est ce) (?:plus ou moins|plus|moins|mieux|pire|moins bien)(?: eleve| haut| bas| cher)? (?:que|qu)) /,
  },
  {
    mots: toute(
      "(?:dans |de )?(?:quel|quelle|chaque|par) (?:restaurant|etablissement|site|adresse)(?: (?:est|a|fait) (?:le |la )?(?:pire|meilleure?|mieux|moins bien|moins bon|plus mauvais|plus (?:haut|bas|eleve|cher)))?",
    ),
    apres: ["ca", "couverts", "resultat", "personnel", "achats"],
    question: "par restaurant",
  },
  // « Quel jour je vends le plus ? », puis « et le moins ? », « à quelle heure ? ».
  {
    mots: toute("le moins"),
    apres: ["ventes_detail"],
    question: "quel jour je vends le moins",
    sujets: ["ventes_detail"],
  },
  {
    mots: toute("a quelle heure(?: surtout)?"),
    apres: ["ventes_detail"],
    question: "ventes par heure",
    sujets: ["ventes_detail"],
  },
  { mots: toute("(?:en|combien en|c est combien en) (?:%|pourcent\\w*)"), question: "" },
  {
    mots: toute(
      "(?:combien de |en |quelles? )?(?:minutes?|durees?)|(?:de |en )?combien de (?:minutes|temps)(?: en tout)?",
    ),
    apres: ["retards"],
    question: "",
  },
  {
    mots: toute(
      "(?:a |je la |on la |faut la )?(?:payer|paye|paie|declarer|declare) (?:avant )?quand|(?:c est )?quand (?:a |que je la )?(?:payer|paye|declarer)",
    ),
    apres: ["tva"],
    question: "quand payer la tva",
    sujets: ["echeances"],
  },
  // « CA du mois ? », puis « et sans les livraisons ? » : les ventes livrées, et non les livraisons des fournisseurs.
  {
    mots: toute("(?:sans|hors) (?:la |les )?livraisons?"),
    apres: ["ca", "couverts", "ventes_detail"],
    question: "ca hors livraison",
    sujets: ["ca"],
  },
  { mots: toute("(?:une |la plus )?grandes? tables?"), apres: ["reservations"], question: "" },
  {
    mots: toute("(?:elle|elles|c) (?:est|sont) (?:deja )?(?:payee?s?|reglee?s?)"),
    apres: ["achats", "a_payer"],
    question: "factures a payer",
    sujets: ["a_payer"],
  },
  {
    mots: toute("(?:son|leur|le|leurs) (?:numeros?|telephone|mail|contact|adresse)"),
    apres: ["achats", "prix_produit", "livraisons"],
    question: "numero du fournisseur",
    sujets: ["achats"],
  },
  // « Pour combien de personnes ? », « ils arrivent à quelle heure ? » après des réservations.
  {
    mots: /(?:(?:pour |ca fait )?combien de (?:personnes|couverts|gens)(?: en tout| au total)?|combien (?:ils|elles) (?:sont|seront)|(?:ils|elles) (?:sont|seront) combien|a quelle heure|quel(?:le)? (?:heure|table))$/,
    apres: ["reservations"],
    question: "",
  },
  {
    mots: toute(
      "(?:qu est ce qui|quoi|ce qui) (?:va |doit )?(?:sortir|partir|etre preleve|sort|part)|(?:les |mes )?prochaines? (?:sorties?|depenses?)",
    ),
    apres: ["tresorerie"],
    question: "l argent qui sortira",
    sujets: ["tresorerie"],
  },
  { mots: toute("(?:le |la )?(?:pire|plus mauvais)"), apres: ["avis"], question: "pire avis", sujets: ["avis"] },
  {
    mots: toute("qui (?:l a |l |les a |a )?(?:releve|fait|note|signe|controle|nettoye)e?s?(?: ca)?"),
    apres: ["haccp"],
    question: "qui a fait le controle",
    sujets: ["haccp"],
  },
  {
    mots: toute("combien par jour(?: en moyenne)?|par jour (?:ca (?:fait|represente) )?combien|en moyenne par jour"),
    apres: ["ca"],
    question: "ca moyen par jour",
    sujets: ["ca"],
  },
  {
    mots: toute(
      "(?:ca (?:fait|represente) combien )?(?:les deux|a eux deux|ensemble|le total des deux)(?: ensemble)?(?: combien)?",
    ),
    apres: ["personnel", "matiere"],
    question: "prime cost",
    sujets: ["prime_cost"],
  },
  {
    mots: toute("ceux (?:de |du |des )(?:l )?(?:equipe|personnel|salaries)"),
    apres: ["documents"],
    question: "documents de l equipe",
    sujets: ["documents"],
  },
  {
    mots: toute("(?:et )?(?:une fois l impot paye|apres (?:les |l )?impots?)"),
    apres: ["resultat"],
    question: "benefice apres impot",
    sujets: ["resultat"],
  },
  // « Sans les impôts » après un résultat : il est déjà avant impôt.
  {
    mots: toute("(?:c est )?(?:sans|avant|hors) (?:les |l |mes )?impots?"),
    apres: ["resultat"],
    question: "",
  },
  {
    mots: toute("(?:ca fait combien |combien |et )?par jour(?: ca fait combien)?"),
    apres: ["seuil"],
    question: "combien de couverts par jour pour etre rentable",
    sujets: ["seuil"],
  },
  // « Comment je le baisse ? » après une charge : les pistes d'économie.
  {
    mots: toute(
      "(?:comment|que) (?:je |on )?(?:peux |peut )?(?:faire )?(?:(?:pour )?(?:le|la|les|l|ca) )?(?:baisse|reduis|reduit|ameliore|diminue|baisser|reduire|ameliorer|diminuer)(?: (?:ca|cela))?|(?:que|quoi|comment) faire|(?:qu est ce que|que|quoi) (?:je |on )?(?:peux|peut|dois|pourrais)(?: je| on)? (?:y )?faire(?: pour ca)?",
    ),
    apres: ["charges", "matiere", "personnel", "prime_cost", "resultat", "marge", "achats"],
    question: "comment baisser mes charges",
    sujets: ["rentabilite"],
  },
  {
    mots: toute("(?:lequel|laquelle|lesquelles|qu est ce qui) (?:a|ont) (?:le )?plus (?:augmente|monte|grimpe)"),
    apres: ["charges"],
    question: "quelles charges ont le plus augmente",
    sujets: ["charges"],
  },
  {
    mots: toute("(?:hors|sans|sauf)(?: compter)? (?:les |la |le |mes )?(?:salaires?|personnel|masse salariale|paies?)"),
    apres: ["charges", "resultat", "seuil"],
    question: "mes plus grosses charges hors salaires",
    sujets: ["charges"],
  },
  {
    mots: toute("(?:il |est ce qu il )?(?:me |nous )?manque (?:quelqu un|du monde|des gens|personne)"),
    apres: ["equipe_jour"],
    question: "est ce qu il manque du monde au planning",
    sujets: ["planning_propose"],
  },
  {
    mots: toute("ca (?:change|fait) quoi (?:pour|sur) (?:mes ventes|mon ca|le ca|mon chiffre)"),
    apres: ["meteo"],
    question: "prevision du ca",
    sujets: ["prevision_ca"],
  },
  {
    mots: toute("(?:c est|est ce) (?:legal|autorise|dans les regles)(?: ca)?"),
    apres: ["equipe_jour", "absences", "personnel"],
    question: "alertes du planning",
    sujets: ["equipe_jour"],
  },
  // « CA de samedi », « et le personnel », puis « il reste combien ? » : le résultat des mêmes jours.
  {
    mots: toute(
      "(?:donc |alors )?(?:(?:il |ca )(?:me |nous )?(?:reste|laisse) (?:combien|quoi)|(?:combien |qu est ce qu )(?:il |ca )?(?:me |nous )?(?:reste|laisse))(?: (?:a la fin|au final|apres tout ca))?",
    ),
    apres: ["ca", "personnel", "matiere", "prime_cost", "charges", "marge"],
    question: "resultat",
    sujets: ["resultat"],
  },
  {
    mots: toute("(?:le |la |les )?(?:moins|plus) rentables?"),
    apres: ["plats", "meilleures_ventes"],
    question: "plats les moins rentables",
    sujets: ["plats"],
  },
  {
    mots: toute("(?:lequel|laquelle|lesquels|lesquelles) (?:me |nous )?(?:rapporte|rapportent|gagne) (?:le )?plus"),
    apres: ["plats", "meilleures_ventes", "ca"],
    question: "plats les plus rentables",
    sujets: ["plats"],
  },
  {
    mots: toute(
      "(?:de quoi|qu est ce qu) (?:ils|elles|les gens|les clients) (?:parlent|disent|se plaignent)|(?:ils|elles|il|elle|ca) (?:disent|dit) quoi|(?:qu est ce qu |que )(?:il|elle) dit(?: il| elle)?",
    ),
    apres: ["avis"],
    question: "",
  },
  { mots: /^et les (?:bons|positifs|meilleurs)$/, apres: ["avis"], question: "bons avis", sujets: ["avis"] },
  {
    mots: toute("(?:ca va |est ce que ca va |ca peut )?(?:jouer|changer|impacter|peser)(?: \\w+){0,3}"),
    apres: ["meteo"],
    question: "prevision du ca",
    sujets: ["prevision_ca"],
  },
];

export function relance(ecrit: string, sujets: readonly IntentionId[]): Relance | null {
  if (!sujets.length) return null;
  if (POURQUOI.test(ecrit)) return { genre: "pourquoi" };
  if (JUGER.test(ecrit) || HABITUDE.test(ecrit)) return { genre: "juger" };
  if (FORMULE.test(ecrit)) return { genre: "formule" };
  if (
    sujets.includes("resultat") &&
    toute("(?:quelles?|(?:le |la )?(?:detail|liste) des|(?:les |mes )?(?:plus )?grosses) (?:charges?|depenses?)").test(
      ecrit,
    )
  )
    return { genre: "autre", question: "mes plus grosses charges", sujets: ["charges"] };
  if (MEME.test(ecrit) && !(sujets.includes("ventes_detail") && /quelle heure/.test(ecrit))) return { genre: "meme" };
  if (
    sujets.includes("objectif") &&
    toute(
      "(?:il (?:me |en )?(?:manque|faut|reste) )?combien par jour|par jour (?:ca (?:fait|represente) )?combien",
    ).test(ecrit)
  )
    return { genre: "meme" };
  if (
    sujets.includes("equipe_jour") &&
    toute("(?:c est |on est |ce sera )?(?:assez|suffisant|assez nombreux)").test(ecrit)
  )
    return { genre: "autre", question: "assez de monde au planning", sujets: ["planning_propose"] };
  if (
    sujets.some((s) => DE_VENTES.includes(s)) &&
    toute(
      "(?:le |la |les )?(?:moins (?:bien|bon|bonne|bons|bonnes|vendue?s?)|pires?|flops?)(?: ventes?| produits?| plats?)?",
    ).test(ecrit)
  )
    return { genre: "autre", question: "produits les moins vendus", sujets: ["meilleures_ventes"] };
  const autre = AUTRES.find((a) => a.mots.test(ecrit) && (!a.apres || a.apres.some((s) => sujets.includes(s))));
  if (!autre && toute("(?:le |la |les )?(?:pires?|meilleure?s?|moins (?:bien|bon))").test(ecrit))
    return { genre: "meme" };
  if (COUT.test(ecrit))
    return sujets.some((s) => s === "equipe_jour" || s === "absences" || s === "planning_propose")
      ? { genre: "autre", question: "cout du personnel", sujets: ["personnel"] }
      : { genre: "meme" };
  if (autre?.question === "") return { genre: "meme" };
  // « Par rapport au mois d'avant ? », sans « et » : une comparaison, et non une nouvelle période.
  const suivie = sujets.includes("compte_rendu")
    ? ecrit
    : ecrit.replace(/^(?=(?:par rapport (?:a|au|aux)|compare a|contre|versus|vs) )/, "et ");
  if (autre) return { genre: "autre", question: autre.question ?? suivie, sujets: autre.sujets ?? [] };
  const que = /^(?:et (?:que|qu)|compare\w* (?:ca |le |la |les )?(?:a|au|avec)) (?=\w)/;
  if (que.test(ecrit)) return { genre: "autre", question: ecrit.replace(que, "et par rapport a "), sujets: [] };
  // « Température du frigo ? », puis « et le congélateur ? ».
  const froid = /^et (?:pour )?(?:le|la|les|du) ((?:frigo|congel|chambre|vitrine|cave|armoire)\w*(?: \w+){0,3})$/.exec(
    ecrit,
  )?.[1];
  if (froid && sujets.includes("haccp"))
    return { genre: "autre", question: `temperature du ${froid}`, sujets: ["haccp"] };
  const corrige = ecrit.replace(CORRIGE, "");
  return corrige !== ecrit ? { genre: "autre", question: `et ${corrige}` } : null;
}

/** La réponse d'avant, relue pour ce que la relance demande. Rien n'est ajouté qui ne soit déjà calculé. */
export function relire(b: Bloc, genre: Relance["genre"], ecrit = ""): Bloc {
  if (b.sujet === "refus" || b.sujet === "module" || b.sujet === "erreur" || b.certitude === "absente") return b;
  if (genre === "formule") {
    const calculs = (b.chiffres ?? []).map(
      ({ figure: f }) => `${f.label} : ${minuscule(f.formula.replace(/^Σ (.+)$/, "somme ($1)"))}.`,
    );
    return {
      ...b,
      titre: `D'où vient ce chiffre : ${minuscule(b.titre)}`,
      texte: calculs.length
        ? calculs[0]!
        : b.sources?.length
          ? `C'est lu tel quel dans ALTAIR : ${b.sources.join(", ")}.`
          : "C'est lu tel quel dans la page ci-dessous.",
      points: calculs.slice(1),
    };
  }
  if (genre !== "pourquoi" && genre !== "juger") return b;
  const reperes = b.points?.length
    ? []
    : (b.chiffres ?? []).flatMap((c) => {
        const e = evolution(c.figure, c.avant, c.avantDit ?? "avant");
        return e ? [`${c.figure.label} ${e}.`] : [];
      });
  const cause = (t: string) => genre === "pourquoi" && t.startsWith("D'où vient l'écart");
  const connus = b.points ?? [];
  const points = [...connus.filter(cause), ...connus.filter((t) => !cause(t)), ...reperes];
  // Une réponse sans chiffre calculé (un relevé, une liste) se lit telle quelle.
  if (genre === "juger" && !points.length && !b.chiffres?.length) return b;
  const debut =
    genre === "pourquoi"
      ? points.length
        ? "Voici ce que vos chiffres montrent. Je ne vois pas les autres causes, comme des travaux ou un matériel en panne."
        : "Je vois le chiffre, pas sa cause."
      : points.length
        ? "Jugez avec ces repères."
        : "Je n'ai pas de repère pour juger ce chiffre.";
  // « Pourquoi il a baissé ? » alors que le chiffre a monté : le dire d'abord (C15-1134).
  const c = genre === "pourquoi" ? b.chiffres?.[0] : undefined;
  const dit = /(?<= |^)(?:(baiss\w*|chut\w*|recul\w*|diminu\w*|moins)|(augment\w*|mont\w*|hausse|plus))(?= |$)/.exec(
    ecrit,
  );
  const ecart =
    dit && c?.avant && c.figure.value !== null && c.avant.value !== null
      ? toDecimal(c.figure.value).comparedTo(toDecimal(c.avant.value))
      : 0;
  const contraire = dit && (dit[1] ? ecart > 0 : ecart < 0);
  if (contraire)
    return {
      ...b,
      texte: `En fait, ce chiffre a ${dit[1] ? "augmenté" : "baissé"}. ${b.texte}`,
      ...(points.length ? { points } : {}),
    };
  return { ...b, texte: `${debut} ${b.texte}`, ...(points.length ? { points } : {}) };
}

/**
 * « Comment tu calcules le résultat ? » en première question : le sujet nommé, à répondre puis à expliquer.
 * `null` quand rien n'est nommé (« comment tu calcules ? ») : c'est alors une suite.
 */
export const calculNomme = (texte: string): string | null =>
  /^(?:(?:tu peux |peux tu )?(?:m )?expliquer? (?:moi )?)?comment (?:(?:est ce que )?(?:tu |vous |on |altair )?(?:calcules?|calculez|obtiens|obtenez|trouves?|trouvez)|(?:est|sont|c est) (?:calculee?s?|obtenue?s?)|(?:tu |vous )?(?:fais|faites) (?:pour calculer|le calcul)|calcules tu|se calcule) (?:de |du |des )?((?:(?:le|la|les|l|mon|ma|mes) )?(?!ca$|cela|ce |ces |(?:\w+ )?(?:bon )?prix de vente)\w.*)$/.exec(
    texte,
  )?.[1] ?? null;

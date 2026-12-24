/**
 * Une question qui ne se comprend qu'après la réponse d'avant (IA.LTAIR, audit 360°, C15-098) : « pourquoi ? », « c'est
 * trop ? », « d'où vient ce chiffre ? », « montre-les ». Lue seule, elle partait vers un autre sujet.
 */
import type { IntentionId } from "./intentions";
import { evolution, minuscule, type Bloc } from "./reponse";

/**
 * - `meme` : le même sujet, sur la même période (« qui ? », « laquelle est en retard ? ») ;
 * - `pourquoi`, `juger` : la même réponse, lue pour expliquer ou situer le chiffre ;
 * - `formule` : le calcul et les sources du chiffre.
 */
export type Relance =
  { genre: "meme" | "pourquoi" | "juger" | "formule" } | { genre: "autre"; question: string; sujets?: IntentionId[] };

const toute = (re: string) => new RegExp(`^(?:(?:et|mais|ok|oui|ah|bon|alors|donc) )*(?:${re})$`);
const POURQUOI = toute(
  "pourquoi(?: (?:ca|cela|c est)(?: (?:baisse|monte|augmente|diminue|chute|bouge))|(?: (?:ca|cela|donc|si (?:bas|haut|peu|eleve|cher)|autant|c est (?:si |aussi )?(?:bas|haut|eleve|peu))))?|comment (?:ca se fait|ca|l expliquer)|a cause de quoi|(?:et )?(?:la |cette )?(?:difference|baisse|hausse|ecart|l ecart) (?:vient|viens) d ou|d ou vient (?:la |cette |l |cet )?(?:difference|baisse|hausse|ecart)|qu est ce qui explique (?:ca|cela)|explique moi pourquoi",
);
const JUGER = toute(
  "(?:est ce que )?(?:c est|est ce)(?: que c est)? (?:pas )?(?:bien|bon|mal|mauvais|trop|beaucoup|peu|normal(?: pour (?:un|une|mon|ma) \\w+)?|correct|grave|cher|eleve|inquietant|bon signe)(?: ou (?:pas|non|mauvais|mal))?|(?:c est )?trop (?:haut|bas|eleve)|ca va|bien ou pas|(?:elle|il|ca|elles|ils) (?:a|ont) (?:augmente|baisse|monte|diminue)",
);
const HABITUDE =
  /^(?:c est|on est) (?:mieux|plus|moins|pire)(?: \w+)? (?:que|qu) (?:d habitude|d ordinaire|la normale|la moyenne|avant)$/;
const FORMULE = toute(
  "c est quoi(?: ca)?|ca veut dire quoi|(?:tu peux )?(?:m )?(?:explique\\w*|detaille\\w*)(?: moi)?(?: (?:ca|le calcul|ce chiffre))?|(?:c est quoi|quelle est|donne)(?: moi)? (?:la |ta )?(?:formule|source|methode)|comment (?:tu |c est |est ce |as tu )?(?:calcules?|calcule|trouves?|obtenu)(?: (?:ca|ce chiffre))?|d ou (?:vient|sort|viennent|sortent)(?: (?:ce|ces|ca|le|tes))?(?: (?:chiffres?|calcul))?|tu es sur|c est (?:sur|fiable|exact)",
);
const MEME = toute(
  "combien|c est quoi (?:le|la|les) plus \\w+|(?:qu est ce qu il|qu est ce qui) y a dedans|et (?:le|la|les) prochaine?s?|qui(?: (?:ca|donc|exactement))?|(?:le|la|les)?(?:quels?|quelles?)|lequel|laquelle|lesquels|lesquelles|(?:montre|donne|affiche|liste)(?: (?:moi|les|la|le|moi les))+|(?:le |la )?(?:detail|liste)|a quelle heure|(?:le|la) plus (?:vieux|vieille|ancien|ancienne|recente?|grosse?|grande?|haute?|chere?|urgente?)|(?:lequel|laquelle|lesquels|lesquelles) (?:est|sont) .+|(?:chez|avec|pour|a|de) qui|quoi(?: exactement)?|(?:combien )?(?:en tout|au total)|(?:tu peux )?(?:dis m en|m en dire|en dire) plus|(?:je |on )?(?:l |y )(?:ai |a |est |suis )?(?:deja )?atteinte?|c est atteint|(?:combien )?(?:en (?:cuisine|salle)|au bar|a la plonge)|(?:faut il|je dois|dois je|il faut) en (?:re)?(?:commander|racheter|prendre)|(?:je vais|on va|vais je) y arriver|c est tout|(?:et )?apres|quand|depuis quand|jusqu a quand|(?:pour|de) combien|c est (?:urgent|souvent|frequent)|(?:en |plus de )(?:detail|details|precis)|en resume|resume|(?:qui (?:doit|peut) le faire)|(?:ca|je) (?:va |vais )?ten(?:ir|dra|iendra)(?: jusqu a quand)?|et si je paie tout",
);
/** Sujets dont la réponse est un classement ou des ventes : « et le moins bien ? » en demande le bas. */
const DE_VENTES: readonly IntentionId[] = ["ca", "meilleures_ventes"];
const COUT = toute(
  "(?:combien )?(?:ca |cela |il |elle )?(?:va |vont )?(?:me |nous )?cout(?:er?|era|ait|ent)(?: combien)?|combien (?:ca|cela|il|elle) (?:va )?(?:me |nous )?cout\\w+",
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
  // « C'est plus que le mois dernier ? », « et par rapport à l'an dernier ? » : le même chiffre, comparé.
  {
    mots: /^(?:et )?(?:par rapport (?:a|au|aux)|compare a|contre|versus|vs|(?:c est|on est|est ce) (?:plus|moins|mieux|pire|moins bien)(?: eleve| haut| bas| cher)? (?:que|qu)) /,
  },
  {
    mots: toute("(?:dans |de )?(?:quel|quelle|chaque|par) (?:restaurant|etablissement|site|adresse)"),
    apres: ["ca", "couverts", "resultat", "personnel", "achats"],
    question: "par restaurant",
  },
  // « Pour combien de personnes ? », « ils arrivent à quelle heure ? » après des réservations.
  {
    mots: /(?:pour combien de (?:personnes|couverts|gens)|a quelle heure|quel(?:le)? (?:heure|table))$/,
    apres: ["reservations"],
    question: "",
  },
  {
    mots: toute("(?:c est|est ce) (?:legal|autorise|dans les regles)(?: ca)?"),
    apres: ["equipe_jour", "absences", "personnel"],
    question: "alertes du planning",
    sujets: ["equipe_jour"],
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
      "(?:de quoi|qu est ce qu) (?:ils|elles|les gens|les clients) (?:parlent|disent|se plaignent)|(?:ils|elles) disent quoi",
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
  if (MEME.test(ecrit)) return { genre: "meme" };
  if (sujets.includes("objectif") && toute("combien par jour").test(ecrit)) return { genre: "meme" };
  if (
    sujets.includes("equipe_jour") &&
    toute("(?:c est |on est |ce sera )?(?:assez|suffisant|assez nombreux)").test(ecrit)
  )
    return { genre: "autre", question: "assez de monde au planning", sujets: ["planning_propose"] };
  if (
    sujets.some((s) => DE_VENTES.includes(s)) &&
    toute("(?:le |la |les )?moins (?:bien|bon|vendus?)|le pire").test(ecrit)
  )
    return { genre: "autre", question: "produits les moins vendus", sujets: ["meilleures_ventes"] };
  if (toute("(?:le |la |les )?(?:pires?|meilleure?s?|moins (?:bien|bon))").test(ecrit)) return { genre: "meme" };
  if (COUT.test(ecrit))
    return sujets.some((s) => s === "equipe_jour" || s === "absences")
      ? { genre: "autre", question: "cout du personnel", sujets: ["personnel"] }
      : { genre: "meme" };
  const autre = AUTRES.find((a) => a.mots.test(ecrit) && (!a.apres || a.apres.some((s) => sujets.includes(s))));
  if (autre?.question === "") return { genre: "meme" };
  if (autre) return { genre: "autre", question: autre.question ?? ecrit, sujets: autre.sujets ?? [] };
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
export function relire(b: Bloc, genre: Relance["genre"]): Bloc {
  if (b.sujet === "refus" || b.sujet === "module" || b.sujet === "erreur" || b.certitude === "absente") return b;
  if (genre === "formule") {
    const calculs = (b.chiffres ?? []).map(({ figure: f }) => `${f.label} : ${minuscule(f.formula)}.`);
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
  return { ...b, texte: `${debut} ${b.texte}`, ...(points.length ? { points } : {}) };
}

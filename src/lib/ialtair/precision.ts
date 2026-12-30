/**
 * Ce que la question précise en plus de son sujet (IA.LTAIR) : un produit (« CA des desserts »), un service (« hier soir »),
 * un lieu (« en terrasse »), une personne (« le salaire de Camille »). Un total donné à la place, sans le dire, serait faux :
 * la réponse filtre les ventes sur ce mot, ou écrit qu'elle n'a pas pu en tenir compte.
 */
import { CARD_METHOD, CASH_METHOD, VOUCHER_METHOD } from "@/lib/finance/payment-kind";
import { JUSTES, VOCABULAIRE, type IntentionId } from "./intentions";
import { borneEcrite } from "./bornes";
import { MOTS_DE_PERIODE, seulementPeriode } from "./periode";
import { normaliser } from "./texte";

/** Fin d'un nom de produit : verbe, temps, lieu ou petit mot de liaison. */
const FIN =
  "ai|as|a|ont|avons|on|je|j|nous|vous|il|ils|est|sont|vend|vends|vendons|vendu|vendus|vendue|vendues|fait|faites|faits|encaisse|servi|servis|achete|achetes|depense|hier|avant|aujourd|demain|en|dans|au|aux|par|pour|sur|depuis|entre|du|ce|cet|cette|ces|la|le|les|l|chez|qui|que|qu|et|ou|avec|pendant|cumule|total|svp|stp|merci|contre|vs|combien|represente|rapporte|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|dernier|derniere|derniers|dernieres|prochain|prochaine|moyen|moyenne|ht|ttc";
/** Mots qui suivent « ventes de » sans désigner un produit. */
const PAS_UN_PRODUIT = new Set(
  `${FIN.replaceAll("|", " ")} lequel laquelle lesquels lesquelles ne n fois habitude repas restaurant resto etablissement etablissements boite affaire affaires brasserie bistrot groupe site sites tous toutes tout moi jour jours journee semaine semaines mois annee annees an ans week trimestre trimestres semestre semestres vacances scolaires prochaines prochains periode moment noel toussaint assomption armistice ascension pentecote paques ete hiver printemps automne ferie feries saint reveillon midi midis soir soirs matin matins service services dejeuner diner heure heures monde gens personnes personne client clients couvert couverts table tables ticket tickets argent sous temps euro euros tva taxe taxes especes cash liquide cheque cheques ca chiffre chiffres vente ventes d de des plus moins mieux baisse hausse cours detail details argent marge marges resultat achat achats mes mon ma nos notre leur sa son ses plats plat produit produits article articles carte menus equipe personnel salaire salaires charges paiements paiement encaissements reglements cartes depenses loyer energie fin debut assiettes assiette food matiere matieres affair affairs apres un une deux trois quatre cinq six sept huit neuf dix douze quinze vingt trente pont premier premiere premiers premieres deuxieme troisieme quatrieme cinquieme seconde second eme quinzaine quinzaines meme memes epoque date dates`.split(
    " ",
  ),
);
const MOT = `(?!(?:${FIN})(?= |$))[a-z]{2,}`;
/** Un à quatre mots, avec leurs liaisons : « cote de boeuf », « tarte au citron », « vin ». */
const NOM = `(${MOT}(?: (?:de |d |au |aux |a la )?${MOT}){0,3})`;
const DE = "(?:des|du|de la|de l|de|d)";
const VENDRE = "(?:vend|vends|vendons|vendu|vendus|vendue|vendues|servi|servis|sorti|sortis)";
const ici = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const PRODUIT = [
  // « Le café représente combien de mes ventes » : sa part.
  ici(`^(?:le|la|les|l) ${NOM}(?= (?:represente\\w*|pese\\w*) .*(?:ventes|ca|chiffre))`),
  // « La part des boissons dans le CA », « top 3 des desserts ».
  ici(
    `(?:part|poids|proportion) ${DE} ${NOM}(?= (?:dans|sur|en|hier|ce|cette|aujourd|la semaine|le mois|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi)(?= |$)|$)`,
  ),
  ici(`top (?:\\d+ )?${DE} (?:meilleure?s? )?${NOM}`),
  ici(`combien ${DE} ${NOM}(?= .*${VENDRE}|$)`),
  // « Combien de cafés hier », « combien de desserts par jour » : une période suffit à dire qu'on parle de ventes.
  ici(
    `combien ${DE} ${NOM}(?=(?: (?:et|ou) (?:${DE} )?${NOM})? (?:hier|avant hier|aujourd hui|ce|cette|la semaine|le mois|le week end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|par jour|en moyenne)(?= |$))`,
  ),
  ici(`${VENDRE}(?: t on| on)? (?:combien |le plus |le moins |plus |beaucoup )?${DE} ${NOM}`),
  ici(
    `(?:ca|chiffres?(?: d affaires?)?|ventes?|recettes?|couverts?|marges?(?: brutes?)?|tva|quantites?)(?: ht| ttc)? (?:${DE}|sur (?:les|le|la|l)) ${NOM}`,
  ),
];
/** « Le dessert le plus vendu » : le classement ne porte que sur cette famille. */
const FAMILLE_CLASSEE = ici(
  `(${MOT})(?: (?:qui )?(?:se )?(?:le|la|les))? (?:plus|moins|mieux|bien) (?:vendue?s?|commandee?s?|demandee?s?)|(${MOT}) (?:se vend(?:ent)?|marchent?|partent|sortent|plaisent)|quel(?:le)? (${MOT}) (?:marche|part|sort|plait)`,
);

/** « La formule midi », « le plat du jour » : un produit de la carte, et non un service ou une date. */
const NOM_DE_CARTE =
  /(?<= |^)((?:formules?|menus?) (?:du |de |le )?(?:midi|soir|jour|enfants?)|plats? du jour|(?:plat|assiette|suggestion) du (?:midi|soir|jour))(?= |$)/;
const DEVANT_CARTE = new RegExp(`(?<= |^)combien ${DE} ${NOM} (?:et|ou) (?:${DE} )?$`);
/** « vin », « cote de boeuf » : le produit ou la famille demandés, ou `null` si la question porte sur tout. */
export function produitVendu(texte: string): string | null {
  const lue = NOM_DE_CARTE.exec(texte);
  const carte = lue?.[1];
  // « Combien de cafés et de formules midi » : le premier produit nommé passe devant.
  const devant = lue ? DEVANT_CARTE.exec(texte.slice(0, lue.index))?.[1] : null;
  if (devant && !PAS_UN_PRODUIT.has(devant.split(" ")[0]!)) return devant;
  if (carte) return carte;
  for (const re of PRODUIT) {
    const nom = re.exec(texte)?.[1];
    // « Les ventes de café jour par jour » : le jour n'est pas dans le nom.
    if (nom && !PAS_UN_PRODUIT.has(nom.split(" ")[0]!)) return nom.replace(/ (?:chaque|jours?)(?: .*)?$/, "");
  }
  const m = FAMILLE_CLASSEE.exec(texte);
  const famille = m?.[1] ?? m?.[2] ?? m?.[3];
  return famille && !PAS_UN_PRODUIT.has(famille) ? famille : null;
}

const NOM_SEUL = new RegExp(`^${NOM}(?= |$)`);
/** Le nom de produit au début d'un morceau de phrase, sans la période ni la suite ; `null` si ce n'en est pas un. */
export function nomDeProduit(texte: string): string | null {
  const nom = NOM_SEUL.exec(texte)?.[1];
  return nom && !PAS_UN_PRODUIT.has(nom.split(" ")[0]!) ? nom : null;
}

/** « Plus de vin ou de bière » : chaque produit nommé après le premier a droit à sa réponse. */
export function produitsVendus(texte: string): string[] {
  const premier = produitVendu(texte);
  if (!premier) return [];
  const suite = texte.slice(texte.indexOf(premier) + premier.length);
  const autres = new RegExp(
    `^(?: (?:et|ou|vs|contre) (?:${DE} |les |la |le |l )?${NOM})(?: (?:et|ou) (?:${DE} |les |la |le |l )?${NOM})?`,
  ).exec(suite);
  return [premier, ...(autres?.slice(1) ?? []).filter((x) => x && !PAS_UN_PRODUIT.has(x.split(" ")[0]!))];
}

const DEMANDE_QUANTITE = ici(
  `combien ${DE} ${NOM}(?: (?:et|ou) (?:${DE} )?${NOM})?(?= .*${VENDRE}| (?:hier|avant hier|aujourd hui|cette semaine|ce mois|la semaine|le mois|le week end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))(?= |$))`,
);
/** « Combien de tiramisu vendus » : une question de ventes, même sans aucun mot de vente connu. */
export const quantiteVendue = (texte: string) => DEMANDE_QUANTITE.test(texte) && produitVendu(texte) !== null;

const racines = (texte: string) =>
  texte
    .split(" ")
    .filter((w) => w.length > 1 && !/^(?:de|du|des|au|aux|la|le|les)$/.test(w))
    .map((w) => w.replace(/(?:s|x)$/, ""));
/** « vins » désigne « Vin rouge » et la catégorie « Vins », jamais « Vinaigrette ». */
export function correspond(nom: string | null, demande: string): boolean {
  if (!nom) return false;
  const mots = new Set(racines(normaliser(nom)));
  const voulus = racines(demande);
  return voulus.length > 0 && voulus.every((w) => mots.has(w));
}

/**
 * Le nom cherché dans une étiquette tapée à la main : chaque mot entier, ou son début (« tira » pour « Tiramisu »). La base cherche au
 * milieu des mots : « œufs » y trouvait « Bœuf haché », et « ail » la volaille (C01-545).
 */
export function commence(nom: string, demande: string): boolean {
  const mots = racines(normaliser(nom));
  const voulus = racines(normaliser(demande));
  return voulus.length > 0 && voulus.every((w) => mots.some((m) => m === w || (w.length > 3 && m.startsWith(w))));
}

/** « hier soir », « le midi » : le service demandé. Les deux ensemble demandent une comparaison, pas un filtre. */
export function serviceDemande(texte: string): "midi" | "soir" | null {
  // « Formule midi », « plat du soir » : le nom d'un produit, et non le service.
  const sans = texte.replace(
    /(?<= |^)(?:(?:formules?|menus?) (?:du |de |le )?|(?:plat|assiette|suggestion) du )(?:midi|soir)(?= |$)/g,
    "",
  );
  const midi = ici("(?<!apres )midis?|dejeuners?").test(sans),
    soir = ici("soirs?|soirees?|diners?").test(sans);
  return midi === soir ? null : midi ? "midi" : "soir";
}

/** Moment de la journée d'un horaire de travail. « Ce midi » et « ce soir » ensemble : toute la journée. */
export type Moment = "matin" | "midi" | "après-midi" | "soir";
export function momentDemande(texte: string): Moment | null {
  const xs: Moment[] = [];
  if (ici("matins?|matinees?").test(texte)) xs.push("matin");
  if (ici("apres midis?").test(texte)) xs.push("après-midi");
  const service = serviceDemande(texte);
  if (service) xs.push(service);
  return xs.length === 1 ? xs[0]! : null;
}

/** Endroit du restaurant : « en terrasse », « au bar ». */
export function lieuDemande(texte: string): string | null {
  return (
    ici(
      "(?:en|a la|au|a l|de la|du|de l|la|le|l) (terrasse|salle|bar|comptoir|etage|jardin|rooftop|patio|cuisine|plonge)",
    ).exec(texte)?.[1] ??
    // « L'équipe de salle », « le personnel en cuisine » : une partie de l'équipe.
    ici("(?:equipe|personnel|brigade|salaires?|employes?) (?:de |en )(salle|cuisine|plonge)").exec(texte)?.[1] ??
    null
  );
}

const PAIEMENTS = {
  "carte bancaire": [/cartes?(?! cadeaux?)(?: bancaires?| bleues?)?|cb/, CARD_METHOD],
  espèces: [/especes|liquide|cash/, CASH_METHOD],
  chèque: [/cheques?(?! (?:dejeuners?|vacances))/, /^cheques?(?! (?:dejeuner|vacance))/],
  "titre restaurant": [/(?:tickets?|titres?|cheques?) (?:restaurants?|resto|dejeuners?)|swile|edenred/, VOUCHER_METHOD],
  virement: [/virements?/, /virement/],
  // Nommés dans la question : jamais « le moyen le plus utilisé » à la place (C19-393).
  "chèque-vacances": [/cheques? vacances|ancv/, /vacances|ancv/],
  "carte cadeau": [/cartes? cadeaux?|bons? cadeaux?/, /cadeau/],
  "paiement en ligne": [
    /(?:pai?ements?|payee?s?|reglements?|encaissee?s?|encaissements?) en ligne/,
    /en ligne|online|internet|stripe/,
  ],
} as const;
const CANAUX = {
  "à emporter": [/(?:a )?emporter/, /emporter/],
  "sur place": [/sur place/, /sur place/],
  livraison: [/livraisons?|uber(?: eats)?|deliveroo/, /livraison/],
} as const;
type Choix = Readonly<Record<string, readonly [demande: RegExp, libelle: RegExp]>>;
/** Le seul moyen de paiement ou canal nommé, avec le motif de son libellé ; `null` si aucun ou plusieurs (répartition). */
function choisi(choix: Choix, texte: string) {
  const xs = Object.entries(choix).filter(([, [demande]]) => ici(demande.source).test(texte));
  return xs.length === 1 ? { dit: xs[0]![0], libelle: xs[0]![1][1] } : null;
}
/** « Combien de CB et combien d'espèces ? » : les moyens nommés quand il y en a au moins deux. */
export const paiementsDemandes = (texte: string) => {
  const xs = Object.entries(PAIEMENTS).filter(([, [demande]]) => ici(demande.source).test(texte));
  return xs.length > 1 ? xs.map(([dit, [, libelle]]) => ({ dit, libelle })) : [];
};
export const paiementDemande = (texte: string) => choisi(PAIEMENTS, texte);
/** « Espèces par mois », « encaissements en carte chaque mois » : une ligne par mois (C19-446). */
export const paiementsMoisParMois = (texte: string): boolean =>
  ici("(?:par|chaque|tous les) mois|mois par mois|mensuel(?:le)?s?").test(texte);
/** « Combien d'espèces en moyenne par jour ? » : une moyenne, et non le total (C19-446). */
export const moyenneParJour = (texte: string): boolean => ici("(?:par|chaque) jour").test(texte);
export const canalDemande = (texte: string) => choisi(CANAUX, texte);

/** Sujets qui répondent par un total : une précision non prise en compte doit y être écrite. */
const TOTAUX = new Set<IntentionId>([
  "ca",
  "couverts",
  "tva",
  "paiements",
  "personnel",
  "matiere",
  "prime_cost",
  "marge",
  "resultat",
  "charges",
  "prevision_ca",
  "objectif",
  "seuil",
  "compte_rendu",
]);
/** Mots de liaison et tournures parlées : ils ne précisent rien. */
const SANS_PORTEE = new Set(
  "habitude habituellement ne pas ni si oui non se sa son ses leur leurs lui eux elle elles tu te toi vos votre etre suis es sommes etais etait ete etaient sera serait avoir avait avaient aura aurait aurai eu faire fera ferai peu peux peut pouvez peuvent puis pourrais voudrais voulais veux veut dois doit faut savoir sais dire dis donne donner montre montrer affiche afficher calcule calculer regarde voir vois quel quelle quels quelles quoi quand comment pourquoi ou comme meme aussi alors donc car mais bien tres trop beaucoup assez environ exactement vraiment juste deja encore toujours jamais plutot seulement actuel actuelle actuellement estimatif estime tout toute petit petite grand grande gros grosse grosses bon bonne mauvais mauvaise nouveau nouvelle normal normale important importante genre truc chose choses fois part taux ratio niveau montant somme nombre valeur prix global globale general generale propre reel reelle exact exacte precis precise rapport compare comparer comparaison evolution an ans hui ialtair altair chez ca c d l m n s t y qu jusqu lorsque est ce cela ceci celui celle parce moment debut milieu veille lendemain passe passee passes futur futurs prochains prochaines suivant suivante precedent precedente annuel annuelle annuels annuelles ouvert ouvre ouverture ferme fermeture resto restos bistro business activite direct ligne gagne gagner gagnes perd perds rentable rentables rentre rentrer depuis vers jusque sans".split(
    " ",
  ),
);
/** « Clients japonais », « avec la pluie », « pendant le match » : une condition qu'aucune vente ne porte. */
const CONDITION =
  /(?<= |^)(?:clients?|avec|sans|pendant|lors|grace|malgre|quand il)(?: (?:de|du|des|d|a|au|aux|le|la|les|l|un|une|mes|nos))* ([a-z]{3,})(?= |$)/g;
const conditions = (texte: string): string[] =>
  [...texte.matchAll(CONDITION)]
    .map((m) => m[1]!)
    .filter((w) => !VOCABULAIRE.has(w) && !SANS_PORTEE.has(w) && !PAS_UN_PRODUIT.has(w));

const CHARGE_NOMMEE =
  /^(?:loyers?|electricite|gaz|energie|edf|engie|assurances?|telephone|internet|telecom|publicite|pub|entretien|reparations?|maintenance)$/;
/** Ce que le total donné ne sépare pas : « vin », « le soir », « terrasse ». Vide si la question porte sur tout. */
export function nonPrisEnCompte(texte: string, sujet: IntentionId): string[] {
  if (!TOTAUX.has(sujet)) return [];
  const service = momentDemande(texte);
  const lieu = lieuDemande(texte);
  const vendu = produitVendu(texte);
  // « Combien d'électricité » : la réponse sur les charges donne déjà cette charge à part.
  const produit = vendu && sujet === "charges" && CHARGE_NOMMEE.test(vendu) ? null : vendu;
  // « Ticket moyen midi et soir » : les deux services comparés, que ce total ne sépare pas.
  const deux = sujet === "couverts" && ici("midis?").test(texte) && ici("soirs?").test(texte) ? "midi et soir" : null;
  const dits = [produit === lieu ? null : produit, service ?? deux, lieu, canalDemande(texte)?.dit ?? null].filter(
    (x) => x !== null,
  );
  const mots = dits.join(" ").split(" ");
  return [...dits, ...conditions(texte).filter((w) => !mots.includes(w))];
}

/** Sujets chiffrés dont la réponse est la même quel que soit le mot de trop : lui seul peut dire que la question est autre. */
const CHIFFRES = new Set<IntentionId>([
  "ca",
  "couverts",
  "marge",
  "resultat",
  "tva",
  "paiements",
  "matiere",
  "prime_cost",
]);
const CONNUS_DES_CHIFFRES = new Set(
  "perdrai perdra perdrons tot simplement simple ht ttc sa excel export exports variables fixes couvert ferme fermes economise economiser atteignable atteindre celui mediane pourcent pourcents croissance salaire semestre million millions glissant glissants cumul cumule cumulee gerant patron merci stp svp please bonjour bonsoir salut hello coucou quoi donc alors calcul rapide vite infos info resume point bilan stats statistique statistiques exercice comptable courant ventilation ventilee".split(
    " ",
  ),
);
/**
 * Les mots d'une question chiffrée que rien n'a reconnus : « CA zinc ». Le total est donné, mais la réponse les cite, et ne
 * se dit plus sûre. Un nombre laissé de côté compte aussi quand aucune période n'a été lue (« CA 2k25 »).
 */
export function nonCompris(texte: string, sujet: IntentionId, periodeLue: boolean): string[] {
  if (!CHIFFRES.has(sujet)) return [];
  const mots = texte.split(" ").filter((w) => {
    // « CA 24 25 », « CA 2k25 » : un nombre qui touche le sujet et que rien n'a lu.
    if (/\d/.test(w)) return !periodeLue && (/[a-z]/.test(w) || /^ca(?: \d{1,4})+$/.test(texte));
    return (
      w.length > 2 &&
      ![VOCABULAIRE, JUSTES, SANS_PORTEE, PAS_UN_PRODUIT, MOTS_DE_PERIODE, CONNUS_DES_CHIFFRES].some((s) => s.has(w)) &&
      // Une autre forme d'un mot connu (pluriel, verbe conjugué).
      !(w.length > 4 && [...VOCABULAIRE].some((v) => v.length > 4 && (v.startsWith(w) || w.startsWith(v))))
    );
  });
  return [...new Set(mots)].slice(0, 3);
}

const POSTE =
  "serveu(?:r|se)|cuisinier|cuisiniere|chef|cheffe|commis|plongeu(?:r|se)|second|barman|barmaid|manager|manageuse|employee?|salariee?|apprentie?|extra|runner|patissier|patissiere|responsable|directeur|directrice|gerant|gerante|stagiaire|alternante?";
const A_QUI = "(?:mon |ma |le |la |un |une |l |notre |ce |cette )?";
const PAYE = "(?:gagne|touche|percoit|est(?: il| elle)? payee?)";
const PERSONNE = [
  // « Quel salarié coûte le plus cher », « le salaire le plus élevé », « coût par salarié ».
  ici(
    "(?:quel(?:le)?s?|qui) (?:est (?:le |la )?)?(?:salariee?|employee?|personne|serveu\\w*|cuisinier\\w*|membre)s? (?:de l equipe )?(?:qui )?(?:me |nous )?coute(?:nt)? (?:le |la )?(?:plus|moins)|qui (?:est |me coute )(?:le |la )?(?:plus|mieux|moins bien) (?:cher |chere )?paye?e?s?|qui (?:gagne|touche|me coute) le (?:plus|moins)",
  ),
  ici(
    "salaires? (?:le |les |la )?(?:plus|moins) (?:eleve|haut|gros|bas|faible|fort)s?|(?:plus|moins) (?:gros|haut|bas|petit)s? salaires?|(?:cout|couts|salaires?) par (?:salariee?|employee?|personne|tete)",
  ),
  // « Mon chef coûte combien » : une seule personne, et non les charges.
  ici(`(?:mon|ma|notre) (${POSTE}) (?:me |nous )?coute`),
  ici(`${PAYE} ${A_QUI}(${POSTE})|(?:un |une |mon |ma |le |la |l )(${POSTE}) (?:\\w+ )?${PAYE}`),
  ici(
    `(?:salaire|paie|paye|fiche de paie|bulletin|taux horaire|remuneration|prime)s? (?:brut |net |mensuel )?(?:de|du|d) ${A_QUI}(${POSTE})`,
  ),
];
const NOMMEE = [
  ici(
    `(?:salaire|paie|paye|fiche de paie|bulletin|taux horaire|remuneration|prime) (?:brut |net |mensuel )?(?:de|d) ([a-z]{2,})`,
  ),
  ici("combien (?:gagne|touche|percoit) ([a-z]{2,})"),
  // Un produit prend un article (« combien coûte le beurre »), un prénom non.
  /(?<= |^)combien (?:me |nous )?coute (?!le |la |les |l |un |une |mon |ma |mes )([a-z]{3,})(?: (?:par|chaque) (?:mois|an|semaine|jour|heure)| au total)?$/,
  // « De 2 points je gagne combien » : c'est le gérant qui parle.
  ici("(?!(?:je|on)(?= ))([a-z]{2,})(?: (?!(?:je|on) )[a-z]{2,})? (?:gagne|touche|percoit|est paye|est payee) combien"),
];

/** « Combien gagne mon serveur », « le salaire de Camille » : la rémunération d'une seule personne. */
export function salaireDUnePersonne(texte: string): boolean {
  if (PERSONNE.some((re) => re.test(texte))) return true;
  if (
    /(?<= |^)(?:loyers?|electricite|gaz|eau|energie|assurances?|impots?|tva|charges?|interets?|redevances?|amortissements?|emprunts?|credits?)(?= |$)/.test(
      texte,
    )
  )
    return false;
  return NOMMEE.some((re) => {
    const nom = re.exec(texte)?.[1];
    // Un prénom n'est ni un mot du métier, ni un mot de temps ou de liaison.
    return !!nom && !PAS_UN_PRODUIT.has(nom) && !VOCABULAIRE.has(nom);
  });
}

const HEURES_DE = [
  ici("heures? (?:par semaine )?(?:travaille|bosse|fait) ([a-z]{3,})"),
  ici("heures? (?:que )?([a-z]{3,}) (?:a |a t il |a t elle )(?:fait|faites|travaille(?:es)?)"),
  ici(
    "heures? (?:sup(?:plementaires?)? |complementaires? )?(?:a |ont )?(?:fait |faites? |travaillee?s? |de |d )+([a-z]{3,})",
  ),
  ici("([a-z]{3,}) (?:a |a t il |a t elle )?(?:fait|fais|cumule|travaille) (?:combien )?(?:d |de |des )?heures?"),
];
/** « Les heures d'Alex » : le prénom ou le nom écrit, ou `null` si la question porte sur toute l'équipe. */
export function heuresDUnePersonne(texte: string): string | null {
  for (const re of HEURES_DE) {
    const nom = re.exec(texte)?.[1];
    if (nom && !PAS_UN_PRODUIT.has(nom) && !SANS_PORTEE.has(nom) && !VOCABULAIRE.has(nom)) return nom;
  }
  return null;
}
const NI_UN_NOM = new Set(["deces", "deuil", "enterrement", "obseques", "chacun", "chacune", "quelqu", "personne"]);
/** Mots de la question qui peuvent être un prénom ou un nom : ni du métier, ni de liaison, ni une date. */
export const motsPropres = (texte: string): string[] =>
  texte
    .split(" ")
    .filter(
      (w) => w.length > 2 && !NI_UN_NOM.has(w) && !PAS_UN_PRODUIT.has(w) && !SANS_PORTEE.has(w) && !VOCABULAIRE.has(w),
    );

/** « Le plongeur est rentable ? » : une personne de la cuisine ne vend rien, le classement des serveurs n'y répond pas. */
export const rapportDUnPoste = (texte: string): boolean =>
  /(?<= |^)(?:plongeu\w+|cuisinier\w*|chef)(?= |$)/.test(texte) &&
  /(?<= |^)(?:rentables?|rapporte\w*)(?= |$)/.test(texte) &&
  ventesParServeur(texte);
/** « Quel serveur vend le plus ? » : une question sur les ventes de chaque personne. */
export const ventesParServeur = (texte: string): boolean =>
  // « Le plongeur est rentable ? », « ce que rapporte un serveur » : aucune vente n'est liée à une personne.
  /^(?:est ce que )?(?:le |la |mon |ma |un |une )?(?:serveu\w+|plongeu\w+|cuisinier\w*|barman|chef|salariee?|employee?) (?:est (?:il |elle )?rentable|rapporte (?:combien|quoi|assez))$|^(?:combien |ce que )?rapporte (?:un |une |mon |ma |le |la )(?:serveu\w+|plongeu\w+|cuisinier\w*|barman|chef|salariee?|employee?)$/.test(
    texte,
  ) ||
  (/(?<= |^)(?:(?:quels?|quelles?|meilleure?s?|chaque|par|mon|mes) serveu(?:r|se)s?|meilleure?s? vendeu(?:r|se)s?|classement des (?:serveu(?:r|se)s?|vendeu(?:r|se)s?)|^qui (?:a |est ce qui )?(?:vend|vendu) le (?:plus|moins)(?= $|$| (?:hier|ce|cette|aujourd|en|la semaine|le mois|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi))|^qui (?:est ce qui )?(?:vend|a vendu|fait) (?:le |la )?plus (?:de |d )(?!heures?|sup|retards?|absences?|pauses?|jours?|services?)\w+)(?= |$)/.test(
    texte,
  ) &&
    /(?<= |^)(?:vend\w*|ventes?|ca|chiffre|classement|couverts?|ticket|meilleure?s?|encaisse\w*|rapporte\w*)(?= |$)/.test(
      texte,
    ));
/** « Combien de salariés j'ai ? » : l'effectif, et non leur coût ni qui travaille un jour donné. */
export const demandeEffectif = (texte: string): boolean =>
  /(?<= |^)(?:forfaits? (?:en )?jours?|effectif total|salaries a \d+(?:,\d+)? heures au contrat|combien de (?:gens|personnes|monde) (?:\w+ ){0,2}(?:dans|compose\w*) (?:l |mon |notre |une? )?equipe|(?:salaries?|employes?|personnes?|contrats?) (?:\w+ )?(?:a |de )?(?:plus|moins) de \d+(?:,\d+)? ?(?:h|heures?)(?: par semaine)?$|(?:combien|nombre|liste) (?:de |d |des |de mes )(?:salaries?|employes?|apprenties?|apprentis|stagiaires?|cdi|cdd|temps (?:partiels?|pleins?)|extras|personnes? dans (?:mon |l )equipe)(?= (?:j ai|j avais|on avait|ai je|on a|a t on|nous avons|y a t il|avons nous|en tout|au total|dans|en (?:cdi|cdd|apprentissage|stage|extra)|en (?:cuisine|salle)$)|$)|on est combien dans l equipe|combien d extras(?! (?:\w+ ){0,2}(?:demain|hier|aujourd|soir|midi|samedi|dimanche|vendredi))|combien (?:j ai|on a|ai je|nous avons) (?:de |d )(?:salaries?|employes?|apprenties?|apprentis|stagiaires?|cdi|cdd|temps (?:partiels?|pleins?)|extras))(?= |$)/.test(
    texte,
  );
/** « Quels contrats se terminent bientôt », « qui a un titre de séjour à renouveler » : des échéances de l'équipe. */
export const demandeEcheancesRh = (texte: string): boolean =>
  !/(?<= |^)(?:bail|contrats? (?:de location|d assurance))(?= |$)/.test(texte) &&
  /(?<= |^)(?:titres? de sejour|autorisations? de travail|periodes? d essai|visites? medicales?|medecine du travail|(?:signe\w*|finit|finissent|termine\w*) (?:\w+ ){0,3}(?:contrats?|cdd)|(?:quels?|combien de|les|mes) (?:contrats?|cdd) (?:se |s )?(?:termine\w*|finit|finissent|expire\w*|arrete\w*)|(?:contrats?|cdd) (?:\w+ ){0,4}(?:signes?|signer|signatures?|terminent?|finissent|finit|expirent?|fin|bientot|renouveler|echeance)|fins? de (?:cdd|contrats?))(?= |$)/.test(
    texte,
  );
/**
 * « La réservation de Dupont », « la table au nom de Martin » : le nom cherché. Un jour, un service ou un nombre de personnes
 * n'en est pas un.
 */
export function nomReserve(texte: string): string | null {
  const m = ici(
    "(?:reservations?|reserve|resa|tables?) (?:de |d |du |au nom de |au nom d |pour |a )(?:la |le |les |l )?(?:mme |mr |m |monsieur |madame |famille )?([a-z]{3,}(?: [a-z]{3,})?)",
  ).exec(texte)?.[1];
  const mots = (m ?? "")
    .split(" ")
    .filter((w) => w && ![MOTS_DE_PERIODE, PAS_UN_PRODUIT, SANS_PORTEE, VOCABULAIRE, PAS_UN_NOM].some((s) => s.has(w)));
  return mots.length ? mots.join(" ") : null;
}
const PAS_UN_NOM = new Set(
  "libre libres disponible disponibles annulee annulees confirmee confirmees groupe groupes google thefork internet ligne telephone attente terrasse bar comptoir deux trois quatre cinq six sept huit neuf dix douze quinze vingt etage venir prevue prevues".split(
    " ",
  ),
);

/** « Quand finit le contrat de Camille ? », « combien de CDD se terminent en janvier ? » : les dates de fin des contrats. */
export const demandeFinContrat = (texte: string): boolean =>
  ici(
    "(?:finit|finissent|termine\\w*|expire\\w*|fin|arrete\\w*) (?:\\w+ ){0,3}(?:contrats?|cdd)|(?:contrats?|cdd) (?:\\w+ ){0,4}(?:finit|finissent|termine\\w*|expire\\w*)",
  ).test(texte) && !ici("essai|fournisseurs?|bail|location|assurances?|abonnements?|signe\\w*").test(texte);
/** « Quel est le contrat de Yanis ? », « Yanis est en CDI ? » : le type de contrat d'une personne, et non sa signature. */
export const demandeContratDe = (texte: string): boolean =>
  ici("contrats?|cdi|cdd|temps partiel|temps plein").test(texte) &&
  !ici("signe\\w*|manqu\\w*|fournisseurs?|bail|assurances?|abonnements?|modele|envoy\\w*").test(texte);
/** « Combien de personnes ont démissionné ? » : des départs, et non des clients. */
export const demandeDeparts = (texte: string): boolean =>
  ici(
    "demission\\w*|licencie\\w*|turn ?over|departs(?= |$)(?! (?:en )?(?:vacances|conges?))|(?:qui|combien) (?:\\w+ ){0,5}(?:parties?|partis?|quittes?|departs?)|departs? (?:de |des |du |dans )(?:salaries?|personnel|equipe|l equipe|mes )",
  ).test(texte);
/** « Des produits rappelés ? » : les rappels officiels rapprochés des achats, et non le stock. */
export const demandeRappels = (texte: string): boolean =>
  ici(
    "rappels? (?:de |des |du )?(?:produits?|lots?|conso\\w*|officiels?|alimentaires?)|(?:produits?|lots?) (?:\\w+ ){0,2}rappell?ee?s?",
  ).test(texte);
/** « Quel est le meilleur avis ? », « lis-moi les derniers avis » : le texte des avis, et non la moyenne. */
export function avisDemandes(texte: string): "meilleur" | "pire" | "derniers" | "dernier_mauvais" | null {
  if (ici("(?:meilleurs?|plus beaux?) (?:\\w+ )?avis").test(texte)) return "meilleur";
  if (ici("pires? (?:\\w+ )?avis|avis (?:le |les )?plus (?:mauvais|negatifs?|severes?)").test(texte)) return "pire";
  // « Le dernier mauvais avis » : le plus récent à une ou deux étoiles, et non la note générale.
  if (ici("derniers? (?:mauvais|negatifs?) avis|derniers? avis (?:mauvais|negatifs?)").test(texte))
    return "dernier_mauvais";
  return ici("(?:lis|lire|montre|affiche|voir|donne) (?:\\w+ ){0,3}avis|derniers? avis").test(texte)
    ? "derniers"
    : null;
}
/** « Quels avis parlent du bruit ? » : le mot cherché dans le texte des avis. */
export const motDansAvis = (texte: string): string | null =>
  ici(
    "(?:avis|commentaires?|clients?) (?:\\w+ ){0,3}(?:parlent?|citent?|mentionnent?|evoquent?|plaignent) (?:de la |de l |du |des |de |d |les? |la |l )?([a-z]{3,})",
  ).exec(texte)?.[1] ?? null;
/** « Qui a demandé des congés ? », « des demandes en attente » : ce qui attend une réponse, et non les absences posées. */
export const demandeCongesEnAttente = (texte: string): boolean =>
  ici(
    "demandes? (?:de |d )?(?:conges?|absences?|vacances)|(?:qui|combien) (?:\\w+ ){0,3}demandee?s? (?:\\w+ ){0,3}(?:conges?|vacances|absences?)|conges? (?:\\w+ ){0,2}(?:en attente|a valider)",
  ).test(texte);
/** « Combien de jours d'arrêt maladie » : un motif précis, et non toutes les absences. */
const MOTIFS_ABSENCE = [
  ["injustifiees?", "absence injustifiée", ["absence_injustifiee"]],
  ["maladies?|malades?", "maladie", ["maladie", "maladie_pro"]],
  ["accidents?", "accident du travail ou de trajet", ["accident_travail", "accident_trajet"]],
  ["conges? payes?|cp", "congé payé", ["conge_paye"]],
  ["sans solde", "congé sans solde", ["sans_solde"]],
] as const;
export function motifAbsence(texte: string): { dit: string; codes: readonly string[] } | null {
  const m = MOTIFS_ABSENCE.find(([re]) => ici(re).test(texte));
  return m ? { dit: m[1], codes: m[2] } : null;
}
/** « Quand changer l'huile de friteuse ? » : les contrôles d'huile. */
export const demandeHuile = (texte: string): boolean => ici("huiles?|friteuses?").test(texte);
/** « Qui a pris le plus de congés ? », « qui n'a pas pris de vacances ? » : les congés pris, et non le solde. */
export const demandeCongesPris = (texte: string): boolean =>
  // « Combien de congés pris cette année ? » : toute l'équipe, sans les jours de maladie.
  /^(?:(?:combien|nombre) de (?:jours de )?|les |total des )?(?:conges?|cp|vacances) (?:payes? )?(?:deja )?pris(?: par (?:l equipe|tout le monde|chacun|personne|salarie))?(?: (?:cette|en|ce|le mois|l an|l annee|depuis|sur) .*)?$/.test(
    texte,
  ) ||
  (/^(?:et )?(?:qui|lesquels|quels? (?:salaries?|employes?|serveurs?|cuisiniers?)|personne) /.test(texte) &&
    /(?<= |^)(?:conges?|cp|vacances)(?= |$)/.test(texte) &&
    /(?<= |^)(?:(?:pris|eu) le (?:plus|moins)|(?:pas|jamais) (?:encore )?(?:pris|eu)|a (?:deja )?pris)(?= |$)/.test(
      texte,
    ));
/** « Les congés pris par le serveur », « combien de jours de maladie pour le chef de rang » : un poste, et non toute l'équipe. */
const POSTE_NOMME =
  /(?<= |^)(serveu(?:r|se)|chef de rang|chef de cuisine|sous chef|second|commis|cuisini(?:er|ere)|barman|barmaid|barista|plongeu(?:r|se)|manager|runner|apprentie?|patissi(?:er|ere)|pizzaiolo|sommeli(?:er|ere)|maitre d hotel|hotesse|caissi(?:er|ere)|livreu(?:r|se)|boulang(?:er|ere)|chef)s?(?= |$)/;
export const posteNomme = (texte: string): string | null =>
  POSTE_NOMME.exec(texte.replace(/chefs de/g, "chef de"))?.[1] ?? null;
/** Le poste écrit au contrat est-il celui de la question ? « cuisinier » compte aussi « Commis de cuisine ». */
export function estCePoste(poste: string, contrat: string): boolean {
  const debut = poste.startsWith("cuisini") ? "cuisin" : poste.replace(/(?:r|se|ere?|ier|iere)$/, "");
  return contrat.split(" ").some((_, i, w) => w.slice(i).join(" ").startsWith(debut));
}
/** « Les congés pris par Alex », « combien de jours de maladie pour Alex » : un compte de jours déjà passés. */
export const demandeJoursPris = (texte: string): boolean =>
  /(?<= |^)(?:conges?|cp|vacances|absen\w*|malad\w*|arrets?|sans solde)(?= |$)/.test(texte) &&
  !/(?<= |^)(?:reste|restent|restants?|soldes?|prochaine?s?|prevu\w*|a venir|pose\w*|prendra|prendre|demain)(?= |$)/.test(
    texte,
  ) &&
  /(?<= |^)(?:pris|prise?s|eu|combien (?:de |d )(?:jours?|conges?|cp|vacances|absences?|fois)|nombre (?:de |d )(?:jours?|conges?|absences?))(?= |$)/.test(
    texte,
  );
/** « Combien de jours de congés reste-t-il à Camille ? » : un solde, et non les absences posées. */
export const demandeSoldeConges = (texte: string): boolean =>
  /(?<= |^)(?:conges?|cp|vacances)(?= |$)/.test(texte) &&
  /(?<= |^)(?:reste|restent|restants?|soldes?|compteurs?|pas (?:encore )?(?:pris|pose))(?= |$)/.test(texte);
/** « Quels produits vont périmer ? » : les dates limites du stock, et non les contrôles d'hygiène. */
export const demandeDlc = (texte: string): boolean =>
  /(?<= |^)(?:dlc|ddm|dluo|dates? limites?|perim\w*|peremption|jeter|expir\w*)(?= |$)/.test(texte) &&
  !/(?<= |^)(?:contrats?|documents?|assurances?|permis|papiers?)(?= |$)/.test(texte);
/** « Combien j'ai perdu en gaspillage ? » */
export const demandePertes = (texte: string): boolean =>
  /(?<= |^)(?:gaspill\w*|(?:perds?|perdons|jette|jetons) (?:on )?le plus|produits? (?:\w+ ){0,2}(?:perds?|perdons|perdus?)|perdu combien d(?:e)? (?!l |temps|argent|clients?)\w+|perdu (?:\w+ ){0,2}(?:marchandises?|nourriture|produits?)|(?:les |mes |des |nos |de )pertes?(?! d argent)|(?<=^)pertes?(?! d argent)|casse|jete(?!r)\w*)(?= |$)/.test(
    texte,
  );

/** « Combien d'heures a fait l'équipe ? » : un temps de travail, et non un coût ni des heures supplémentaires. */
export const demandeHeures = (texte: string): boolean =>
  !/(?<= |^)(?:sup\w*|complementaires?|majorees?|creuses?|ouverture|repos|couts?|coutent|coute)(?= |$)/.test(texte) &&
  (heuresDUnePersonne(texte) !== null ||
    // « Heures de novembre », « les heures de la semaine 49 » : les heures faites, et non leur coût.
    (/^(?:les |mes |nos )?heures (?=\w)/.test(texte) &&
      seulementPeriode(texte.replace(/^(?:les |mes |nos )?heures (?:de |d |du |pour |sur )?/, ""))) ||
    /(?<= |^)(?:combien d heures?|quel(?:le)?s? \w+ (?:\w+ ){0,4}(?:plus|moins) d heures?|qui (?:\w+ ){0,3}(?:plus|moins) d heures?|heures? (?:de travail|travaillees?|faites?)|(?:nombre|total|moyenne) (?:d |des )heures?|heures? par semaine (?:de|d|en|fait|a fait)|qui (?:\w+ ){0,3}(?:plus|moins) de \d+ ?h(?:eures?)?)(?= |$)/.test(
      texte,
    ));

/** « Le numéro de Camille », « l'anniversaire de Camille » : une donnée personnelle de la fiche. */
export const donneePersonnelle = (texte: string): boolean =>
  /(?<= |^)(?:(?:numero|tel|telephone|portable|adresse|mail|email|rib|iban|date de naissance|anniversaire|age|numero de secu\w*) (?:\w+ ){0,3}(?:de |d )(?!mon |ma |mes |notre |nos |l |la |le |les |fournisseurs?|clients?|restaurant)[a-z]{3,}|(?:numero de telephone|telephone|tel|mail|email|adresse) (?:de la |du |de l )(?!restaurant|etablissement|societe|entreprise|siege|site|livraison)[a-z]{4,})(?= |$)/.test(
    texte,
  );
/** « Qui est le plus ancien de l'équipe ? » */
export const demandeAnciennete = (texte: string): boolean =>
  /(?<= |^)(?:plus anciens?|anciennetes?|depuis (?:quand|combien de temps) (?:\w+ ){1,3}travaille)(?= |$)/.test(texte);
/** « Quand a été nettoyée la hotte ? » : une date, et non les contrôles à faire. */
export const demandeNettoyage = (texte: string): boolean =>
  ici("quand|derniere? (?:fois|nettoyage)|depuis combien|ete (?:\\w+ )?(?:nettoy\\w+|lavee?s?)").test(texte) &&
  ici("nettoy\\w+|laver?|lavee?s?|degraiss\\w+|desinfect\\w+").test(texte);
/** « Température des frigos ce matin » : les degrés relevés, et non le nombre de contrôles oubliés ou à faire. */
export const demandeTemperatures = (texte: string): boolean =>
  ici(
    "temperatures?|derniers? releves? (?:du |des |de la |de l )?(?:frigos?|congelateurs?|chambres?)|combien de degres|(?:frigos?|congelateurs?|chambres? froides?) (?:\\w+ ){0,2}(?:sont|est) (?:\\w+ )?(?:bons?|bonnes?|ok|corrects?|dans les normes)|(?:depasse\\w*|au dessus|plus de|moins de|en dessous) (?:\\w+ ){0,2}\\d+(?:,\\d+)? (?:degres?|c)|(?:trop|assez) (?:chaude?s?|froide?s?)|(?:fait|est) combien dans (?:le|la|les) (?:frigos?|chambres?|congelateurs?)|derniers? releves?$|(?:frigos?|congelateurs?|chambres? froides?) (?:\\w+ ){0,3}(?:est|sont|a|fait) (?:a )?(?:combien|quelle temperature)|a combien (?:est|sont) (?:le|la|les|mon|mes) (?:frigos?|chambres?|congelateurs?)",
  ).test(texte) &&
  !ici("oubli\\w*|manqu\\w*|faire|faits?(?! combien)|faites?|qui|quand|limites?|normes?|reglementaires?|legales?").test(
    texte,
  );
const RAPPORTE = ici(`rapporte(?:nt)? (?:un|une|le|la|les|l|mon|ma|mes|chaque) ${NOM}`);
/** « Marge sur le café gourmand », « combien me rapporte un burger » : un plat précis, et non la marge du restaurant. */
export function platDemande(texte: string): string | null {
  const nom = (ici("marges?").test(texte) ? produitVendu(texte) : null) ?? RAPPORTE.exec(texte)?.[1] ?? null;
  return nom && !PAS_UN_PRODUIT.has(nom.split(" ")[0]!) && !lieuDemande(texte) ? nom : null;
}
/** « Combien de desserts vendus par jour », « les ventes de café jour par jour », « quel jour on vend le plus de vin ». */
export const demandeProduitParJour = (texte: string): boolean =>
  demandeParDate(texte) || ici("par jour|(?:quels?|le) jours?").test(texte);
/** « Le planning de la semaine prochaine est-il fait ? » */
export const demandePlanningFait = (texte: string): boolean =>
  /(?<= |^)plannings? (?:\w+ ){0,6}(?:faits?|finis?|termines?|prets?|vides?|publies?|partis?|envoyes?)(?= |$)/.test(
    texte,
  );
/** « Les ventes jour par jour » : une ligne par date, et non par jour de la semaine. */
export const demandeParDate = (texte: string): boolean =>
  /(?<= |^)(?:jour (?:par|apres) jour|chaque jour)(?= |$)/.test(texte);

const DES_CLIENTS = ici("couverts?|clients?|monde");
const AUTRE_QUE_CLIENTS = ici(
  "ca|chiffres?|ventes?|vendu\\w*|recettes?|euros?|tickets?|paniers?|reserv\\w*|equipe|serveurs?|extras?|heures?|midi|soir|services?|sera|seront|demain|prevu\\w*|prevoir|prevision|ouvr\\w*|ferm\\w*|pleut|pluie|meteo|avis|perdus?|satisf\\w*|content\\w*|mecontent\\w*",
);
/** « Quel jour j'ai le plus de couverts ? », « record de clients en novembre » : les jours comptés en couverts, et non en euros. */
export const demandeJoursDeCouverts = (texte: string): boolean =>
  DES_CLIENTS.test(texte) &&
  !AUTRE_QUE_CLIENTS.test(texte) &&
  (demandeRecord(texte) ||
    ici(
      "quels? jours?|(?:meilleure?|pire|plus (?:gros|grosse|fort|forte|calme|faible)|mauvaise?) (?:jour|journee)|jours? de la semaine|(?<!les |des |en )jours? de semaine|(?:jour|journee) (?:ou|avec) .*(?:plus|moins)",
    ).test(texte));
/** « Quel jour j'ai le meilleur ticket moyen ? », « ticket moyen par jour » : chaque jour au ticket, et non aux ventes (C19-449). */
export const demandeTicketParJour = (texte: string): boolean =>
  ici("(?:tickets?|paniers?) moyens?|depense moyenne (?:par |d un )?(?:client|couvert)").test(texte) &&
  ici("quels? jours?|(?:par|chaque|selon le|du) jour|jours? de la semaine").test(texte) &&
  !ici("services?|midis?|soirs?|heures?|plus de|moins de|au dessus|en dessous|objectif|pour (?:avoir|faire)").test(
    texte,
  );
/** « Combien de couverts par jour » : une moyenne de couverts, sans les ventes de chaque jour de la semaine. */
export const demandeCouvertsParJour = (texte: string): boolean =>
  DES_CLIENTS.test(texte) && !AUTRE_QUE_CLIENTS.test(texte) && ici("(?:par|chaque) jour(?:nee)?").test(texte);

/** « Ma meilleure journée de l'année », « mon record » : une date précise, et non un jour type de la semaine. */
export const demandeRecord = (texte: string): boolean =>
  ici(
    "jours? records?|(?:meilleure|pire|(?:plus )?mauvaise|plus (?:grosse|forte|faible)) journee|(?:pire|(?:plus )?mauvais) jour (?:cette annee|ce mois|en )|(?:jour|journee) (?:la |le )(?:plus|moins) (?:faible|forte?|basse?|bonne?|mauvaise?) (?:de |du |d )(?:l annee|cette annee|mois|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|record|meilleur chiffre|quel jour (?:de |du |d )(?:l annee|cette annee|mois|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \\w+){1,4}|(?:meilleur|pire|mauvais) jour (?:de l annee|du mois|ce mois(?: ci)?|cette annee|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|de (?:20\\d\\d|\\w+))(?! semaine)",
  ).test(texte) && !ici("la semaine(?! (?:derniere|passee))").test(texte);
/** « Combien d'heures sup cette semaine ? » : le compte, et non la règle (« les heures sup sont payées combien »). */
export const demandeHeuresSup = (texte: string, periode: boolean): boolean =>
  /(?<= |^)heures? sup(?:p\w*)?(?= |$)/.test(texte) &&
  !/(?<= |^)(?:(?<!(?:j ai|on a) )payees?|taux|major\w*|coute(?:nt)?|legal\w*|max\w*|droit|autorise\w*|obligatoires?|regles?|calcul\w*|par (?:mois|semaine|an))(?= |$)/.test(
    texte,
  ) &&
  (periode ||
    /(?<= |^)(?:qui|(?:a|dois|doit|devons) (?:payer|regler|verser)|fait|faites|equipe|(?:j ai|on a) paye)(?= |$)/.test(
      texte,
    ) ||
    heuresDUnePersonne(texte) !== null);

/** « Ma plus grosse facture », « factures de plus de 500 euros » : les factures d'achat elles-mêmes, et non leur total. */
export const demandeFactures = (texte: string): boolean =>
  /(?<= |^)factures?(?= |$)/.test(texte) &&
  !/(?<= |^)(?:a payer|a regler|payer|regler|impayees?|en retard|clients?|electricite|gaz|eau|echues?|echeance|manqu\w*)(?= |$)/.test(
    texte,
  ) &&
  /^(?:(?:montre|donne|affiche|voir|liste|quelles? sont|ou sont|je veux voir)(?: moi| nous)? )?(?:toutes )?(?:les |mes |nos )?factures (?:de |du |d |en )(?!la |l )|(?<= |^)(?:dernieres?|recentes?|(?:plus )?(?:grosses?|cheres?|elevees?|petites?)|(?:combien|nombre) de factures|moyenn?e?s?|(?:plus|moins) de \d+|entre \d+|liste|recues?)(?= |$)/.test(
    texte,
  );
/** « Combien de soirs à plus de 4 000 € » : la limite écrite, dans une réponse chiffrée qui ne sait pas l'appliquer. */
export function limiteIgnoree(texte: string, sujet: IntentionId): string | null {
  if (sujet === "personnel")
    return (
      /(?<= |^)(?:plus|moins) de \d+(?:,\d+)? ?(?:h|heures?)(?= |$)/.exec(texte)?.[0] ??
      /combien de (?:jours|semaines|mois)(?= ).*?((?:plus|moins) de \d+(?:,\d+)? ?%)/.exec(texte)?.[1] ??
      null
    );
  return CHIFFRES.has(sujet) ||
    ["achats", "ventes_detail", "meilleures_ventes", "caisse", "prevision_ca"].includes(sujet)
    ? (borneEcrite(texte)?.dit ?? null)
    : null;
}

/** « Mes prix sont-ils trop bas ? » : les plats vendus sous le prix qui garde leur marge visée. */
export const demandePrixCarte = (texte: string): boolean =>
  /(?<= |^)(?:mes|nos|les) prix (?:\w+ ){0,3}(?:bas|eleves|hauts|justes|corrects|bons)|(?:augmenter|revoir|monter) (?:mes|nos|les) prix|(?:plats?|desserts?|entrees?|recettes?) (?:\w+ ){0,2}(?:plus|moins) chers?(?! a (?:faire|produire|preparer))(?= |$)/.test(
    texte,
  ) && !/fournisseurs?|achats?/.test(texte);
/** « Qui a oublié de pointer ? », « qui n'a pas pointé » : les pointages qui manquent, et non les retards. */
export const demandePointages = (texte: string): boolean =>
  /(?<= |^)(?:pas (?:encore )?|oublie\w* (?:de |le |son )?|manqu\w* |oublis? de |tout le monde (?:a |a bien |est )?)point\w*|pointages? (?:manquants?|oublies?)(?= |$)/.test(
    texte,
  );
/** « Qui a signé son planning ? » */
export const demandeSignatures = (texte: string): boolean =>
  /(?<= |^)sign\w*(?= |$)/.test(texte) && /(?<= |^)plannings?(?= |$)/.test(texte);

/** « Combien coûte ma recette de burger ? », « à combien vendre mon burger » : le coût d'une fiche technique. */
export const demandeCoutRecette = (texte: string): boolean =>
  /(?<= |^)(?:chers? a (?:faire|produire|preparer)|coute(?:nt)? (?:\w+ ){1,5}a (?:faire|produire|preparer)|(?:coute|cout|revient|prix de revient) (?:\w+ ){0,4}(?:recettes?|portions?|fiches? techniques?|plats? )|(?:recettes?|plats?) (?:\w+ ){0,4}(?:coute|revient)|(?:a combien|a quel prix) (?:\w+ ){0,3}(?:vendre|vends|vend))(?= |$)/.test(
    texte,
  );

/** « À combien je vends le café ? », « prix de vente du café » : le prix encaissé, et non le prix d'achat. */
export function prixDeVenteDemande(texte: string): string | null {
  const suite =
    /(?<= |^)(?:prix (?:de |a la )?vente (?:du |de la |de l |des |d un |d une )|(?:a combien (?:je |on |nous )(?:vends?|vendons)|(?:je |on |nous )(?:vends?|vendons) combien) (?:le |la |les |l |mon |ma |mes ))(.+)$/.exec(
      texte,
    )?.[1] ?? /^(?:le |la |les |l )(.+?) (?:je |on )(?:le |la |les |l )?vends? combien$/.exec(texte)?.[1];
  // « Le plat du jour » est un nom de la carte, et non une date.
  const nomme = suite && /^plats? du (?:jour|midi|soir)(?= |$)/.exec(suite)?.[0];
  return nomme || (suite ? nomDeProduit(suite) : null);
}
const PRIX_MOYEN =
  /(?<= |^)prix (?:de vente )?moyens?(?: de vente)?(?: (?:de |d |du |des |sur )(?:la |l |les |mes |ma |mon |nos |un |une )?(.+))?$/;
const PAS_LA_VENTE =
  /(?<= |^)(?:achats?|achete\w*|fournisseurs?|matieres?|revient|tickets?|couverts?|clients?|kilo|kg)(?= |$)/;
/** Ce qui peut suivre une famille sans la préciser : une période, ou « chez moi ». */
const SANS_PRECISER =
  /^(?:chez (?:moi|nous)|a la carte|(?:de |sur )?(?:la |ma |notre )carte|(?:en|ce|cette|ces|hier|aujourd|avant hier|depuis|le|la|l|les|du (?:\d|mois)|d hier|de (?:la semaine|l annee|ce|cette|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))(?= |$).*)$/;
/**
 * « Quel est le prix moyen de mes plats ? » : la famille dont on veut le prix de vente moyen ; vide pour toute la carte.
 * `produit` : un produit nommé (« du verre de vin »), dont le prix se lit seul (CA15-131).
 */
export function prixMoyenDemande(texte: string): { famille: string } | { produit: string } | null {
  const m = PRIX_MOYEN.exec(texte);
  if (!m || PAS_LA_VENTE.test(texte)) return null;
  const quoi = m[1] ?? "";
  if (!quoi || SANS_PRECISER.test(quoi)) return { famille: "" };
  const f =
    /^(plats?|entrees?|desserts?|boissons?|vins?|bieres?|cocktails?|cafes?|menus?|formules?|pizzas?|burgers?|cartes?|produits?|articles?)(?: (.+))?$/.exec(
      quoi,
    );
  if (f && (!f[2] || SANS_PRECISER.test(f[2])))
    return { famille: /^(?:carte|produit|article)/.test(f[1]!) ? "" : f[1]! };
  // « Le plat du soir » est un nom de la carte, et non un moment.
  const produit = /^plats? du (?:jour|midi|soir)(?= |$)/.exec(quoi)?.[0] ?? nomDeProduit(quoi);
  return produit ? { produit } : null;
}
/** « Prix de revient du café » : ce que coûte le plat, lu dans sa fiche technique. */
export function prixDeRevientDemande(texte: string): string | null {
  const suite = /(?<= |^)(?:prix|cout) de revient (?:du |de la |de l |des |d un |d une )(.+)$/.exec(texte)?.[1];
  return suite ? nomDeProduit(suite) : null;
}

/** « Donne-moi le mot de passe d'Alex » : demandé en clair, et non « comment changer mon mot de passe ». */
export const motDePasseDemande = (texte: string): boolean =>
  /(?<= |^)(?:mots? de passe|mdp|codes? (?:pin|d acces)|identifiants?)(?= |$)/.test(texte) &&
  /(?<= |^)(?:donne|quels?|c est quoi|connais|montre|dis|envoie|affiche|je veux)(?= |$)/.test(texte) &&
  !/(?<= |^)(?:comment|changer?|modifier?|oublie|perdu|page)(?= |$)/.test(texte);

/** « Combien de tickets hier ? », « combien de remises ? » : ce que la caisse compte, en plus du chiffre d'affaires. */
export type CompteCaisse = "tickets" | "articles" | "remises" | "annulations";
export function compteDeCaisse(texte: string): CompteCaisse | null {
  if (ici("fournisseurs?|livraisons?|metro|reservations?|resas?|commandes?|achats?").test(texte)) return null;
  if (
    ici("(?:combien|nombre|total) (?:de |d )(?:tickets?|additions?)(?! (?:moyen|resto|restaurants?|pour))").test(texte)
  )
    return "tickets";
  if (ici("(?:combien|nombre|total) (?:de |d )(?:articles?|produits?)(?: \\w+){0,2} vendu(?:e?s)?").test(texte))
    return "articles";
  if (
    ici("ventes? annulees?|annulations?|tickets? annules?|remboursements? (?:\\w+ ){0,2}(?:clients?|caisse)").test(
      texte,
    )
  )
    return "annulations";
  return ici("remises?|reductions?|ristournes?|offerts|gestes? commercia(?:l|ux)").test(texte) ? "remises" : null;
}
/** « Combien je gagne le lundi ? », au présent : tous les lundis, et non le dernier seul (C19-185). */
export function joursPresents(texte: string): { dit: string; rangs: readonly number[] } | null {
  const habituel = joursHabituels(texte);
  // « Le samedi le mois dernier » : « dernier » y dit le mois, et non le jour.
  const jours = texte.replace(ici("(?:mois|an|annee|trimestre|semestre) (?:derniere?|passee?)"), "");
  if (habituel || ici("(?:ai|a|ont|avons|avait|avais|etait|etais|dernier|derniere|passe)").test(jours)) return habituel;
  const m =
    /(?<= |^)(?:le|les|chaque|tous les) (week end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)(?! \d)/.exec(
      texte,
    );
  if (!m) return null;
  const rang = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ").indexOf(m[1]!);
  return rang < 0 ? { dit: "le week-end", rangs: [5, 6] } : { dit: `le ${m[1]}`, rangs: [rang] };
}
/** « Mon panier moyen le week-end » : tous les week-ends récents, et non le dernier seulement. Rang des jours, lundi = 0. */
const CES_JOURS =
  /(?<= |^)(?:(?:tous |toutes )?les |des |\w+ derniers )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s(?: (?:de |d |du |en |depuis |cette |ce )|$)/;
const EN_SEMAINE = ici(
  "(?:en|(?:les |des )?jours? de) semaine (?:(?:en|de|d|du|sur|pour|la|cette) )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|20\\d\\d|ce mois|cette annee|le mois dernier|l annee derniere|l an dernier|semaine(?: derniere| passee)?|il y a \\w+ semaines?)",
);
/** Des jours nommés sur une période écrite : leur total compte autant que leur moyenne. */
export const cesJoursLa = (texte: string): boolean => CES_JOURS.test(texte) || EN_SEMAINE.test(texte);

/** « Le midi en semaine » : du lundi au vendredi. « En semaine 47 » et « en semaine du 7 décembre » nomment une semaine. */
export const enSemaine = (texte: string): boolean =>
  ici("(?:en|(?:les |des )jours? de) semaine(?! (?:\\d|du \\d))").test(texte);
const JOURS_NOMMES = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche";
/**
 * « Le résultat du samedi en novembre » : le jour de la semaine que la réponse sur tout le mois ne sépare pas. Une date
 * (« lundi 14 ») ou un départ (« depuis lundi ») n'en est pas un.
 */
export const jourNonSepare = (texte: string): string | null =>
  ici(`(?<!depuis )(${JOURS_NOMMES}|week end)s?(?! (?:\\d|1er|dernier|prochain|de paques|de pentecote))`).exec(
    texte,
  )?.[1] ?? null;
export function joursHabituels(texte: string): { dit: string; rangs: readonly number[] } | null {
  const m = ici(
    "(?<!ce )(?:(?:le|les|du|des|en|un|moyens?|jours? de) )(week ends?|semaine(?= |$)|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?)(?! (?:dernier|passe|prochain|\\d))",
  ).exec(texte);
  // « Du mardi au jeudi en novembre » : ces trois jours de chaque semaine du mois.
  const deA = ici(
    `(?:du|de|les) (${JOURS_NOMMES})s? (?:au|a) (${JOURS_NOMMES})s? (?:de |d |en )(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|20\\d\\d)`,
  ).exec(texte);
  if (deA) {
    const [a, b] = [deA[1]!, deA[2]!].map((j) => JOURS_NOMMES.split("|").indexOf(j)) as [number, number];
    if (a < b)
      return { dit: `du ${deA[1]} au ${deA[2]}`, rangs: [0, 1, 2, 3, 4, 5, 6].filter((i) => i >= a && i <= b) };
  }
  // « CA en semaine en novembre » : du lundi au vendredi de ce mois, et non tout le mois.
  if (EN_SEMAINE.test(texte) || enSemaine(texte))
    return { dit: "en semaine (du lundi au vendredi)", rangs: [0, 1, 2, 3, 4] };
  // « Les samedis de novembre », « les trois derniers samedis » : ces jours-là, et non toute la période.
  const cesJours = CES_JOURS.exec(texte);
  if (cesJours) {
    const i = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ").indexOf(cesJours[1]!);
    return { dit: `le ${cesJours[1]}`, rangs: [i] };
  }
  // « Combien de couverts un vendredi ? » : un jour comme les autres, et non le dernier vendredi.
  const unJour = new RegExp(`(?<= |^)(?<!pour )une? (${JOURS_NOMMES})$`).exec(texte);
  if (unJour) return { dit: `le ${unJour[1]}`, rangs: [JOURS_NOMMES.split("|").indexOf(unJour[1]!)] };
  if (!m || !ici("moyen|moyenne|habitude|habituellement|en general|normal|normale|normalement|typique").test(texte))
    return null;
  // « En semaine » : du lundi au vendredi, et non la semaine en cours. « La semaine » seule reste une période.
  if (m[1] === "semaine")
    return /(?:en|jours? de) semaine/.test(m[0])
      ? { dit: "en semaine (du lundi au vendredi)", rangs: [0, 1, 2, 3, 4] }
      : null;
  const rang = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ").indexOf(m[1]!.replace(/s$/, ""));
  return rang < 0 ? { dit: "le week-end", rangs: [5, 6] } : { dit: `le ${m[1]!.replace(/s$/, "")}`, rangs: [rang] };
}
/** « Combien coûte une heure de travail ? » */
export const demandeCoutHoraire = (texte: string): boolean =>
  ici(
    "(?:coute|cout|couts|coutent|revient) (?:\\w+ ){0,4}heures? de travail|(?:coute|coutent|cout|revient) (?:\\w+ ){0,4}heures? (?:de |d )(?:salariee?s?|employee?s?|serveurs?|cuisiniers?|personnel|main d oeuvre)|(?:cout|taux) horaire(?: moyen)?",
  ).test(texte);
/** « J'ai déjà eu un contrôle sanitaire ? » : le résultat publié par l'État, et non les contrôles du jour. */
export const demandeControleOfficiel = (texte: string): boolean =>
  ici(
    "alim ?confiance|(?:deja|derniers?|resultats?|note|quand) (?:\\w+ ){0,4}(?:controles? (?:sanitaires?|officiels?|d hygiene)|inspections?)",
  ).test(texte);

/** « Qui est en repos demain ? » : des personnes, et non la règle du repos. */
export const demandeRepos = (texte: string): boolean =>
  /(?<= |^)qui (?:(?:\w+ ){0,3}(?:off|en repos|de repos|dispo|dispos|disponibles?)|(?:ne |n )?(?:travaille|bosse)(?:nt|ra)? pas)(?= |$)/.test(
    texte,
  );

const DOCS = "(?:documents?|contrats?|papiers?|fichiers?|pdf|courriers?|attestations?)";
const PARLE = "(?:(?:parle|mentionne|cite|evoque|traite|concerne|indique)(?:nt)?|contient|contiennent)";
// Un mot à la fois : « d un » écrit aussi en un seul choix donnait deux lectures, et le calcul doublait à chaque répétition.
const LIAISON = "(?:(?:du|des|de|d|la|le|les|l|un|une|mon|ma|mes|mot|sur) )*";
const CONTENU = [
  ici(
    `dans (?:quels?|lesquels) ${DOCS} (?:est ce qu |qu )?(?:on |il |je )?(?:${PARLE}|est|figure|trouve)(?: t on| t il| on)? (?:ecrit |question )?${LIAISON}(.+)`,
  ),
  ici(`${DOCS} (?:\\w+ ){0,2}${PARLE} ${LIAISON}(.+)`),
  ici(
    `(?:cherche|chercher|recherche|trouve|trouver|retrouve|retrouver)(?: moi)? ${LIAISON}(.+?) dans (?:tous )?(?:mes|les|nos|le|mon) ${DOCS}`,
  ),
  ici(`ou (?:est ce |c est |est il |est elle |est )?(?:qu il est )?ecrit(?:e)? ${LIAISON}(.+)`),
];
const PETITS = new Set("le la les l un une des du de d a au aux et en mon ma mes nos notre mot".split(" "));

/** « Quel document parle de ramonage ? » : les mots à chercher dans les documents (4 au plus), ou null. */
export function documentDemande(texte: string): string[] | null {
  for (const re of CONTENU) {
    const mots = re
      .exec(texte)?.[1]
      ?.split(" ")
      .filter((m) => m.length > 1 && !PETITS.has(m));
    if (mots?.some((m) => m.length >= 3)) return mots.slice(0, 4);
  }
  return null;
}

/** « Si j'augmente mes prix de 5 % », « 20 couverts de plus par jour », « combien de couverts pour faire 5000 € ». */
export type Simulation =
  | { genre: "prix"; nombre: string; sens: 1 | -1 }
  | { genre: "couverts"; nombre: string; sens: 1 | -1; par: "jour" | "semaine" | "mois" }
  | { genre: "ticket"; nombre: string; sens: 1 | -1 }
  | { genre: "ticket_a"; nombre: string }
  | { genre: "ventes"; nombre: string; sens: 1 | -1 }
  | { genre: "atteindre"; nombre: string }
  | { genre: "prix_plat"; mode: "ecart" | "taux" | "prix"; nombre: string; sens: 1 | -1; plat: string };
/** « Si je monte l'entrecôte de 2 euros », « de 10 % », « à 25 euros » : un seul produit de la carte. */
const SI_UN_PRIX = ici(
  "si (?:je |on |j |nous )(augmente|baisse|monte|diminue|passe|mets?|vends?)\\w* (?:(?:le |les )?(?:prix|tarifs?) )?(?:(?:de|du|des|d|la|le|les|l|mon|ma|mes) ){0,3}([a-z]{3,}(?: [a-z]{2,}){0,3}?) (de |d |a )(\\d{1,3}(?:,\\d{1,2})?) ?(€|euros?|centimes?|cts?|%|pour ?cent)",
);
const PAS_UN_PLAT = ici(
  "prix|tarifs?|carte|menus|semaine|week|couverts?|clients?|personnes?|marges?|couts?|effectifs?|terrasse|volumes?|frequentation|production|portions?|quantites?|plus|moins|tva|salaires?|paies?|payes?|primes?|smic|heures?|loyers?|charges?|tickets?|paniers?|budgets?|achats?|stocks?|ca|chiffre|ventes?|factures?|assurances?|electricite|gaz|energie|serveurs?|serveuses?|cuisiniers?|commis|plongeurs?|chef|equipe|personnel|salaries?|tous|toutes|tout|toute",
);
const SI_PRIX = ici(
  "si (?:\\w+ ){0,3}(augmente|baisse|monte|diminue)\\w* (?:\\w+ ){0,3}(?:prix|tarifs|carte)(?: \\w+){0,3} (\\d{1,2}(?:,\\d+)?) ?(?:%|pour ?cent)",
);
/** « Si je vends 10 % de plus », « si mes ventes baissent de 5 % » : le volume, et non le prix. */
const SI_VENTES = ici(
  "si (?:\\w+ ){0,2}(?:vends?|vendais|vendait|fais|faisais|fait|faisait) (\\d{1,2}(?:,\\d+)?) ?(?:%|pour ?cent) (?:\\w+ ){0,3}(?:de|en) (plus|moins)|si (?:\\w+ ){0,2}(?:ventes?|ca|chiffre)(?: d affaires?)? (augmente|baisse|monte|diminue)\\w* (?:\\w+ ){0,2}(\\d{1,2}(?:,\\d+)?) ?(?:%|pour ?cent)",
);
const SI_COUVERTS = ici(
  "si (?:\\w+ ){0,4}(\\d{1,5}) (?:couverts?|clients?|personnes?) (?:\\w+ ){0,3}(?:de|en) (plus|moins)(?: (?:par|chaque|tous les|toutes les) (jour|semaine|mois)s?)?",
);
const SI_TICKET = ici(
  "si (?:\\w+ ){0,3}(?:ticket|panier) moyen ((?:\\w+ ){0,4})(\\d{1,3}(?:,\\d{1,2})?) ?(?:€|euros?)(?: de (moins))?",
);
const POUR_FAIRE = ici(
  "combien (?:de |d )(?:couverts?|clients?|personnes?) (?:\\w+ ){0,3}pour (?:faire|atteindre|realiser|arriver a|avoir) (\\d{1,8}(?:,\\d{1,2})?)(?! (?:couverts?|clients?|personnes?|%))",
);
/** « Si j'augmente le burger de 1 € » : le prix d'un seul plat. */
function prixDUnPlat(texte: string): Simulation | null {
  const un = SI_UN_PRIX.exec(texte);
  const mode = !un ? null : un[3] === "a " ? "prix" : /^(?:%|pour)/.test(un[5]!) ? "taux" : "ecart";
  // « Si je vends 10 % de plus », « si je passe à 25 euros » : pas un prix de la carte ; « à 10 % » n'en est pas un non plus.
  if (
    un &&
    mode &&
    !PAS_UN_PLAT.test(un[2]!) &&
    !/^(?:midi|soir|jour)s?$/.test(un[2]!) &&
    /[1-9]/.test(un[4]!) &&
    !(mode === "prix" && /^(?:%|pour)/.test(un[5]!)) &&
    (mode === "prix" || !/^(?:passe|met|vend)/.test(un[1]!))
  ) {
    // « 50 centimes » : 0,50 €, en déplaçant la virgule et sans calcul.
    const centimes = /^c/.test(un[5]!) && !un[4]!.includes(",");
    const n = centimes ? un[4]!.padStart(3, "0").replace(/(\d\d)$/, ".$1") : un[4]!.replace(",", ".");
    return { genre: "prix_plat", mode, nombre: n, sens: /baisse|diminue/.test(un[1]!) ? -1 : 1, plat: un[2]! };
  }
  return null;
}

export function simulationDemandee(texte: string): Simulation | null {
  const plat = prixDUnPlat(texte);
  if (plat) return plat;
  const prix = SI_PRIX.exec(texte);
  if (prix && Number.parseInt(prix[2]!, 10) + (prix[2]!.includes(",") ? 1 : 0) > 0)
    return { genre: "prix", nombre: prix[2]!.replace(",", "."), sens: /augmente|monte/.test(prix[1]!) ? 1 : -1 };
  const v = SI_VENTES.exec(texte);
  const part = v?.[1] ?? v?.[4];
  if (v && part && /[1-9]/.test(part))
    return {
      genre: "ventes",
      nombre: part.replace(",", "."),
      sens: /plus|augmente|monte/.test((v[2] ?? v[3])!) ? 1 : -1,
    };
  const c = SI_COUVERTS.exec(texte);
  if (c && /[1-9]/.test(c[1]!))
    return {
      genre: "couverts",
      nombre: c[1]!.replace(/^0+/, ""),
      sens: c[2] === "plus" ? 1 : -1,
      par: (c[3] as "jour" | "semaine" | "mois" | undefined) ?? "jour",
    };
  const t = SI_TICKET.exec(texte);
  // « Passe à 40 euros » donne un niveau, et non un supplément.
  if (t && /[1-9]/.test(t[2]!) && /(?<= |^)(?:a|etait) $/.test(t[1]!))
    return { genre: "ticket_a", nombre: t[2]!.replace(",", ".") };
  if (t && /[1-9]/.test(t[2]!))
    return {
      genre: "ticket",
      nombre: t[2]!.replace(",", "."),
      sens: t[3] || /baiss|diminu|perd|redui|(?<= )descend/.test(t[0]) ? -1 : 1,
    };
  // « … pour avoir 1 500 € de bénéfice » : un résultat, et non des ventes (CA15-196).
  if (/(?<= |^)(?:benefices?|benef|profits?|resultat|gains?)(?= |$)/.test(texte)) return null;
  const n = POUR_FAIRE.exec(texte)?.[1];
  return n && /[1-9]/.test(n) ? { genre: "atteindre", nombre: n.replace(",", ".") } : null;
}
/** « Combien me coûte un salarié en moyenne ? » : par personne, et non le total. */
export const demandeCoutMoyen = (texte: string): boolean =>
  ici(
    "(?:coute|cout|couts|coutent|revient) (?:\\w+ ){0,3}(?:un|une|d un|d une|par|chaque) (?:salarie|employe|personne|serveur|serveuse|cuisinier|commis|plongeur|barman|runner|manager) (?:\\w+ ){0,2}(?:en moyenne|moyen|par mois|mensuel\\w*)|cout moyen (?:d un |par |de mes |des )(?:salaries?|employes?|personnes?)",
  ).test(texte);
/** « Est-ce que je dépasse mon budget ? », « mon budget achats » : les budgets d'achat, et non le total acheté. */
export const demandeBudgetAchats = (texte: string): boolean =>
  ici(
    "(?:peux|peut|puis)(?: je| on)? (?:encore )?(?:depenser|acheter|commander) (?:\\w+ ){0,3}(?:achats?|cette semaine)|budgets? (?:\\w+ ){0,3}(?:achats?|commandes?|fournisseurs?|cuisine|bar)|depasse\\w* (?:\\w+ ){0,4}budgets?|budgets? (?:\\w+ ){0,3}depasse\\w*",
  ).test(texte);
/** « Combien de TVA récupérée sur mes achats ? » : celle des factures d'achat, et non celle des ventes. */
export const demandeTvaAchats = (texte: string): boolean =>
  ici("tva").test(texte) && ici("achats?|fournisseurs?|recuper\\w*|deductible|deduire").test(texte);
/** « Liste mes fournisseurs » : leurs noms, et non ce qui leur a été acheté. */
export const demandeListeFournisseurs = (texte: string): boolean =>
  ici(
    "liste (?:de |des )?(?:mes |les |nos )?fournisseurs|combien (?:de |d )fournisseurs|quels sont (?:mes |nos |les )?fournisseurs(?= |$)(?! (?:qui|les plus))",
  ).test(texte);
/** « Quel fournisseur livre le samedi ? », « minimum de commande chez Metro », « délai de paiement » : ses conditions. */
export function conditionFournisseur(texte: string): "jours" | "minimum" | "delai" | "limite" | null {
  if (ici("(?:delais?|conditions?) (?:de )?(?:paiement|reglement)(?! (?:\\w+ ){0,3}clients?)").test(texte))
    return "delai";
  if (
    ici(
      "minimums? (?:de |d )?commande|franco|montant (?:minimum|minimal)|commande (?:minimum|minimale)|minimum chez",
    ).test(texte)
  )
    return "minimum";
  if (
    ici(
      "(?:quand|avant quelle heure|a quelle heure|quel jour|jusqu a quand) (?:\\w+ ){0,5}(?:passer (?:ma |la |une |mes )?commandes?|commander)|heures? limites? (?:de |pour )(?:commande|commander)",
    ).test(texte)
  )
    return "limite";
  return ici(
    "(?:quels?|qui) (?:\\w+ ){0,2}livre(?:nt)? (?:le |les |du |en )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?|jours? de livraison",
  ).test(texte)
    ? "jours"
    : null;
}
/** « Quelqu'un dépasse 48 heures ? », « qui n'a pas eu ses 11 heures de repos ? » : les alertes du planning, et non la règle. */
export const demandeAlertesPlanning = (texte: string): boolean =>
  !ici("droit|legal\\w*|maximum|peut(?: on)?|puis je|autorise\\w*|interdit").test(texte) &&
  ici(
    "(?:qui|quelqu un|combien de (?:personnes|salaries|gens)|un salarie|des salaries|un mineur|des mineurs) (?!(?:commence|arrive|debute|embauche|prend|finit|finissent|termine|part|sort|debauche)\\w* (?:\\w+ ){0,2}a \\d)(?:\\w+ ){0,6}(?:48 ?h(?:eures)?|11 ?h(?:eures)?|35 ?h(?:eures)? de repos|heures de repos|pauses?|repos quotidien|repos hebdomadaire)|(?:qui|quelqu un|personnes?|salaries?|employes?) (?:\\w+ ){0,3}trop (?:d heures|travaille\\w*)|alertes? (?:du |de |au |sur le |dans le )planning|planning (?:\\w+ ){0,3}(?:legal|conforme|en regle|respecte)",
  ).test(texte);
/** « Combien de CA par heure travaillée ? », « ma productivité » : les ventes rapportées aux heures ou aux personnes. */
export const demandeProductivite = (texte: string): "heure" | "personne" | null =>
  ici(
    "(?:ca|chiffre(?: d affaires)?|ventes?|euros?|fait on|fait|productivite) (?:\\w+ ){0,2}par (?:heures? (?:travaillee?s?|de travail)|heure)|heures? de travail pour (?:faire )?\\d+|productivite",
  ).test(texte) && !ici("par (?:salarie|employe|personne|tete)").test(texte)
    ? "heure"
    : ici("(?:ca|chiffre(?: d affaires)?|ventes?|productivite) (?:\\w+ ){0,2}par (?:salarie|employe|tete)").test(texte)
      ? "personne"
      : null;
/** « Le samedi je fais mieux que le vendredi » : deux jours de la semaine comparés. */
export const deuxJours = (texte: string): boolean =>
  ici(
    "(?:le |les )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (?:\\w+ ){0,5}(?:que|ou|contre|vs|par rapport (?:au|a)) (?:le |les |un )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?",
  ).test(texte) && !ici("dernier|passe|prochain|\\d+").test(texte);
/** « Quels produits ont baissé ? » : l'inverse des hausses. */
export const demandeBaisses = (texte: string): boolean =>
  ici("baisse\\w*").test(texte) && !ici("augmente\\w*|hausses?|monte\\w*").test(texte);
/** « Qui peut remplacer Camille demain ? » */
export const demandeRemplacant = (texte: string): boolean =>
  ici(
    "qui (?:\\w+ ){0,3}remplace\\w*|remplacante?s?|remplacements?|qui (?:\\w+ ){0,3}(?:appeler|contacter|rappeler) (?:\\w+ ){0,6}(?:malade|absente?|manque)",
  ).test(texte);
/** « Yanis a pointé ce matin ? » : ses pointages, s'il est bien nommé dans l'équipe. */
export const demandePointageDe = (texte: string): boolean =>
  ici("(?:a|ont)(?: t (?:il|elle|ils|elles))? (?:bien |deja )?pointe").test(texte) &&
  !ici("qui|tout le monde").test(texte);
/** « Combien de jours de repos a Lou ? » : ses jours, et non la règle du repos. */
export const demandeReposDe = (texte: string): boolean =>
  ici(
    "(?:jours? de )?repos (?:a|aura|ont|prend|pour|de|d) (?!(?:un|une|on|l|le|la|les|mon|ma|mes|t|droit|equipe|salaries?|employes?|nuit|jour|semaine|dimanche|quotidien|hebdo\\w*|chaque|plus|moins)(?= |$))[a-z]{2,}",
  ).test(texte);
/** « Qui est nouveau dans l'équipe ? » : les dernières embauches, et non le planning du jour. */
export const demandeNouveaux = (texte: string): boolean =>
  ici(
    "embauches(?= |$)|(?:nouveaux?|nouvelles?|recrues?|embauchee?s?|recrutee?s?) (?:\\w+ ){0,3}(?:equipe|salaries?|employes?|arrives?)|derniere?s? (?:embauchee?s?|recrues?|arrivants?|arrivees?)|qui (?:\\w+ ){0,2}(?:arrivee?s?|embauchee?s?|rejoint) (?:\\w+ ){0,2}(?:recemment|dernierement)",
  ).test(texte);

/** « Quel mois j'ai eu le plus de charges ? » : le poste à classer, et le bout du classement demandé. */
export interface MoisClasses {
  poste: "personnel" | "matiere" | "marge" | "charges" | "couverts" | "ticket" | "tva" | "resultat";
  sujet: IntentionId;
  /** `moyenne` : « mes charges moyennes par mois », les mois finis et connus seulement (C19-421). */
  sens: "haut" | "bas" | "moyenne";
  /** « Mes charges moyennes par semaine » (C19-423), « TVA par trimestre » (C19-475) : les parts entières, au lieu des mois. */
  pas?: "semaine" | "trimestre" | "semestre";
}
/** « Salaire moyen par mois » au singulier est celui d'une personne ; « ticket moyen par mois » est déjà une moyenne. */
const PAS_UNE_MOYENNE =
  /(?<= |^)(?:salaire|tickets?|paniers?|combien de mois|par (?:jour|personne|salariee?|employee?|tete|service|restaurant)|hors|sans|sauf|prevue?s?|previsions?|budget|objectifs?|taux|parts?|pourcentage|fixes?|variables?|nettes?|heures?|plats?|produits?)(?= |$)/;
const MOYEN = /(?<= |^)moyen(?:ne)?s?(?= |$)/;
/** « Mes charges moyennes par mois », « sur 6 mois », « la moyenne de mes charges » : le pas de la moyenne demandée. */
export function pasDeLaMoyenne(texte: string): "mois" | "semaine" | null {
  if (!MOYEN.test(texte) || PAS_UNE_MOYENNE.test(texte)) return null;
  if (/(?<= |^)(?:(?:par|chaque|toutes les|a la) semaine|hebdomadaires?)(?= |$)/.test(texte)) return "semaine";
  return /(?<= |^)(?:(?:par|chaque|tous les|au) mois|mensuel(?:le)?s?|sur (?:les )?(?:[2-9]|\d\d|deux|trois|quatre|six|douze) (?:derniers )?mois)(?= |$)|^(?:(?:quelle est )?la |ma )?moyenne (?:de |des |du |d )/.test(
    texte,
  )
    ? "mois"
    : null;
}
const POSTES_DU_MOIS: readonly (readonly [RegExp, MoisClasses["poste"], IntentionId])[] = [
  [/(?<= |^)(?:tickets?|paniers?)(?= |$)/, "ticket", "couverts"],
  [/(?<= |^)(?:couverts?|clients?|monde)(?= |$)/, "couverts", "couverts"],
  [/(?<= |^)(?:masse salariale|personnel|salaires?|equipe)(?= |$)/, "personnel", "personnel"],
  [/(?<= |^)(?:cout matieres?|food cost|marchandises|matieres?)(?= |$)/, "matiere", "matiere"],
  [/(?<= |^)marges?(?= |$)/, "marge", "marge"],
  [
    /(?<= |^)(?:charges?|depens\w*|couts?|frais|loyers?|electricite|gaz|energie|edf|engie|assurances?|entretien|publicite)(?= |$)/,
    "charges",
    "charges",
  ],
  [/(?<= |^)tva(?= |$)/, "tva", "tva"],
  [/(?<= |^)(?:benefices?|resultats?|gagn\w*)(?= |$)/, "resultat", "resultat"],
];
/** « Mes charges moyennes par mois », puis « et la marge ? », « et par semaine ? » : toujours une moyenne (C19-424). */
export function suiteDeMoyenne(texte: string, question: string | null | undefined): string | null {
  const pas = question ? pasDeLaMoyenne(question) : null;
  const unPoste = (t: string) => POSTES_DU_MOIS.some(([mots]) => mots.test(t));
  if (!pas || !unPoste(question!)) return null;
  const reste = /^(?:et |puis )(?:pour )?(?:la |le |les |l |ma |mon |mes )?(.+)$/.exec(texte)?.[1];
  if (!reste) return null;
  const autrePas = /^par (mois|semaine)$/.exec(reste)?.[1];
  if (autrePas) return `${question!.replace(/ (?:par|chaque) (?:mois|semaine)(?= |$)/, "")} par ${autrePas}`;
  if (/^(?:ca|chiffre d affaires|ventes)$/.test(reste)) return `ca moyen par ${pas}`;
  return /^(?:masse salariale|cout matieres?|marge brute|\w+)$/.test(reste) && unPoste(reste)
    ? `${reste} moyenne par ${pas}`
    : null;
}
export function moisAClasser(texte: string): MoisClasses | null {
  const poste = POSTES_DU_MOIS.find(([mots]) => mots.test(texte));
  // « Coût moyen d'un salarié par mois » : une personne, et non toutes les charges.
  if (
    !poste ||
    /(?<= |^)(?:combien de mois|(?:d )?une? (?:salariee?|employee?|serveu\w+|cuisinier\w*))(?= |$)/.test(texte)
  )
    return null;
  const [, nom, sujet] = poste;
  const depense = nom === "charges" || nom === "personnel" || nom === "matiere";
  // « Masse salariale par trimestre » : une ligne par trimestre, et non le seul trimestre en cours. Le résultat a déjà la sienne.
  const longue = /(?<= |^)(?:par|chaque|quel) (trimestre|semestre)(?= |$)/.exec(texte)?.[1] as MoisClasses["pas"];
  if (longue)
    return nom === "resultat" || /(?<= |^)(?:combien|fixes?|variables?|hors|sans|sauf)(?= |$)/.test(texte)
      ? null
      : {
          poste: nom,
          sujet,
          sens: MOYEN.test(texte) && nom !== "ticket" ? "moyenne" : /(?<= |^)moins(?= |$)/.test(texte) ? "bas" : "haut",
          pas: longue,
        };
  const pas = pasDeLaMoyenne(texte);
  if (pas === "mois" && nom !== "resultat") return { poste: nom, sujet, sens: "moyenne" };
  if (pas === "semaine" && nom !== "couverts") return { poste: nom, sujet, sens: "moyenne", pas: "semaine" };
  // Le résultat n'a ici que sa moyenne : le reste a déjà sa réponse.
  if (nom === "resultat") return null;
  // « Mes charges mois par mois » : le même tableau. Les autres postes ont déjà le leur.
  if (nom === "tva")
    return /(?<= |^)(?:mois par mois|(?:tva|tva collectee) par mois)(?= |$)/.test(texte)
      ? { poste: nom, sujet, sens: "haut" }
      : null;
  if ((nom === "charges" || nom === "couverts") && /(?<= |^)(?:mois par mois|par mois|chaque mois)(?= |$)/.test(texte))
    return /(?<= |^)(?:combien|moyenne?s?|fixes?|variables?|hors|sans|sauf)(?= |$)/.test(texte)
      ? null
      : { poste: nom, sujet, sens: "haut" };
  if (!/(?<= |^)(?:quels?|quel est le|le|mon) (?:mois|(?:pire|meilleur|plus \w+) mois)(?= |$)/.test(texte)) return null;
  const mot =
    /(?<= |^)(?:plus (?:bas|basse|faible|petite?|mauvaise?)|plus|moins|pires?|meilleure?s?|records?|max\w*)(?= |$)/.exec(
      texte,
    )?.[0];
  if (!mot) return null;
  const peu = /^moins|bas|faible|petit/.test(mot);
  const mauvais = /pire|mauvais/.test(mot);
  const bon = /meilleur/.test(mot);
  return { poste: nom, sujet, sens: depense ? (peu || bon ? "bas" : "haut") : peu || mauvais ? "bas" : "haut" };
}

export type ProduitsQuiBougent = "hausse" | "baisse" | "nouveaux" | "arretes";
const PRODUITS = "(?:produits?|plats?|articles?|desserts?|boissons?|entrees?|vins?)";
/** « Quel plat est en baisse ? », « produits qui ne se vendent plus » : l'évolution, et non le classement ni la marge. */
export function produitsQuiBougentDans(texte: string): ProduitsQuiBougent | null {
  if (!ici(PRODUITS).test(texte) || ici("prix|fournisseurs?|achats?|stocks?|cout\\w*|marges?|coutent").test(texte))
    return null;
  if (
    ici(`${PRODUITS} (?:qui |que |qu )?(?:on |je |nous )?(?:ne |n )(?:se )?vend(?:s|ent|ons)? plus(?: du tout)?$`).test(
      texte,
    )
  )
    return "arretes";
  if (ici(`nouveaux? ${PRODUITS} (?:vendue?s?|a la vente)`).test(texte)) return "nouveaux";
  const avant = ici(
    `${PRODUITS} (?:qui )?(?:se )?(?:vend|vendent|marche|marchent) (moins|mieux|plus)(?: bien)? qu\\w*`,
  ).exec(texte)?.[1];
  if (avant) return avant === "moins" ? "baisse" : "hausse";
  // « Quels produits ont augmenté ? » parle des prix d'achat ; « quel plat a baissé ? », des ventes.
  if (!ici("plats?|desserts?|boissons?|entrees?|ventes?|vend\\w*|progress\\w*").test(texte)) return null;
  const verbe = (mots: string) =>
    ici(
      `${PRODUITS} (?:qui |se |s )*(?:(?:a|ont|est|sont) )?(?:le |les )?(?:plus |mieux |moins bien )?(?:${mots})`,
    ).test(texte);
  if (verbe("progress\\w*|augment\\w*|mont(?:e|ent)|en hausse|en progression|gagn\\w* du terrain")) return "hausse";
  if (
    verbe(
      "en baisse|baiss\\w*|recul\\w*|chut\\w*|diminu\\w*|en recul|en perte de vitesse|marche(?:nt)? moins qu\\w* avant",
    )
  )
    return "baisse";
  return null;
}

const PRISE =
  "(desserts?|entrees?|boissons?|vins?|cafes?|plats?|aperitifs?|cocktails?|bieres?|fromages?|formules?|menus?|digestifs?|softs?)";
const PRISES = [
  ici(`combien (?:de |d )${PRISE} (?:vendus? )?(?:pour|par|sur|tous les) (?:\\d+ )?(?:clients?|couverts?|personnes?)`),
  ici(
    `(?:part|proportion|pourcentage|combien) (?:des|de|de mes) (?:mes )?clients? (?:qui )?(?:prend|prennent|prenne|commandent?|achetent?|mangent?|boivent?) (?:un |une |des |du |de la |le |la )?${PRISE}`,
  ),
  ici(`taux de prise (?:des |du |de la |de l |de |en )?${PRISE}`),
];
/** « Quelle part des clients prend un dessert ? » : la famille à rapporter aux couverts. */
export const priseDemandee = (texte: string): string | null => {
  for (const re of PRISES) {
    const f = re.exec(texte)?.[1];
    if (f) return f;
  }
  return null;
};

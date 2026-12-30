/**
 * Filet de sécurité d'IA.LTAIR (audit 360°, CA15-38) : un mot qui porte le sens de la question (« frigo », « formules »,
 * « couverts », « cuisinier ») et que la réponse n'utilise nulle part. Elle répond alors à autre chose, ou en plus large :
 * elle le dit en tête et ne se présente plus comme sûre. Règle pure, sans lecture de données.
 */
import { chargePayee } from "./quotidien/charge-payee";
import type { Bloc } from "./reponse";
import { normaliser } from "./texte";

interface Notion {
  /** Dans la question. */
  mots: RegExp;
  /** Dans la réponse : le mot lui-même ou une façon de le dire. */
  repris: RegExp;
  /** Un point sur l'écart (« couverts +16 % ») ne donne pas le nombre de couverts : titre et texte seulement. */
  dit?: boolean;
  /** Une liste de contrôles cite « frigos » sans donner une seule température : son tableau ne compte pas. */
  sansTableau?: boolean;
}
const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const NOTIONS: readonly Notion[] = [
  {
    // « Mes relevés de température sont faits ? » : la liste des contrôles répond bien.
    mots: /^(?!.*(?<= |^)(?:releve\w*|oubli\w*|manqu\w*|fait\w*)(?= |$)).*?(?<= |^)(frigos?|refrigerateurs?|congelateurs?|chambres? froides?|temperatures?|froid)(?= |$)/,
    repris: /frigo|froid|congel|temperature|refriger|panne|materiel/,
    sansTableau: true,
  },
  // « Combien de kilos de viande achetés ? » : des euros ne donnent pas un poids.
  { mots: /(?<= |^)combien de (kilos?|kg|litres?)(?= |$)/, repris: /kilo|kg|litre|\d ?l(?: |$)/ },
  // « Le frigo 2 est ok ? » : la température d'un autre frigo ne répond pas.
  {
    mots: /(?<= |^)((?:frigo|congelateur|chambre froide|vitrine) (?:n |numero )?\d{1,2})(?! (?:degres?|°|c)(?= |$))(?= |$)/,
    repris: /(?:frigo|congelateur|chambre froide|vitrine) (?:n |numero )?\d/,
  },
  // Le dernier relevé date souvent de la veille au soir : il ne dit rien de la nuit.
  { mots: /(?<= |^)(?:frigos?|froide?s?|congelateurs?|temperatures?) .*?(cette nuit)(?= |$)/, repris: /(?<= |^)nuit/ },
  // « L'électricité par jour » : la charge du mois n'est pas un montant par jour.
  {
    mots: /(?<= |^)(?:electricite|energie|gaz|loyer|assurances?|charges?|frais) (?:\w+ ){0,3}?(par (?:jour|couvert|client|semaine))(?= |$)/,
    repris: /par (?:jour|couvert|client|semaine)|en moyenne|un couvert vous coute/,
  },
  // « Le café se vend mieux le matin ou l'après-midi ? » : les ventes ne sont comptées que par service.
  {
    mots: /(?<= |^)(?:vend\w*|ventes?) (?:\w+ ){0,6}?(matin|apres midi)(?= |$)/,
    repris: /(?<= |^)(?:matin|apres midi|heures?|\d+ ?h)(?= |$)/,
  },
  // « Et hier à la même heure ? » : la journée entière n'est pas la même chose.
  { mots: mot("(?:a la )?meme heure"), repris: /(?<= |^)(?:heures?|\d+ ?h)(?= |$)/, dit: true },
  // « Quel mois j'ai le plus embauché ? » : les ventes par mois ne parlent pas d'embauches.
  {
    mots: /(?<= |^)(embauch\w*|recrut\w*)(?= |$)/,
    repris: /embauch|recrut|contrat|equipe|salari|arrivee|personnel|dpae|financer|planning|horaire/,
  },
  // « Qui finit à minuit demain ? » : la liste de l'équipe ne le dit que si un horaire va jusque-là.
  { mots: mot("minuit"), repris: /minuit|(?<= |^)(?:00|24) ?(?:h|00)/ },
  { mots: mot("couverts?"), repris: /couvert|reserv|table/, dit: true },
  { mots: /(?<= |^)(?:couverts?|repas|clients|assiettes) (par service)(?= |$)/, repris: /par service/, dit: true },
  { mots: /(?<= |^)combien de (tables)(?= |$)/, repris: /table|reserv|tickets? de|rien perdre/ },
  { mots: mot("ticket moyen|panier moyen"), repris: /ticket|panier|par couvert/ },
  {
    mots: mot("cuisiniers?|cuisinieres?|barmans?|barmaids?|serveurs?|serveuses?"),
    // « Le personnel a coûté » compte tout le monde : ce n'est pas le métier demandé.
    repris:
      /cuisin|barm|serveu|salle|metier|(?<= |^)bar(?= |$)|personnes?(?= |$)|equipe|salaries?(?= |$)|postes?(?= |$)|absen|heures supplementaires a part|financer/,
  },
  {
    // Ces métiers n'ont pas d'équipe à eux : « 5 personnes prévues » ne répond pas à « combien de commis ».
    mots: mot("commis|chefs?|plongeurs?|plongeuses?|plonge|runners?|apprentis?|managers?"),
    repris:
      /commis|chef|plong|runner|apprenti|manager|type de contrat|metier|poste|absen|heures supplementaires a part|financer/,
  },
  { mots: mot("extras?"), repris: /extra|contrat|personnes?(?= |$)|renfort|planning|financer|de depense/ },
  { mots: mot("nettoyages?|nettoyee?s?|menage"), repris: /nettoy|menage|plan de travail/, sansTableau: true },
  {
    mots: mot("fermes?|fermee?s?|fermons|ouvre|ouvrons|ouverts?"),
    repris: /ferm|ouver|ouvr|commence|finit|finissent|resultat moyen/,
  },
  { mots: mot("produits? d entretien"), repris: /entretien/ },
  { mots: mot("smic"), repris: /smic/ },
  { mots: mot("fetes(?: de fin d annee)?"), repris: /fete|noel/ },
  { mots: /(?<= |^)clients? (?:\w+ ){0,2}?(malades?|allergiques?)(?= |$)/, repris: /malade|allerg/ },
  { mots: mot("impots?"), repris: /impot|tva|taxe|cotis|echeance/ },
  { mots: mot("etiquettes?"), repris: /etiquette|dlc|date limite/ },
  { mots: mot("loyers?"), repris: /loyer|financer/ },
  { mots: mot("electricite|gaz|energie"), repris: /electric|gaz|energie/ },
  { mots: mot("assurances?"), repris: /assurance/ },
  { mots: mot("charges?|frais"), repris: /charge|frais|depense|loyer|cotisation|pistes de rentabilite/ },
  { mots: mot("deuxieme service"), repris: /deuxieme service/ },
  { mots: mot("sans payer|impayee?s?"), repris: /payer|impaye|paye/, dit: true },
  { mots: mot("cameras?"), repris: /camera/ },
  { mots: mot("fournisseurs?"), repris: /fournisseur|chez |achat|facture|livraison|avoir/ },
  { mots: mot("tva"), repris: /tva/ },
  { mots: mot("marges?"), repris: /marge|cout|resultat/ },
  { mots: mot("retards?"), repris: /retard|echu|heure|livraison|avance|par rapport/ },
  { mots: mot("pannes?"), repris: /panne|maintenance|reparation/ },
  { mots: mot("(?<!a ton |a votre )avis|etoiles?"), repris: /avis|etoile/ },
  { mots: mot("inventaires?"), repris: /inventaire/ },
  { mots: mot("reservations?"), repris: /reserv/ },
  { mots: mot("allergenes?|gluten"), repris: /allergene|gluten/ },
  { mots: mot("formules?|menus?"), repris: /formule|menu|carte/ },
  { mots: mot("desserts?"), repris: /dessert/ },
  { mots: mot("boissons?"), repris: /boisson/ },
  { mots: mot("vins?"), repris: /(?<= |^)vins?(?= |$)|boisson/ },
  { mots: mot("bieres?"), repris: /biere|boisson/ },
  { mots: mot("cocktails?"), repris: /cocktail|boisson/ },
  { mots: /(?<= |^)(?<!machines? a )cafes?(?= |$)/, repris: /cafe/ },
  { mots: mot("pizzas?"), repris: /pizza/ },
  { mots: mot("burgers?"), repris: /burger/ },
  // « Combien coûte la viande par semaine ? » : ni toutes les ventes, ni tous les achats (tour 50).
  ...(
    [
      ["viandes?", /viande|boucher/],
      ["poissons?", /poisson/],
      ["legumes?", /legume/],
      ["fruits?", /fruit/],
      ["volailles?|poulets?", /volaille|poulet/],
      ["fromages?", /fromage|cremerie/],
      ["pains?", /(?<= |^)pain|boulang/],
      ["surgeles?", /surgele/],
      // « La boucherie a augmenté ses prix ? » : un fournisseur nommé par son métier.
      ["bouche(?:rs?|ries?)", /boucher|viande/],
      ["poissonn(?:iers?|eries?)", /poisson/],
      ["primeurs?|maraichers?", /primeur|maraicher|legume/],
      ["boulang(?:ers?|eries?)", /boulang|pain/],
    ] as const
  ).map(([mots, repris]) => ({ mots: mot(mots), repris })),
];

const ecrit = (b: Bloc, tableau: boolean) =>
  [
    b.titre,
    b.portee ?? "",
    b.texte,
    ...(b.points ?? []),
    ...(b.chiffres ?? []).map((c) => c.figure.label),
    ...(b.constats ?? []).flatMap((c) => [c.titre, c.texte]),
    ...(tableau && b.tableau ? [b.tableau.titre ?? "", ...b.tableau.colonnes, ...b.tableau.lignes.flat()] : []),
    ...(tableau ? (b.aSavoir ?? []) : []),
  ]
    .map(normaliser)
    .join(" ");

const MUETS = new Set<Bloc["sujet"]>(["refus", "module", "incompris", "erreur", "politesse", "capacites", "page"]);

/** 1 200,50 et 1200,5 : le même nombre. */
const net = (n: string) => (n.includes(",") ? n.replace(/,?0+$/, "") : n).replace(/^0+(?=\d)/, "");
const nombresDits = (b: Bloc) =>
  [b.titre, b.texte, ...(b.points ?? []), ...(b.aSavoir ?? [])]
    .join(" ")
    .replace(/(\d)[\s\u202f\u00a0.](?=\d{3})/g, "$1");

/** Mots de la question que la réponse ne reprend pas ; `noms` : personnes ou produits reconnus, à retrouver tels quels. */
/** Ce qui se compte sans être un sujet : une durée, de l'argent, des gens. */
const MESURES =
  /^(?:habitude|jours?|jrs|temps|fois|semaines?|mois|annees?|heures?|minutes?|monde|gens|personnes?|clients?|clientes?|couverts?|euros?|sous|argent|fric|thunes?|ventes?|chiffre|chiffres|benefices?|marge|bouffe|tables?|services?|soirs?|midis?|dimanches?|samedis?|lundis?|mardis?|mercredis?|jeudis?|vendredis?|plus|moins|pourcent|pourcentage|choses?|trucs?|salaries?|employes?|mecs?|tickets?|notes?|additions?|commandes?|produits?|plats?|differences?|ecarts?|hausses?|baisses?|progression|cash|especes?|restaurants?|etablissements?|sites?)$/;

export function motsOublies(question: string, blocs: readonly Bloc[], noms: readonly string[] = []): string[] {
  if (!blocs.length || blocs.some((b) => MUETS.has(b.sujet) || b.certitude === "absente")) return [];
  // « Couverts hors café » : ce que la personne écarte n'a pas à être dans la réponse.
  const voulu = question.replace(/(?<= |^)(?:sans|hors|sauf) (?!payer)(?:le |la |les |l )?\w+/g, " ");
  const tete = blocs.map((b) => `${normaliser(b.titre)} ${normaliser(b.texte)}`).join(" ");
  const tout = blocs.map((b) => ecrit(b, true)).join(" "),
    seul = blocs.map((b) => ecrit(b, false)).join(" ");
  const notions = NOTIONS.flatMap((n) => {
    const m = n.mots.exec(voulu);
    return m && !n.repris.test(n.dit ? tete : n.sansTableau ? seul : tout) ? [m[1] ?? m[0]] : [];
  });
  // « Un salarié à 2 000 € net » : un montant ou un taux écrit doit se retrouver dans la réponse.
  const lus = new Set(
    (
      blocs
        .map(nombresDits)
        .join(" ")
        .match(/\d+(?:,\d+)?/g) ?? []
    ).map(net),
  );
  const montants = [...voulu.matchAll(/(?<= |^)(\d+(?:,\d+)?) ?(€|euros?|%)(?= |$)/g)]
    // « Le café de 2,50 à 3 € » : c'est l'écart entre les deux prix qui est calculé.
    .filter((m) => !lus.has(net(m[1]!)) && !/^Changer un prix : /.test(blocs[0]!.titre))
    .map((m) => `${m[1]} ${m[2] === "%" ? "%" : "€"}`);
  // « Le fournisseur de légumes livre quand ? » : la réponse donne toutes les livraisons, elle doit le dire.
  const vend =
    /(?<= |^)fournisseurs? (?:de |d |du |des )(?!(?:la|l|ce|cette|mon|ma|mes)(?= |$))([a-z]{4,})(?= |$)/.exec(voulu);
  if (vend && !tout.includes(vend[1]!.replace(/s$/, ""))) notions.push(vend[1]!);
  // « Combien je dépense en emballages ? » : toutes les charges ne répondent pas.
  const poste =
    /(?<= |^)(?:(?:depens\w*|pay\w*|achet\w*) (?:en|pour|comme)|cou(?:te|tent)) (?:la |le |les |l |mes |mon |ma |nos |notre )?([a-z]{4,})(?= |$)/.exec(
      voulu,
    )?.[1];
  if (
    poste &&
    blocs[0]!.sujet === "charges" &&
    // Seul le total de toutes les charges est donné : aucune charge reconnue.
    /^[\d\s\u202f\u00a0,.]+€ de charges/.test(blocs[0]!.texte) &&
    !MESURES.test(poste) &&
    !tout.includes(poste.replace(/(?:s|x)$/, "").slice(0, 7))
  )
    notions.push(poste);
  // « Combien de poubelles on sort ? » : ce que la personne compte doit être dans la réponse, ou dit absent.
  const compte = /(?<= |^)combien (?:de |d )([a-z]{4,})(?= |$)/.exec(voulu)?.[1];
  const total = blocs[0]!.sujet === "ca" && /^(?:chiffre d affaires|ventes par )/.test(normaliser(blocs[0]!.titre));
  if (total && compte && !MESURES.test(compte) && !tout.includes(compte.replace(/(?:s|x)$/, "").slice(0, 7)))
    notions.push(compte);
  return [
    ...new Set([...notions, ...montants, ...noms.filter((n) => !tout.includes(normaliser(n).replace(/s$/, "")))]),
  ];
}

/** La même réponse, qui dit ce qu'elle n'a pas utilisé et perd son « sûr ». */
export function signalerOublis(question: string, blocs: Bloc[], noms: readonly string[] = []): Bloc[] {
  const oublies = motsOublies(question, blocs, noms);
  if (!oublies.length) return blocs;
  const [premier, ...reste] = blocs;
  const dit = oublies.map((x) => `« ${x} »`).join(" et ");
  return [
    {
      ...premier!,
      texte: `Je n'ai pas su tenir compte de ${dit} : voici ce que j'ai de plus proche. ${premier!.texte}`,
      certitude: "partielle",
    },
    ...reste.map((b): Bloc => ({ ...b, certitude: b.certitude === "sure" ? "partielle" : b.certitude })),
  ];
}

/** « Le loyer est payé ? » : ALTAIR donne le montant, et dit qu'il ne vérifie pas le paiement (CA15-42). */
export function direPaiement(question: string, blocs: Bloc[]): Bloc[] {
  const [premier, ...reste] = blocs;
  if (!premier || MUETS.has(premier.sujet) || premier.certitude === "absente" || !PAYE.test(question)) return blocs;
  if (!chargePayee(question) && premier.sujet !== "echeances") return blocs;
  return [
    {
      ...premier,
      texte: `${/^quand |(?<= )(?:quand|le combien)$/.test(question) ? "Je ne connais pas la date du paiement" : "Je ne sais pas si c'est payé"} : votre relevé de banque ou Pennylane le dit. Voici ce que je connais. ${premier.texte}`,
      certitude: "partielle",
    },
    ...reste,
  ];
}
const PAYE =
  /^(?!.*(?<= |^)(?:(?<!le )combien|a payer|dois)(?= |$)).*(?<= |^)(?:payee?s?|reglee?s?|passee?s?|prelevee?s?|viree?s?|versee?s?|en retard|a jour)(?= |$)/;

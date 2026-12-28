/**
 * Ce qu'une question d'achat ou de stock vise (IA.LTAIR) : un fournisseur (« chez Metro »), une famille (« en viande ») ou un
 * produit (« il me reste du beurre ? »). Sans ce filtre, le total de tous les achats répondrait à la place, sans le dire.
 */
import { correspond, nomDeProduit } from "./precision";
import { normaliser } from "./texte";

const DE = "(?:des|du|de la|de l|de|d)";
const ACHETER = "(?:achetee?s?|acheter|depensee?s?|depenser|commandee?s?|payee?s?|coutee?s?)";

const ACHAT = [
  // « combien j'ai dépensé en viande », « combien on a acheté de poisson »
  new RegExp(`(?<= |^)${ACHETER} (?:combien |plus |beaucoup )?(?:en |pour (?:le |la |les |l )?|${DE} )(.+)$`),
  // « achats de viande », « dépenses en boissons », « budget viande »
  new RegExp(`(?<= |^)(?:achats?|depenses?|factures?|budget)(?: ht| ttc)? (?:en |${DE} )(.+)$`),
  // « qui est mon fournisseur de viande »
  /(?<= |^)fournisseurs? (?:de |d )(.+)$/,
  // « combien m'a coûté le poisson ce mois-ci » : les achats de la famille ; un seul produit passe par son prix.
  /(?<= |^)a(?:vait|vaient)? coute(?:nt)? (?:en )?(?:le |la |les |l )?(.+)$/,
  // « combien de viande j'ai achetée »
  new RegExp(`(?<= |^)combien ${DE} (.+?)(?= .*${ACHETER})`),
];
const STOCK = [
  new RegExp(`(?<= |^)rest(?:e|ent)(?: t il| t elle)?(?: encore)?(?: combien)?(?: assez)? ${DE} (.+)$`),
  new RegExp(`(?<= |^)combien ${DE} (.+?)(?= (?:il |me |nous |en )*(?:reste|stock))`),
  new RegExp(`(?<= |^)(?:stocks?|quantites?) (?:actuel(?:le)? )?${DE} (.+)$`),
  // « Stock vin rouge » : sans article, un mot qui n'est pas du métier est un produit.
  /^(?:le )?stocks? (?!(?:de|du|des|d|en|sur|a|au|bas|actuel|total|restant|minimum)(?= |$))(.+)$/,
  // « Je n'ai plus de beurre » : le produit manque, son stock est ce qu'il faut montrer.
  new RegExp(`(?<= |^)n (?:ai|a|avons) plus (?:de |d )(.+)$`),
  new RegExp(
    `(?<= |^)(?:ai je|a t on|j ai|on a|avons nous|y a t il|il y a) (?:encore |assez |toujours |plus )+${DE} (.+)$`,
  ),
  new RegExp(
    `(?<= |^)(?:faut il|il faut|je dois|dois je|on doit|doit on) (?:re)?(?:commander|acheter|prendre) (?:combien )?${DE} (.+)$`,
  ),
  // « Combien de saumon je dois commander ? »
  new RegExp(
    `(?<= |^)combien ${DE} (.+?)(?= (?:faut il|il faut|je dois|dois je|on doit|doit on|je|on) (?:re)?command\\w*(?= |$))`,
  ),
];
/** « Je dois commander combien de saumon ? » : une quantité à commander, que le stock seul ne donne pas. */
export const quantiteACommander = (texte: string) =>
  /(?<= |^)(?:re)?command\w* combien d|(?<= |^)combien d.* (?:re)?commander?(?= |$)/.test(texte) &&
  !/(?<= |^)(?:j ai|on a|a t on|ai je) (?:re)?command/.test(texte);
/** Mots génériques : « stock de produits », « achats de marchandises » portent sur tout. */
const TOUT =
  /^(?:produits?|articles?|marchandises?|matieres?|stocks?|fournisseurs?|fournitures?|choses?|trucs?|inventaires?|securite|alerte|depart|depense|total|cote|valeur|cuisine|bar|salle|reserve|quoi|combien)$/;

/** « Combien de bouteilles de vin » : le produit est le vin, pas la bouteille. */
const CONTENANTS =
  /(?<= )(?:bouteilles?|kilos?|kg|litres?|cartons?|caisses?|boites?|paquets?|sacs?|futs?) (?:de |d |du )(?=[a-z])/;
const premier = (motifs: readonly RegExp[], texte: string): string | null => {
  for (const re of motifs) {
    const brut = re.exec(texte)?.[1];
    const nom = brut ? nomDeProduit(brut) : null;
    if (nom && !TOUT.test(nom.split(" ")[0]!)) return nom;
  }
  return null;
};
/** « dépensé en viande » donne « viande » ; `null` si la question porte sur tous les achats. */
export const achatDemande = (texte: string) => premier(ACHAT, texte.replace(CONTENANTS, ""));
/** « il me reste du beurre ? » donne « beurre » ; `null` si la question porte sur tout le stock. */
export const stockDemande = (texte: string) => premier(STOCK, texte.replace(CONTENANTS, ""));

/** Familles que les factures ne nomment pas toujours : « viande » retrouve « Bœuf haché », que rien ne range en viandes. */
const FAMILLES: readonly [demande: RegExp, produits: RegExp][] = [
  [
    /^(?:viandes?|boucherie)$/,
    /boeuf|veau|agneau|porc|poulet|volaille|canard|dinde|steak|entrecote|bavette|onglet|saucisse|lardon|jambon|bacon|viande|chorizo|magret|merguez|cotes? de (?:boeuf|porc|veau)/,
  ],
  [/^volailles?$/, /poulet|volaille|canard|dinde|pintade|caille|magret/],
  [
    /^(?:poissons?|poissonnerie|fruits de mer|maree)$/,
    /poisson|saumon|cabillaud|thon|bar de ligne|dorade|daurade|truite|sole|merlu|colin|lieu noir|crevette|gambas|moule|huitre|calamar|poulpe|saint jacques/,
  ],
  [
    /^(?:legumes?|primeurs?|fruits et legumes)$/,
    /legume|tomate|oignon|salade|carotte|pommes? de terre|courgette|aubergine|poivron|champignon|ail|echalote|haricot|epinard|concombre|poireau|chou|avocat|radis|brocoli|batavia|laitue|roquette/,
  ],
  [
    /^fruits?$/,
    /fruit|pommes?(?!s| de terre)|poire|banane|fraise|framboise|citron|orange|mangue|ananas|raisin|melon|peche|abricot/,
  ],
  [
    /^(?:cremerie|produits? laitiers?|laitages?|fromages?)$/,
    /lait|creme|beurre|fromage|yaourt|mozzarella|parmesan|comte|emmental|chevre|mascarpone|camembert|brie|reblochon|burrata|feta/,
  ],
  [
    /^(?:alcools?|spiritueux)$/,
    /vin|biere|rhum|vodka|gin|whisky|champagne|pastis|tequila|cognac|liqueur|cidre|prosecco|aperol|martini/,
  ],
];
const mot = (re: RegExp) => new RegExp(`(?<= |^)(?:${re.source})(?:s|x)?(?= |$)`);

export interface LigneAchetee {
  nom: string;
  famille: string | null;
  categorie: string;
}
/** La ligne porte-t-elle ce qui est demandé : par son nom, sa famille, sa catégorie (boissons, nourriture) ou un produit connu ? */
export function ligneCorrespond(l: LigneAchetee, demande: string): boolean {
  if (correspond(l.nom, demande) || correspond(l.famille, demande)) return true;
  if (/^boissons?$/.test(demande)) return l.categorie === "beverage";
  if (/^(?:nourriture|alimentation|alimentaire|food)$/.test(demande)) return l.categorie === "food";
  const nom = normaliser(l.nom);
  return FAMILLES.some(([d, produits]) => d.test(demande) && mot(produits).test(nom));
}
/** « viande », « boissons » : une famille, retrouvée par les noms de produits ; « beurre » : un produit. */
export const estFamille = (demande: string) =>
  /^(?:boissons?|nourriture|alimentation|alimentaire|food)$/.test(demande) || FAMILLES.some(([d]) => d.test(demande));

/** « Et le vin ? » : le produit seul, après une question de ventes, d'achats, de stock ou de prix. */
export const produitDeSuite = (texte: string): string | null => {
  const nom =
    /^(?:et|puis) (?:(?:pour|en|avec|sur|du|des|de la|de l|de|d) )?(?:(?:le|la|les|l|mes|mon|ma) )?(.+)$/.exec(
      texte,
    )?.[1];
  const lu = nom ? nomDeProduit(nom) : null;
  return lu && lu === nom && !TOUT.test(lu.split(" ")[0]!) ? lu : null;
};

/** Mots d'un nom de fournisseur qui ne le désignent pas à eux seuls : juridiques, ou noms de métier et de produits. */
const COMMUNS = new Set(
  "france paris fictif fictive demo sarl sas eurl societe ets maison groupe grand petit frais fils frere freres distribution".split(
    " ",
  ),
);
const METIERS = new Set(
  "cave caves boucherie boulangerie poissonnerie primeur cremerie fromagerie brasserie epicerie marche halles fruits legumes viande viandes volailles poisson poissons maree fromages vin vins biere bieres boissons cafe cafes pain pains surgeles ferme fermier hygiene nettoyage materiel energie banque assurance".split(
    " ",
  ),
);
/** « Chez le boucher » : le métier, pour retrouver « Boucherie Martin ». */
const ENSEIGNES: Readonly<Record<string, string>> = {
  boucher: "boucherie",
  poissonnier: "poissonnerie",
  boulanger: "boulangerie",
  fromager: "fromagerie",
  cremier: "cremerie",
  caviste: "cave",
  brasseur: "brasserie",
  epicier: "epicerie",
};
/** Fournisseurs nommés dans la question ; après « chez », un mot courant suffit (« chez la boucherie »). */
export function fournisseursDemandes(texte: string, noms: readonly string[]): string[] {
  const mots = new Set(texte.split(" "));
  const apres = new Set(/(?<= |^)chez (?:le |la |les |l )?(.+)$/.exec(texte)?.[1]?.split(" ").slice(0, 3) ?? []);
  // « Payé à la boucherie », « commandé au primeur » : après un verbe d'achat, le métier désigne le fournisseur.
  const metier = /(?<= |^)(?:achete|depense|paye|commande|regle|pris)\w* (?:\w+ )?(?:a la|a l|au) (\w+)/.exec(
    texte,
  )?.[1];
  if (metier && METIERS.has(metier)) apres.add(metier);
  // « Factures de la crèmerie » : celles du fournisseur, et non les produits de crèmerie achetés ailleurs.
  const emetteur = /(?<= |^)factures? (?:de la |de l |du |de )(\w{3,})/.exec(texte)?.[1];
  if (emetteur) apres.add(emetteur);
  for (const w of mots) if (Object.hasOwn(ENSEIGNES, w)) apres.add(ENSEIGNES[w]!);
  const motsDe = (n: string) => normaliser(n).split(" ");
  const reconnu = (w: string) =>
    !COMMUNS.has(w) &&
    nomDeProduit(w) !== null &&
    ((w.length >= 3 && apres.has(w)) || (w.length >= 4 && !METIERS.has(w) && mots.has(w)));
  const trouves = noms.filter((n) => {
    const nom = normaliser(n);
    return (nom.length >= 3 && ` ${texte} `.includes(` ${nom} `)) || motsDe(n).some(reconnu);
  });
  // « Chez Boucherie Martin » : pas la Boucherie Durand, qui n'a que le métier en commun (C19-454).
  const parSonNom = (n: string) => motsDe(n).some((w) => reconnu(w) && !METIERS.has(w));
  const metiersNommes = new Set(trouves.filter(parSonNom).flatMap((n) => motsDe(n).filter((w) => METIERS.has(w))));
  return trouves.filter((n) => parSonNom(n) || !motsDe(n).some((w) => metiersNommes.has(w) && reconnu(w)));
}
/** « chez Metro » : le nom écrit, pour dire qu'il n'est pas connu. */
export function chezQui(texte: string): string | null {
  const m =
    /(?<= |^)chez (?!nous |moi |vous |mes |les |nos |mon |ma |notre |un |chaque |quels? |quelles? |qui )(?:le |la |l )?([a-z][a-z0-9]{2,})/.exec(
      `${texte} `,
    );
  if (m && !/^(?:nous|moi|vous|qui|quel|quels|fournisseurs?)$/.test(m[1]!)) return m[1]!;
  // « Combien je dois à Metro ? », « ma commande Metro est partie ? » : le nom sans « chez ».
  const n =
    /(?<= |^)(?:dois|doit|devons)(?: je| t on| on)?(?: encore| combien)* a (?:la |le |l )?(?!mes |mon |ma |nos |les |qui |chaque )([a-z][a-z0-9]{2,})(?= |$)/.exec(
      texte,
    ) ??
    /(?<= |^)(?:ma|la|notre) (?:derniere )?commande ([a-z][a-z0-9]{2,}) (?:est|a|arrive|part|sera|n est)(?= |$)/.exec(
      texte,
    );
  // « Quand est livré Metro ? », « Metro livre quel jour ? » : le nom touche le verbe.
  const livre =
    /^(?:quand|quel jour) (?:est |sera |est ce que )?(?:livree? |livre |passe |vient )([a-z][a-z0-9]{2,})$|^([a-z][a-z0-9]{2,}) (?:me |nous )?(?:livre|passe|vient) (?:quand|quel jour)$/.exec(
      texte,
    );
  const nom = livre?.[1] ?? livre?.[2];
  if (nom && !/^(?:livreurs?|livraisons?|commandes?|marchandises?|prochaine?|elle|tout)$/.test(nom)) return nom;
  // « Ma dernière facture Metro » : une enseigne connue est toujours un fournisseur, même absente de la liste.
  const enseigne =
    /(?<= |^)(?:factures?|commandes?|livraisons?|achats?|livreur|avoirs?|fournisseur) (?:de |d |du |chez )?(metro|transgourmet|promocash|pomona|sysco|brake|episaveurs|passionfroid|terreazur|davigel|rungis)(?= |$)/.exec(
      texte,
    );
  if (enseigne) return enseigne[1]!;
  // « Payé à la boucherie » : le métier dit le fournisseur.
  const metier =
    /(?<= |^)(?:achete|depense|paye|commande|regle|pris)\w* (?:\w+ )?(?:a la|a l|au) (boucherie|boulangerie|poissonnerie|cremerie|fromagerie|brasserie|cave)(?= |$)/.exec(
      texte,
    );
  if (metier) return metier[1]!;
  return n && !/^(?:qui|que|elle|fournisseurs?|payer|hier|demain|urgente|recurrente|groupee)$/.test(n[1]!)
    ? n[1]!
    : null;
}

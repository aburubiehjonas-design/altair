/** Les mots du métier rangés par leur son, pour lire « loyé », « saumont » ou « lursaff ». */
export const sansAccentMinuscule = (v: string): string =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Les mots à retrouver. Aucun prénom, aucun nom de fournisseur : ceux-là se lisent dans les fiches. */
const METIER =
  "accident absent annuel avril aout acompte acomptes achat achats addition affaires alcool allergene allergenes ancien annee annulation annulations anomalie anomalies appareil argent assurance augmentation augmenter avocat banque benefice benefices besoin bilan boisson boissons bouteille bouteilles boulanger boucher boucherie brigade budget burger bureau cafe cafes caisse calcul carte cartes champagne charge charges chef chiffre chiffres client clients cocktail cocktails combien commande commandes commander commis comptable compte comptes conge conges congelateur connexion contrat contrats controle controles cotisation cotisations couteau cout coute couvert couverts cuisine cuisinier cuisiniers cuisson declaration declarer demission depense depenses dernier derniere desinfecter dessert desserts deuxieme dimanche dejeuner diner document documents echeance echeances ecart effectif electricite embauche embaucher emporter encaissement encaisser entrecote entree entrees equipe erreur etablissement extra extras facture factures fermeture fermer ferme fevrier fiche fiches formation fournisseur fournisseurs frigo frigos frites friteuse fromage hausse heure heures horaire horaires huile hygiene impot impots inspecteur inventaire janvier jeudi juillet livraison livraisons livreur location loyer lundi maladie manque marchandise marchandises marge marges mardi masse matiere matieres meilleur meilleure menu menus mercredi mieux moyen moyenne moyennes mutuelle nettoyage nettoyer novembre objectif octobre ouverture ouvert ouvrir paiement paiements panne patron payer paye personnel peremption planning plat plats plongeur pointage pointages pointer poisson poubelle poubelles pourboire pourboires pourcentage prevision previsions printemps prochain prochaine produit produits quantite quelle quelles rapport rapporte rapporter recette recettes reclamation remboursement rentabilite rentable reservation reservations restaurant resultat resultats retard retards rupture salaire salaires salarie salaries salade samedi saumon semaine serveur serveurs serveuse serveuses service services septembre stock stocks telephone temperature temperatures temps terrasse ticket tickets tiramisu tracabilite travail travaille travaillent tresorerie urssaf vacances vaisselle absence absences supplementaire supplementaires negatif negatifs positif positifs semaines rentabiliser degustation degre degres vendeur vendeuse vendredi vendu vendus vente ventes viande viandes virement volaille";
const MOTS = new Set(METIER.split(" "));

/** Vrais mots du français qui ont le même son qu'un mot du métier : ils restent tels quels. */
const VRAIS = new Set(
  "absente absenter absentes absentee absentees alcoolee alcoolees alcooles annuelle annuelles aoute aouter aoutes aoutee aoutees argentes argentee argentees connections derny dernys documente documentes degraisser degreer extrade extrader extrades hachat hachates heur heurs juill lachat lachates mahous manuel manuelle manuelles manuels machat machates payement payements rentabilises restaurantes resulta salat salates servisse servisses stocke stockes anes ecarte ecartes accidenter affairer affere afferer afferes ahane ahaner ahanes aneths antre antres appareille appareiller appareilles argenter augment augmente augmentes augments banc bancs banquer banquet banquets beurrer bilent bouche bouches boulange boulanges bouteiller cafeier cafte cafter caftes caille cailler cailles calculer carde carder cardes caresser carre carrer carres cars carter charger cheffe cheffes chiffrer cohue cohues comite comites comment commente commenter commentes commit commites compter contra contras controler coud coude couder coudes couds coup coups cous couter cuisiner decarre decarrer decarres decheance decheances declare declares defectif defectifs dejeune dejeunes depenser desinfecte desinfectes desserre desserrer desserres dessers dine dines documenter dosse dosses ecarter emport emporte emportes emports entre entrer entres equiper facturer fermes ficher fichet fichets fris fritte fritter frittes fritz fromager hacha hachas hausser heurt heurte heurter heurtes heurts huiler kart karts lacha lachas leurre leurrer leurres leurs macha machas machat manes manne mannes manquer margent masser menuet menuets meure meures meurs meurt moeurs moyenner mutuel mutuels nettoye nettoyes noces paie paies pair pane paner panes panner payes pays personnelle personnelles poins point pointe pointes points produis quarre quarrer quarres quart quarte quarter quartes quarts quartz quel quels recede receder recedes restaurent retarder sala salarier salas sommons stocker stoker tans tante tantes telephoner tend tende tender tendes tends tente tenter tentes terrasser tics tique tiquer tiques travailler travailles vamp vamps vans vante vanter vantes vend vende vendes vends venter viander viens vient volailler aneth accidente accidentes argente avocate avocates calcule calcules cliente clientes contrates couverte couvertes coutes cuisiniere cuisinieres derniers desserte dessertes documente frit marger meilleures menue menues ouverte ouvertes plate plates produite produites rapportes rentabilise restaurante retarde retardes stocke vendue vendues vent vents ecarte alcoole".split(
    " ",
  ),
);

/** Le son d'un mot, grossièrement : lettres muettes retirées, une seule écriture par son. */
function son(mot: string): string {
  return mot
    .replace(/ch/g, "1")
    .replace(/ph/g, "f")
    .replace(/h/g, "")
    .replace(/x/g, "ks")
    .replace(/qu|q|ck|cc(?![eiy])|c(?![eiy])/g, "k")
    .replace(/ti(?=on|aire)/g, "si")
    .replace(/(?<=[aeiouy])s(?=[aeiouy])/g, "z")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/ge(?=[ao])|g(?=[eiy])/g, "j")
    .replace(/gu(?=[eiy])/g, "g")
    .replace(/(.)\1+/g, "$1")
    .replace(/eau|au/g, "o")
    .replace(/oeu|eu/g, "2")
    .replace(/ou/g, "3")
    .replace(/oi|oy(?=[^aeiou]|$)/g, "4")
    .replace(/oy/g, "4i")
    .replace(/(?:ain|ein|in|im|yn|aim)(?![aeiouymn])/g, "5")
    .replace(/(?:en|em|an|am)(?![aeiouymn])/g, "6")
    .replace(/(?:on|om)(?![aeiouymn])/g, "7")
    .replace(/ai|ei|ay|ey/g, "e")
    .replace(/y/g, "i")
    .replace(/(?:er|ez|[stdxzp]+)$/, "")
    .replace(/e+[sx]?$/, "")
    .replace(/(?<=[a-z0-9])[td]$/, "")
    .replace(/(.)\1+/g, "$1");
}

const PAR_SON = new Map<string, string[]>();
for (const m of MOTS) PAR_SON.set(son(m), [...(PAR_SON.get(son(m)) ?? []), m]);

const pluriel = (m: string) => /[sx]$/.test(m);

function parLeSon(mot: string): string | null {
  const choix = PAR_SON.get(son(mot));
  if (!choix) return null;
  // Même nombre d'abord, puis la même fin : « cliens » est « clients », « raporter » est « rapporter ».
  const note = (c: string) => (pluriel(c) === pluriel(mot) ? 2 : 0) + (c.at(-1) === mot.at(-1) ? 1 : 0);
  return [...choix].sort((a, b) => note(b) - note(a))[0]!;
}

/** « Fermait », « payez », « rangées » : un verbe conjugué, juste tel quel. */
const CONJUGUE = /(?:ai|ais|ait|ez|ees?|iez|ant|erent)$/;
/** « Accidents » pour « accident » : le pluriel du même mot. */
const memeMot = (a: string, b: string) => a.replace(/s$/, "") === b.replace(/s$/, "");

/** Le mot du métier qui se prononce comme celui-ci, ou `null` s'il est déjà juste ou inconnu. */
export function memeSon(mot: string): string | null {
  if (mot.length < 4 || MOTS.has(mot) || VRAIS.has(mot)) return null;
  if (CONJUGUE.test(mot)) return null;
  const seul = parLeSon(mot);
  if (seul) return memeMot(seul, mot) ? null : seul;
  // « Lursaff », « lalcool », « deure » : l'apostrophe a disparu.
  const colle = /^(l|d|j|n|m|qu)([aeiouyh][a-z]{3,})$/.exec(mot);
  const reste = colle && (MOTS.has(colle[2]!) ? colle[2]! : parLeSon(colle[2]!));
  return reste && /^[aeiouyh]/.test(reste) ? `${colle[1]}'${reste}` : null;
}

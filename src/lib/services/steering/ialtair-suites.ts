import { servicesDesJours } from "@/lib/ialtair/services-des-jours";
import { type IntentionId } from "@/lib/ialtair/intentions";
import { nbJours, lirePeriode, seulementPeriode } from "@/lib/ialtair/periode";
import { stockDemande } from "@/lib/ialtair/filtres";
import { suiteDeMoyenne, ventesParServeur, motsPropres, demandeEffectif } from "@/lib/ialtair/precision";
import { type Relance } from "@/lib/ialtair/relance";
import { type Contexte } from "@/lib/ialtair/reponse";
import * as finance from "@/lib/services/steering/ialtair-finance";
import * as terrainAchats from "@/lib/services/steering/ialtair-terrain-achats";
import * as calculs from "@/lib/services/steering/ialtair-calculs";
import { suiteDuCalcul, phraseDuCalcul } from "@/lib/ialtair/calculs";
import { compteDe } from "@/lib/services/steering/ialtair-base";
import { motsDePeriode } from "@/lib/services/steering/ialtair-periodes";

/** « Ses congés ? » après une réponse sur une personne : la question entière, à laquelle son nom est ajouté. */
const PERSONNE: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:et )?(?:(?:il|elle) est (?:en )?(?:repos|repose) quand|quand (?:est ce qu )?(?:il|elle) est (?:en )?repos|(?:et )?ses (?:jours de )?repos)$/,
    "quels sont les jours de repos de",
  ],
  [
    /^(?:et )?ses (?:conges|vacances)$|^(?:et )?(?:il|elle) a (?:encore )?(?:combien de|des) conges$/,
    "combien de conges il reste a",
  ],
  [/^(?:et )?(?:son|quel) contrat$|^(?:il|elle) a quel contrat$/, "quel est le contrat de"],
  [/^(?:et )?(?:ses heures|(?:il|elle) a fait combien d heures)$/, "combien d heures a fait"],
  [/^(?:et )?(?:son planning|ses horaires|(?:il|elle) travaille quand)$/, "planning de"],
];
/** « Lequel est le pire ? » : le sens du classement ; `null` pour « quelle est la différence ? ». */
export const rangDemande = (texte: string): "haut" | "bas" | null =>
  /(?<= |^)(?:pire|plus (?:bas|basse|faible|mauvaise?)|moins (?:forte?|haute?|gros|grosse|bonne?))$/.test(texte)
    ? "bas"
    : /(?<= |^)(?:meilleure?|mieux|plus (?:forte?|haute?|gros|grosse|bonne?)|moins (?:bas|basse|faible|mauvaise?))$/.test(
          texte,
        )
      ? "haut"
      : null;
/** « Et pour 220 000 ? » après « il me manque combien pour 250 000 » : le même calcul, un seul mot changé. */
export function suiteChiffree(ecrit: string, avant: Contexte, today: string): Relance | null {
  const c = avant.precision
    ? compteDe(avant.precision, today, avant.periode ? lirePeriode(avant.periode, today) : null)
    : null;
  // « Clients les samedis soir », puis « et le midi ? » : toujours les samedis, donc pas le midi de tous les jours.
  const longue = nbJours(lirePeriode(avant.periode ?? "", today)?.entiere ?? { from: today, to: today }) > 7;
  if (c?.genre === "ticket_service" && servicesDesJours(avant.derniere ?? avant.precision!, longue)) return null;
  const suite = c ? suiteDuCalcul(ecrit, c) : null;
  return suite ? { genre: "autre", question: phraseDuCalcul(suite), sujets: [calculs.sujetDuCalcul(suite)] } : null;
}
const enPanne = (dit: string) =>
  /(?<= |^)(?:pannes?|(?:marche|chauffe|refroidit|tourne|demarre|allume) (?:pas|plus)|fuit|fuite|casse\w*|lache)(?= |$)/.test(
    dit,
  );
interface Suite {
  ecrit: string;
  avant: Contexte;
  today: string;
  /** La réponse d'avant portait-elle sur un de ces sujets ? */
  a: (...ids: IntentionId[]) => boolean;
  dit: string;
  derniere: string;
}

/** Les deux dernières périodes : laquelle est la meilleure, et de combien. */
function deuxPeriodes({ a, ecrit, avant, today }: Suite): Relance | null {
  const moyenne = suiteDeMoyenne(ecrit, avant.precision ?? avant.question);
  if (moyenne) return { genre: "autre", question: moyenne };
  if (
    avant.periodeAvant &&
    a("ca", "resultat", "couverts", "compte_rendu") &&
    /^(?:et )?(?:(?:c est )?(?:lequel|laquelle|quel mois|quelle semaine|quel jour)(?: des deux)? (?:est |etait )?(?:le |la )?(?:meilleure?|mieux|(?:plus|moins) (?:fort|haut|gros|bas|basse|faible|bon|bonne|mauvais|mauvaise)e?|pire)|(?:le |la )(?:meilleure?|pire|moins bonne?|plus mauvaise?)|(?:l |la |quel(?:le)? (?:est )?(?:l |la )?)?(?:difference|ecart)(?: entre les deux| de combien)?|(?:ca |cela )?(?:fait|donne|represente) (?:quel(?:le)? |une? |combien (?:de |d |comme )?)(?:difference|ecart)|(?:compare|ca fait quoi) (?:les deux|la difference))$/.test(
      ecrit,
    )
  )
    return {
      genre: "autre",
      question: `et par rapport a ${avant.periodeAvant}`,
      sujets: a("compte_rendu") ? ["ca"] : [],
    };
  // « Le CA jour par jour cette semaine », « et la semaine d'avant ? », puis « compare les deux » : les deux totaux.
  if (
    avant.periodeAvant &&
    a("ventes_detail") &&
    /^(?:tu peux |peux tu )?compare(?:r|z)?(?: moi)? (?:les deux|les 2)$/.test(ecrit)
  ) {
    // La plus récente face à la plus ancienne : trois jours face à trois jours, et non à une semaine entière.
    const debut = (q: string | null) => (q && lirePeriode(q, today)?.entiere.from) || "";
    const recente = debut(avant.periodeAvant) > debut(avant.periode);
    return {
      genre: "autre",
      question: recente
        ? `ca ${motsDePeriode(avant.periodeAvant, today)} par rapport a ${motsDePeriode(avant.periode ?? "", today)}`
        : `et par rapport a ${avant.periodeAvant}`,
      sujets: ["ca"],
    };
  }
  return null;
}

/** Un service, une panne, un avis ou une définition : la suite se comprend avec les mots de la réponse d'avant. */
function memeSujet({ a, ecrit, avant, today, derniere }: Suite): Relance | null {
  // « Comment s'est passé hier ? », puis « et le midi ? » : les ventes du service, et non le compte rendu entier.
  const service = /^et (?:le |ce |au )?(midi|soir)$/.exec(ecrit)?.[1];
  if (service && a("compte_rendu")) return { genre: "autre", question: `ca du ${service}`, sujets: ["ca"] };
  // « Le four ne chauffe plus », puis « qui j'appelle ? » ; « qui peut remplacer Léa ? », puis « et si personne ne peut ? ».
  if (
    /^(?:et )?(?:qui (?:est ce que )?(?:j |je |on )?(?:dois |doit )?appel\w+|j appelle qui)$/.test(ecrit) &&
    enPanne(derniere)
  )
    return { genre: "autre", question: "qui appeler pour une panne", sujets: [] };
  if (
    /^(?:et )?si personne (?:ne |n )?(?:peut|veut|est (?:dispo\w*|libre)|accepte)$/.test(ecrit) &&
    /remplac/.test(derniere)
  )
    return { genre: "autre", question: "personne ne peut remplacer un absent", sujets: [] };
  // « Le meilleur vendeur ? », puis « et de desserts ? » : la même limite, et non la carte.
  const vendus = /^et (?:de |d |des |en )(\w+)$/.exec(ecrit)?.[1];
  if (vendus && ventesParServeur(derniere)) return { genre: "autre", question: `qui vend le plus de ${vendus}` };
  // « Combien de réservations samedi ? », puis « dont combien de plus de 6 ? ».
  if (
    a("reservations") &&
    /^(?:et |dont )+(?:combien )?(?:de )?(?:groupes? )?(?:de )?plus de \d{1,3}(?: personnes)?$/.test(ecrit)
  )
    return {
      genre: "autre",
      question:
        `combien de reservations de plus de ${/\d+/.exec(ecrit)![0]} personnes ${motsDePeriode(avant.periode ?? "", today)}`.trim(),
      sujets: ["reservations"],
    };
  // « C'est quoi le food cost ? », puis « et le mien ? » : le chiffre du restaurant.
  const mot =
    /^(?:c est quoi|qu est ce que(?: c est que)?|definition d[eu]?|ca veut dire quoi) (?:le |la |les |l |un |une |du )?(\w+(?: \w+){0,2})$/.exec(
      derniere,
    )?.[1];
  if (
    mot &&
    /^(?:et )?(?:le mien|la mienne|les miens|les miennes|chez (?:moi|nous)|pour (?:moi|nous)|mon resto|le notre|la notre)$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `mon ${mot}` };
  // « Mon chef veut partir », puis « je le remplace comment ? » : l'embauche.
  if (
    /^(?:et )?(?:comment )?(?:je |on )?(?:le |la )?(?:remplace(?:r)?)(?: comment)?$/.test(ecrit) &&
    /(?<= |^)(?:partir|quitter|demission\w*|part|arreter)(?= |$)/.test(derniere)
  )
    return { genre: "autre", question: "embaucher par quoi commencer", sujets: [] };
  // « Un avis négatif cette semaine ? », puis « que dit-il ? » : le dernier de ce genre.
  if (
    a("avis") &&
    /^(?:et )?(?:que dit(?: il| elle)?|il dit quoi|ca dit quoi|qu est ce qu (?:il|elle|on) dit|montre(?: le| la)?(?: moi)?|qui l a (?:ecrit|laisse))$/.test(
      ecrit,
    )
  )
    return {
      genre: "autre",
      question: /(?<= |^)(?:negatifs?|mauvais|pires?|1 etoile|2 etoiles)(?= |$)/.test(derniere)
        ? "le dernier mauvais avis"
        : "le dernier avis",
      sujets: ["avis"],
      sansPeriode: true,
    };
  return null;
}

/** Le classement inverse, un autre fournisseur, le stock ou le prix du même produit. */
function memeProduit({ a, ecrit, dit, derniere }: Suite): Relance | null {
  // « Quel est mon meilleur mois ? », puis « et mon pire ? » : le même classement, dans l'autre sens.
  if (
    /^(?:et )?(?:le |la |mon |ma |les |mes )?(?:pires?|moins bons?|moins bonnes?|plus mauvais\w*)$/.test(ecrit) &&
    /(?<= |^)meilleure?s?(?= |$)/.test(dit)
  )
    return { genre: "autre", question: dit.replace(/(?<= |^)meilleur(e?s?)(?= |$)/, "pire") };
  // « Que faire pour gagner plus ? », puis « et sans augmenter les prix ? » : les mêmes pistes, aucune ne touche aux prix.
  if (
    a("rentabilite") &&
    /^(?:et |mais )?sans (?:augmenter|toucher|monter|changer) (?:a |aux |les |mes |nos )?(?:prix|tarifs)$/.test(ecrit)
  )
    return { genre: "autre", question: dit, sujets: ["rentabilite"] };
  // « Combien je dois à Metro ? », puis « et à Transgourmet ? ».
  const du = a("a_payer") ? /^(?:et |puis )(?:a |chez )(?:la |le |l )?(\w{3,}(?: \w+)?)$/.exec(ecrit)?.[1] : null;
  if (du) return { genre: "autre", question: `combien je dois a ${du}`, sujets: ["a_payer"] };
  // « Le frigo est monté à 9 degrés », puis « je jette quoi ? » : les produits à jeter, et non les pertes du mois.
  if (
    /^(?:et )?(?:(?:je |on )?(?:dois |doit )?jett?e?r? quoi|(?:qu est ce que |que |quoi )(?:je |on )?(?:dois |doit |faut il )?jet\w+)$/.test(
      ecrit,
    ) &&
    /(?<= |^)(?:frigos?|refrigerateurs?|congelateurs?|chambres? froides?|vitrines?)(?= |$)/.test(derniere)
  )
    return { genre: "autre", question: "le frigo est tombe en panne je jette quoi", sujets: [] };
  // « Prix de la farine ? », puis « il m'en reste combien ? ».
  const produit = a("prix_produit") ? terrainAchats.produitDemande(dit) : null;
  if (
    produit &&
    /^(?:et )?(?:il )?(?:m |nous )?(?:en )?reste(?: t il)? combien$|^(?:et )?(?:combien )?il (?:m |nous )?en reste$|^(?:et )?(?:le )?stock$|^j en ai encore$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `il me reste combien de ${produit}`, sujets: ["stock"] };
  // « Stock de beurre ? », puis « chez qui ? » ou « à quel prix ? ».
  const enStock = a("stock") ? stockDemande(dit) : null;
  if (
    enStock &&
    /^(?:et )?(?:chez qui|a quel prix|(?:c est )?(?:a )?combien(?: ca coute)?|ca coute combien|le prix|quel prix)$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `prix du ${enStock}`, sujets: ["prix_produit"] };
  // « Et le loyer ? », puis « ça représente combien ? » : sa part des ventes.
  const charge = a("charges") ? finance.chargeDite(dit) : null;
  if (
    charge &&
    /^(?:et )?(?:ca |il |elle )?(?:represente|pese|fait) (?:combien|quelle part|quel pourcentage)(?: (?:du|de mon) ca)?$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `${dit} represente combien du ca`, sujets: ["charges"] };
  // « Quel plat rapporte le plus ? », puis « et le moins ? ».
  if (/^(?:et )?(?:le |la |les )?moins$/.test(ecrit) && /(?<= |^)(?:le|la|les) plus(?= |$)/.test(dit))
    return { genre: "autre", question: dit.replace(/(?<= |^)(le|la|les) plus(?= |$)/, "$1 moins") };
  // « Ça vaut le coup d'ouvrir le dimanche ? », puis « et le lundi ? ».
  const autreJour = /^(?:et )?le (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/.exec(ecrit)?.[1];
  if (autreJour && a("ventes_detail") && /(?<= |^)(?:ouvrir|fermer|ouvre|ferme)(?= |$)/.test(dit))
    return {
      genre: "autre",
      question: dit.replace(/(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)/, autreJour),
      sujets: ["ventes_detail"],
    };
  return null;
}

/** Les mêmes jours, les mêmes personnes, ou les ventes d'un autre endroit. */
function memesPersonnes({ a, ecrit, avant, today, dit }: Suite): Relance | null {
  // « Réservations demain ? », puis « qui est en repos ? » : les mêmes jours à venir.
  const jours = avant.periode ? lirePeriode(avant.periode, today)?.entiere : null;
  if (
    jours &&
    jours.from > today &&
    !lirePeriode(ecrit, today) &&
    /^(?:et )?qui (?:est|sera|travaille|bosse|ne travaille) ?(?:pas|en repos|en conges?|absente?|la|present)?$/.test(
      ecrit,
    )
  ) {
    const fr = (j: string) => j.split("-").reverse().join("/");
    const quand = jours.from === jours.to ? `le ${fr(jours.from)}` : `du ${fr(jours.from)} au ${fr(jours.to)}`;
    return {
      genre: "autre",
      question: `${ecrit.replace(/^et /, "")} ${quand}`,
      sujets: [/repos|conge|pas|absent/.test(ecrit) ? "absences" : "equipe_jour"],
    };
  }
  // « CA de novembre », puis « et sans la terrasse ? ».
  if (a("ca") && /^(?:et )?(?:sans|hors|sauf) /.test(ecrit) && compteDe(`ventes ${ecrit.replace(/^et /, "")}`, today))
    return { genre: "autre", question: `ventes ${ecrit.replace(/^et /, "")}`, sujets: ["ca"] };
  // « Compare mes restaurants », puis « lequel gagne le plus ? ».
  if (
    a("ca", "couverts") &&
    /(?<= |^)(?:restaurants?|etablissements?)(?= |$)/.test(dit) &&
    /^(?:et )?(?:lequel|laquelle) /.test(ecrit)
  )
    return { genre: "autre", question: "quel restaurant vend le plus", sujets: ["ca"] };
  // « Achats chez le boucher », puis « la dernière facture ? ».
  const chez = a("achats") ? /(?<= |^)chez (?:(?:le|la|les|l) )?[a-z]\w+/.exec(dit)?.[0] : null;
  if (chez && /^(?:et )?(?:la |ma |sa |les |ses )?(?:dernieres?|plus grosses?) factures?$/.test(ecrit))
    return { genre: "autre", question: `${ecrit.replace(/^et /, "")} ${chez}`, sujets: ["achats"] };
  // « Planning de Yanis », puis « il est en repos quand ? », « ses congés ? ».
  const propres = a("equipe_jour", "absences", "personnel") ? motsPropres(dit) : [];
  // « Combien d'heures a fait Yanis ? », puis « qui en a fait le plus ? » : toute l'équipe, et non Yanis seul.
  if (
    propres.length &&
    /(?<= |^)heures?(?= |$)/.test(dit) &&
    /^(?:et )?qui (?:en )?(?:(?:a|fait) )*le (?:plus|moins)(?: travaille)?$/.test(ecrit)
  )
    return {
      genre: "autre",
      question: `qui a fait le ${ecrit.includes("moins") ? "moins" : "plus"} d heures${/(?<= |^)heures? sup/.test(dit) ? " supplementaires" : ""}`,
      sujets: ["personnel"],
    };
  if (propres.length === 1) {
    const suite = PERSONNE.find(([mots]) => mots.test(ecrit));
    if (suite) return { genre: "autre", question: `${suite[1]} ${propres[0]}` };
  }
  // « Combien de salariés ? », puis « en CDI ? », « et en cuisine ? ».
  const contrat = /^(?:et )?(?:en )?(cdi|cdd|apprentissage|extra|stage|cuisine|salle)$/.exec(ecrit)?.[1];
  if (contrat && a("equipe_jour") && demandeEffectif(dit))
    return { genre: "autre", question: `combien de salaries en ${contrat}`, sujets: ["equipe_jour"] };
  // « Combien d'heures a fait Lou ? », puis « elle a des heures sup ? ».
  if (
    a("personnel", "absences") &&
    /(?<= |^)heures?(?= |$)/.test(dit) &&
    /^(?:et )?(?:(?:il|elle|ils|elles) (?:a|ont) (?:fait )?|dont )?(?:combien )?(?:des |d |les )?heures? sup\w*(?: supplementaires?)?$/.test(
      ecrit,
    )
  ) {
    // La période est celle de la dernière réponse, et non celle de la première question.
    const mots = dit.split(" ");
    while (avant.periode && mots.length > 1 && seulementPeriode(mots.at(-1)!)) mots.pop();
    const question = `${mots.join(" ")} ${avant.periode ?? ""}`.trim();
    return {
      genre: "autre",
      question: question.replace(/heures?(?: sup\w*)?/, "heures sup"),
      sujets: ["personnel"],
    };
  }
  return null;
}

/** Une suite qui a besoin de plus que le sujet d'avant : les deux dernières périodes, le produit ou la personne. */
export function suiteDe(ecrit: string, avant: Contexte, today: string): Relance | null {
  const a = (...ids: IntentionId[]) => ids.some((i) => avant.sujets.includes(i));
  const dit = avant.precision ?? avant.question ?? "";
  const derniere = avant.derniere ?? dit;
  const suite: Suite = { ecrit, avant, today, a, dit, derniere };
  // L'ordre compte : la première tournure reconnue l'emporte.
  return deuxPeriodes(suite) ?? memeSujet(suite) ?? memeProduit(suite) ?? memesPersonnes(suite);
}

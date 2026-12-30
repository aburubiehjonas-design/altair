/** Ce sur quoi porte la réponse : les sujets, la période, la comparaison et les établissements. */

import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import {
  type PeriodeLue,
  comparaisons,
  lirePeriode,
  seulementPeriode,
  completerDates,
  nbJours,
  PERIODE_VOISINE,
  periodeRelative,
} from "@/lib/ialtair/periode";
import {
  heuresDUnePersonne,
  paiementDemande,
  canalDemande,
  serviceDemande,
  quantiteVendue,
} from "@/lib/ialtair/precision";
import { MOIS, dernierJour } from "@/lib/ialtair/periode-commun";
import { demandeUnCompte } from "@/lib/ialtair/gestes";
import { FILET_URGENCE } from "@/lib/ialtair/urgences";
import { phraseLue } from "@/lib/ialtair/noms";
import { normaliser, majuscule } from "@/lib/ialtair/texte";
import { type Reponse } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { sansMotsDuCalcul } from "@/lib/ialtair/calculs";
import * as presenceCommun from "@/lib/services/steering/ialtair-presence-commun";
import { SUR_UNE_PERSONNE, precise } from "@/lib/services/steering/ialtair-sujets";
import {
  motsDePeriode,
  queDesMotsDePeriode,
  motsUtiles,
  periodeEcrite,
  uniquesTexte,
} from "@/lib/services/steering/ialtair-periodes";
import { sansSites, separerComparaison, EN_FACE } from "@/lib/services/steering/ialtair-sites";
import { bloc, blocGuide, ECRIRE, capacites } from "@/lib/services/steering/ialtair-exemples";
import { type Echange, type Cloture, type Etablissement } from "@/lib/services/steering/ialtair-echange";
import { type Aides } from "@/lib/services/steering/ialtair-gestes";

/** Les sujets, la période et les établissements de la réponse. */
export interface Portee {
  principal: string;
  /** La période à laquelle on compare. */
  contre: string | null;
  sujets: IntentionId[];
  /** La réponse prolonge celle d'avant. */
  reprend: boolean;
  /** La période de la réponse d'avant est gardée sans que la personne l'ait redite : c'est écrit sous la réponse. */
  memeMoment: boolean;
  /** « Samedi et dimanche » : la seconde période, à laquelle on répond à part. */
  seconde: string | null;
  deduite: string | null;
  aPeriode: boolean;
  textePeriode: string | null;
  suiteAVenir: boolean;
  /** Les mots de la question d'avant que la réponse garde. */
  garde: string | null;
  sites: Etablissement[];
}

const D_AVANT =
  /^(?:(?:le|la|l|au|a|du|de|celui|celle|ceux|celles) )*(?:(mois|semaine|trimestre|annee|an|periode) (?:d avant|precedente?)|(veille)|(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (?:d avant|precedent))$/;
const UN_AN_AVANT =
  /^(?:(?:le|la|au|a) )*meme (?:mois|semaine|jour|periode|trimestre|date) (?:(?:il y a )?(?:un|1) an(?: (?:avant|plus tot|auparavant|en arriere))?|(?:de )?l (?:an|annee) (?:d avant|precedente?|derniere?|passee?))$/;
const FETE_A_DATE_FIXE =
  /(?<= |^)(?:noel|nouvel an|jour de l an|saint (?:valentin|sylvestre)|halloween|14 juillet|fete nationale|toussaint)(?= |$)/;
const NATURE_DITE: Readonly<Record<string, PeriodeLue["nature"]>> = {
  mois: "mois",
  semaine: "semaine",
  annee: "annee",
  an: "annee",
  veille: "jour",
};
/** « Octobre par rapport au mois d'avant » : septembre, et non le mois avant aujourd'hui. Écrite en toutes lettres. */
function periodeDAvant(p: PeriodeLue, ecrite: string, ecrit: string): string | null {
  // « Dimanche dernier par rapport à celui d'avant » : le dimanche d'avant, et non la veille.
  const nomme =
    p.nature === "jour" && /(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(ecrit)?.[0];
  const contre = nomme ? ecrite.replace(/^(?:(?:a|de|le|au|du) )*(?:celui |(?=pre|sui))/, `${nomme} `) : ecrite;
  // « Octobre contre le mois d'après » : novembre.
  if (PERIODE_VOISINE.test(contre)) return periodeRelative(contre, p);
  const m = D_AVANT.exec(contre);
  const dit = m?.[1] ?? m?.[2];
  const date = (iso: string) => iso.split("-").reverse().join("/");
  // « Samedi dernier par rapport au samedi d'avant » : sept jours plus tôt.
  if (m?.[3]) return p.nature === "jour" ? date(dernierJour(m[3], addDaysIso(p.period.from, -1))) : null;
  // « Lundi 14 par rapport à la semaine d'avant » : le lundi d'avant, et non un jour face à sept.
  if (p.nature === "jour" && (dit === "semaine" || dit === "mois"))
    return date(addDaysIso(p.period.from, dit === "semaine" ? -7 : -28));
  // « La première semaine de décembre par rapport à la semaine d'avant » : les sept jours d'avant.
  const septJours = dit === "semaine" && p.nature === "plage" && nbJours(p.period) === 7;
  if (!dit || (!septJours && p.nature !== (NATURE_DITE[dit] ?? p.nature))) return null;
  if (dit === "veille") return date(addDaysIso(p.period.from, -1));
  const { avant } = comparaisons(p);
  if (p.nature === "jour") return date(avant.from);
  if (p.nature === "mois") return `${MOIS[Number(avant.from.slice(5, 7)) - 1]} ${avant.from.slice(0, 4)}`;
  if (p.nature === "annee") return avant.from.slice(0, 4);
  return `du ${date(avant.from)} au ${date(avant.to)}`;
}

type Comparees = Pick<Portee, "principal" | "contre">;

/** « La première quinzaine de novembre contre la deuxième » : le mot écrit une fois vaut pour les deux. */
function rangSeul({ principal, contre }: Comparees) {
  // « La première quinzaine de novembre contre la deuxième », « le premier semestre contre le second ».
  const nue = /^(?:(?:a|la|le|au) )*(premiere?|1ere?|deuxieme|2e|seconde?|troisieme|3e|quatrieme|4e|derniere?)$/.exec(
    contre ?? "",
  )?.[1];
  const suiteDite = /(?<= |^)(?:semaine|quinzaine|trimestre|semestre)(?= |$).*$/.exec(principal)?.[0];
  return nue && suiteDite ? `la ${nue} ${suiteDite}` : contre;
}

/** Le printemps face à l'hiver, ou face à celui d'un an plus tôt. */
function saisonsEnFace({ principal, contre }: Comparees, today: string): Comparees {
  // « Le printemps contre l'hiver » : l'hiver fini, et non les trois premiers jours de celui qui commence.
  const SAISON_NUE = /(?<= |^)(ete|hiver|printemps|automne)(?= |$)(?! (?:20|dernier|passe|prochain|precedent))/;
  if (contre && [principal, contre].every((x) => SAISON_NUE.test(x))) {
    const finie = (x: string) => (lirePeriode(x, today)?.enCours ? x.replace(SAISON_NUE, "$1 dernier") : x);
    principal = finie(principal);
    contre = finie(contre);
  }
  // « Le printemps par rapport au printemps dernier » : celui d'un an plus tôt, et non lui-même.
  const memeSaison = /(?<= |^)(ete|hiver|printemps|automne) (?:dernier|passe|precedent|d avant)$/.exec(
    contre ?? "",
  )?.[1];
  const saisonDite = memeSaison && principal.includes(memeSaison) ? lirePeriode(principal, today) : null;
  if (
    saisonDite &&
    (/ (?:d avant|precedent)$/.test(contre!) || lirePeriode(contre!, today)?.entiere.from === saisonDite.entiere.from)
  )
    contre = `${memeSaison} ${Number(saisonDite.entiere.from.slice(0, 4)) - 1}`;
  return { principal, contre };
}

/** « La première semaine de décembre contre la dernière de novembre » : le mot « semaine » vaut pour les deux. */
function memeDecoupage(principal: string, dite: string) {
  let contre = dite;
  const unite = /(?<= |^)(semaine|quinzaine|week end|moitie)(?= |$)/.exec(principal)?.[1];
  // « Par rapport à celle de novembre » : la première aussi.
  const rang =
    /(?<= |^)(premiere?|1ere?|deuxieme|2e|seconde?|troisieme|3e|quatrieme|4e|derniere?) (?:semaine|quinzaine|week end|moitie)(?= |$)/.exec(
      principal,
    )?.[1];
  if (rang) contre = contre.replace(/^(?:(?:a|la|le) )*(?:celle|celui) (?=(?:de |d |du ))/, `la ${rang} `);
  if (unite && !contre.includes(unite))
    contre = contre.replace(
      /^((?:(?:a|la|le|celle|celui) )*(?:premiere?|1ere?|deuxieme|2e|seconde?|troisieme|3e|quatrieme|4e|derniere?)) (?=(?:de |d |du ))/,
      `$1 ${unite} `,
    );
  return contre;
}

/** La même période, un an avant. */
function unAnPlusTot(principal: string, dite: string, today: string) {
  // « Au même mois, un an avant » : l'année d'avant, et non le mois d'avant.
  const contre = UN_AN_AVANT.test(dite) ? "l an dernier" : dite;
  // « Noël, par rapport à l'an dernier » : le 25 décembre face au 25 décembre, et non au même jour de la semaine.
  if (FETE_A_DATE_FIXE.test(principal) && /^(?:(?:a|au) )?l (?:an|annee) (?:derniere?|passee?)$/.test(contre)) {
    const fete = lirePeriode(principal, today);
    if (fete?.nature === "jour" && fete.period.from < today)
      return `${fete.period.from.slice(8)}/${fete.period.from.slice(5, 7)}/${Number(fete.period.from.slice(0, 4)) - 1}`;
  }
  return contre;
}

/** Le jour ou le mois d'en face, quand il tombe sur la période demandée ou n'est pas fini. */
function enFace(principal: string, contre: string, { today, l }: Echange): Comparees {
  // Un jeudi, « hier, plus que mercredi dernier ? » : le mercredi d'avant, et non hier comparé à lui-même.
  const a = lirePeriode(principal, today),
    b = lirePeriode(contre, today);
  if (a?.nature === "jour" && b?.nature === "jour" && a.period.from === b.period.from)
    contre = addDaysIso(b.period.from, -7).split("-").reverse().join("/");
  // « Compare novembre et décembre » le 24 décembre : le mois en cours d'abord, pour le comparer sur la même durée.
  const finie = a && b && a.nature === b.nature && a.nature !== "jour" && b.enCours && a.period.to < b.period.from;
  // Le résultat d'un mois en cours attend encore des factures : là, le mois fini reste la réponse.
  const sansFactures = !l.intentions.length || ["ca", "personnel", "couverts"].includes(l.intentions[0]!);
  const mots = finie && sansFactures && queDesMotsDePeriode(contre) ? motsDePeriode(principal, today) : "";
  if (mots && principal.includes(mots)) {
    principal = principal.replace(mots, contre);
    contre = mots;
  }
  return { principal, contre };
}

/** La période demandée et celle à laquelle on la compare. */
export function separerPeriodes(e: Echange): Comparees {
  const { today, l, compte } = e;
  // Sujets, période et établissement ; « et la semaine dernière ? » reprend ce qui n'est pas redit.
  const comparee = compte
    ? { principal: sansMotsDuCalcul(l.texte, compte), contre: null }
    : separerComparaison(completerDates(l.texte));
  // « CB contre espèces en novembre » : ce ne sont pas deux périodes, et le mois vaut pour les deux.
  const deuxChoses =
    !!comparee.contre &&
    !lirePeriode(comparee.principal, today) &&
    [paiementDemande, canalDemande, serviceDemande].some((f) => f(comparee.contre!) !== null);
  const dites: Comparees = deuxChoses ? { principal: completerDates(l.texte), contre: null } : comparee;
  const deux = saisonsEnFace({ principal: dites.principal, contre: rangSeul(dites) }, today);
  const { principal } = deux;
  if (!deux.contre) return { principal, contre: deux.contre };
  let contre = unAnPlusTot(principal, memeDecoupage(principal, deux.contre), today);
  // « Le CA d'octobre », puis « par rapport au mois d'avant ? » : le mois avant octobre.
  const gardee = !l.intentions.length || l.suite ? (e.avant?.periode ?? null) : null;
  const passee = lirePeriode(principal, today) ?? (gardee ? lirePeriode(gardee, today) : null);
  const dit = lirePeriode(principal, today) ? principal : normaliser(e.avant?.derniere ?? "");
  if (passee && (!passee.enCours || PERIODE_VOISINE.test(contre)))
    contre = periodeDAvant(passee, contre, dit) ?? contre;
  return enFace(principal, contre, e);
}

/** Les sujets écrits dans la question, avant de regarder la réponse d'avant. */
function sujetsEcrits(l: Echange["l"], dansDocuments: boolean): IntentionId[] {
  return dansDocuments
    ? ["documents"]
    : heuresDUnePersonne(l.texte)
      ? ["personnel"]
      : (!l.intentions.length || (l.devine && l.intentions[0] === "prix_produit")) && quantiteVendue(l.texte)
        ? ["ca"]
        : l.intentions;
}

/** Un détail qui répéterait la même réponse est retiré. */
function sansRedite(dits: IntentionId[], principal: string) {
  let sujets = dits;
  // « Mon panier moyen en livraison » : ce que les clients se font livrer, et non les fournisseurs attendus.
  if (sujets.length > 1 && /(?<= |^)(?:en|a la|sur la) livraisons?(?= |$)/.test(principal))
    sujets = sujets.filter((x) => x !== "livraisons");
  // « Couverts du samedi contre le dimanche en novembre » : le détail des ventes répéterait la même comparaison.
  if (sujets.length > 1 && deuxSortesDeJours(principal)) sujets = sujets.filter((x) => x !== "ventes_detail");
  return sujets;
}

/** Ce qui se mesure sur une période passée : des ventes d'un samedi aux couverts de ce samedi. */
const D_UN_MOMENT: ReadonlySet<IntentionId> = new Set<IntentionId>([
  "ca",
  "couverts",
  "resultat",
  "marge",
  "matiere",
  "prime_cost",
  "personnel",
  "achats",
  "charges",
  "tva",
  "paiements",
  "meilleures_ventes",
  "ventes_detail",
]);
/** « On a eu combien de clients ? » : une phrase au passé. */
const AU_PASSE = /(?<= |^)(?:a|ai|as|ont|avons|avez|avait|avais|avaient|avions|etait|etaient|etions|t il eu)(?= )/;
/** « Combien de couverts ? », « le ticket moyen du coup ? » : rien d'autre que le sujet. */
const SUJET_SEUL =
  /^(?:et |du coup |alors )*(?:combien (?:de |d )|quel(?:le)? |le |la |les |l )\w+(?: \w+){0,2}(?: (?:du coup|alors|donc))?$/;
/** Un repère, un geste ou une habitude ne sont pas ceux de ce jour-là. */
const SANS_MOMENT =
  /(?<= |^)(?:mon|ma|mes|nos|notre|normal\w*|moyenne|d habitude|chaque|par (?:jour|mois|semaine|an)|toujours|depuis|jamais|deja|encore|record|objectif|seuil|faut|doit|dois|peut|peux)(?= |$)/;

/** « On a fait combien samedi ? », puis « on a eu combien de clients ? » : ceux de samedi, et non ceux du mois. */
export function gardeLeMoment({ avant, rel, l, ditBrut, today }: Echange, aPeriode: boolean): boolean {
  if (aPeriode || rel || !avant?.periode || !avant.sujets.length || !l.intentions.length) return false;
  if (!D_UN_MOMENT.has(avant.sujets[0]!) || !l.intentions.every((x) => D_UN_MOMENT.has(x))) return false;
  const p = lirePeriode(avant.periode, today);
  if (!p || p.entiere.from > today) return false;
  return !SANS_MOMENT.test(ditBrut) && (AU_PASSE.test(ditBrut) || SUJET_SEUL.test(ditBrut));
}

/** Le même moment que la réponse d'avant, sans qu'il soit redit. */
function resteAuMemeMoment({ avant, rel, l, ditBrut }: Echange, aPeriode: boolean) {
  // « Combien hier ? », puis « quel plat a le mieux marché ? » ou « qui travaillait ? » : le passé parle du même jour.
  return (
    !!avant?.periode &&
    !aPeriode &&
    /(?<= |^)(?:ce jour|cette semaine|ce mois|cette annee|ce moment) la(?= |$)|^(?:et )?(?:qui (?:travaillait|etait|bossait|servait)|(?:quels?|quelles?) .*(?:a|ont|avai(?:t|ent)) (?:le |la )?(?:plus|mieux|moins)(?= |$))|^(?:et )?(?:le|la) (?:meilleure?|pire|plus \w+) (?:service|heure|produit|plat|vente|moyen de paiement)s?$|^(?:et )?(?:combien|ils|elles) .*cout/.test(
      // Une tournure relue autrement garde le moment dit par les mots écrits.
      rel ? l.texte : ditBrut,
    )
  );
}

/** « Le CA de samedi et de dimanche » : la première période, et la seconde. */
function deuxiemePeriode({ principal: dite, contre }: Comparees, relative: string | null, today: string) {
  // « Couverts en juin et juillet ensemble » : le mot de la fin ne cache pas la seconde période.
  const principal = dite.replace(
    /(?<= et .+) (?:ensemble|cumules?|reunis|confondus|additionnes|au total|en tout)$/,
    "",
  );
  // « Le CA de samedi et de dimanche » : une réponse pour chacune des deux périodes.
  const paire =
    contre || relative || deuxSortesDeJours(principal) || /(?<= |^)entre(?= )/.test(principal)
      ? null // « Novembre et le mois d'avant sur les salaires » : le sujet écrit à la fin ne cache pas la seconde période.
      : / et (.+)$/.exec(principal.replace(/(?<= et .+) (?:sur|pour) (?:les?|la|l|mes|ma|mon) [a-z ]+$/, ""));
  const premiere = paire && lirePeriode(principal.slice(0, paire.index), today);
  // « Septembre et le mois d'avant » : août, et non le mois avant aujourd'hui.
  const voisine =
    premiere && (!premiere.enCours || PERIODE_VOISINE.test(paire![1]!))
      ? periodeDAvant(premiere, paire![1]!, principal.slice(0, paire!.index))
      : null;
  const seconde =
    voisine ?? (premiere && seulementPeriode(paire![1]!) && lirePeriode(paire![1]!, today) ? paire![1]! : null);
  return { premiere: seconde ? principal.slice(0, paire!.index) : principal, seconde };
}

/** « Par rapport à hier » : aujourd'hui est sous-entendu. */
function periodeSousEntendue(contre: string | null, today: string) {
  const face = contre ? lirePeriode(contre, today) : null;
  return face
    ? face.nature === "jour" && face.period.from === addDaysIso(today, -1)
      ? "aujourd hui"
      : (EN_FACE[face.nature] ?? null)
    : null;
}

/** La période de la réponse d'avant, relue comme elle l'avait été. */
function periodeGardee(avant: Echange["avant"], today: string) {
  // Relue plus tard par un autre sujet, « samedi » resterait celui de la réponse d'avant, passé ou à venir.
  return avant?.periode
    ? periodeEcrite(avant.periode, lirePeriode(avant.periode, today, INTENTION[avant.sujets[0]!]?.sens === "futur"))
    : null;
}

/** Les établissements de la réponse : ceux que la question nomme, sinon celui de la réponse d'avant. */
function sitesChoisis({ tousSites, avant, suiteLue, site }: Echange, reprend: boolean) {
  const choisi =
    site.id ??
    (site.tous ? null : reprend || suiteLue || (avant && !avant.sujets.length) ? avant!.etablissement : null);
  const nommes = site.plusieurs;
  return nommes
    ? tousSites.filter((s) => nommes.includes(s.id))
    : choisi && tousSites.some((s) => s.id === choisi)
      ? tousSites.filter((s) => s.id === choisi)
      : tousSites;
}

/** Les sujets, la période et les établissements ; « et la semaine dernière ? » reprend ce qui n'est pas redit. */
export function lirePortee(e: Echange, a: Aides): Portee {
  const { today, avant, site, rel, l, redite, relative } = e;
  const { dansDocuments } = a;
  const { principal, contre } = separerPeriodes(e);
  const aPeriode = !!relative || lirePeriode(principal, today) !== null;
  let sujets = sujetsEcrits(l, dansDocuments);
  const memeMoment = gardeLeMoment(e, aPeriode);
  const reprend =
    !!rel ||
    memeMoment ||
    resteAuMemeMoment(e, aPeriode) ||
    (!!avant && (l.suite || !sujets.length) && (aPeriode || !!site.id || site.tous || sujets.length > 0));
  if (!sujets.length && reprend) sujets = avant!.sujets;
  sujets = sansRedite(sujets, principal);
  const { premiere, seconde } = deuxiemePeriode({ principal, contre }, relative, today);
  const deduite = !aPeriode && !reprend ? periodeSousEntendue(contre, today) : null;
  const dAvant = reprend ? periodeGardee(avant, today) : null;
  const textePeriode = relative ? relative : aPeriode && !(redite && dAvant) ? premiere : (dAvant ?? deduite);
  // « CA des desserts hier », puis « et la semaine dernière ? » : la seconde question porte toujours sur les desserts.
  const suiteAVenir = !!dAvant && (lirePeriode(dAvant, today)?.period.from ?? today) > today;
  const garde = reprend && !l.intentions.length && !precise(l.texte) ? (avant!.precision ?? null) : null;

  return {
    principal,
    contre,
    sujets,
    reprend,
    memeMoment,
    seconde,
    deduite,
    aPeriode,
    textePeriode,
    suiteAVenir,
    garde,
    sites: sitesChoisis(e, reprend),
  };
}

/** Une personne inconnue ou nommée seule, un établissement seul, une question non comprise, une politesse. */
export async function repondreSansSujet(e: Echange, c: Cloture, a: Aides, p: Portee): Promise<Reponse | null> {
  const { ctx, vue, tousSites, brut, ditBrut, avant, site, personnes, l } = e;
  const { fin, refuser, proches, propose } = c;
  const { pages, guides } = a;
  const { sujets, aPeriode } = p;
  if (
    personnes?.inconnu &&
    (!sujets.length || sujets.some((x) => SUR_UNE_PERSONNE.has(x)) || / d essai de /.test(l.texte))
  )
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Personne introuvable",
        texte: `Je ne trouve personne du nom de « ${majuscule(personnes.inconnu)} » dans votre équipe.`,
        liens: pathHidden("/equipe", vue.view) ? [] : [{ href: "/equipe", label: "Ouvrir l'équipe" }],
      }),
      [],
    );
  if (!sujets.length && personnes?.cites.length && !pathHidden("/equipe", vue.view))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: personnes.cites.map(presenceCommun.nomDe).join(", "),
          texte: personnes.cites
            .map(
              (e) =>
                `${presenceCommun.nomDe(e)} est dans votre équipe (${[e.team, ...(tousSites.length > 1 ? tousSites.filter((s) => s.id === e.establishmentId).map((s) => s.name) : [])].join(", ")}).`,
            )
            .join(" "),
          certitude: "sure",
          liens: personnes.cites
            .slice(0, 4)
            .map((e) => ({ href: `/equipe/${e.id}`, label: `Fiche de ${presenceCommun.nomDe(e)}` })),
          aSavoir: personnes.lus.map(phraseLue),
        }),
      ],
      personnes.cites.slice(0, 1).flatMap((e) => [`Planning de ${e.firstName}`, `Congés de ${e.firstName}`]),
    );
  // « Le café du port » : un établissement seul. La suite de la conversation porte sur lui.
  if (!sujets.length && site.id && !motsUtiles(sansSites(normaliser(brut), tousSites)))
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: tousSites.find((s) => s.id === site.id)!.name,
          texte: "Que voulez-vous savoir sur cet établissement ? Vos prochaines questions porteront sur lui.",
          certitude: "sure",
        }),
      ],
      propose(),
      { sujets: [], periode: null, precision: null, question: null, etablissement: site.id },
    );
  if (!sujets.length) {
    // Aucun chiffre reconnu : l'Aide a peut-être le geste. Un compte demandé (« combien… ») n'y est jamais.
    const pas =
      aPeriode || avant?.sujets.length || demandeUnCompte(ditBrut) || ditBrut.split(" ").length < 4
        ? []
        : await guides();
    if (pas.length) return fin([blocGuide(pas, false)], []);
    const trouvees = pages(motsUtiles(l.texte));
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "Je n'ai pas compris",
          texte: aPeriode
            ? "J'ai compris la période, mais pas ce que vous voulez savoir. Précisez par exemple « le CA » ou « la masse salariale »."
            : "Je préfère le dire plutôt que d'inventer une réponse. Essayez avec d'autres mots, ou une des questions ci-dessous.",
          aSavoir: [FILET_URGENCE],
          liens: [...trouvees, ECRIRE],
        }),
      ],
      uniquesTexte([...proches(), ...propose()]).slice(0, 4),
    );
  }
  if (sujets[0] === "politesse")
    return fin(
      [
        bloc({
          sujet: "politesse",
          titre: "IA.LTAIR",
          texte: /merci|super|parfait/.test(l.texte)
            ? "Avec plaisir. Une autre question ?"
            : /^(?:au revoir|a (?:bientot|demain|plus)|bonne (?:journee|soiree|nuit)|bon service|bon courage|bonne continuation)/.test(
                  l.texte,
                )
              ? "Bon service, à bientôt."
              : "Bonjour. Que voulez-vous savoir sur votre restaurant ?",
          certitude: "sure",
        }),
      ],
      propose(),
    );
  if (sujets[0] === "capacites") return fin([capacites(ctx, vue.view)], propose());

  return null;
}

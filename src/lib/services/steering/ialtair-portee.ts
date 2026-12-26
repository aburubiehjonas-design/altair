/** Ce sur quoi porte la réponse : les sujets, la période, la comparaison et les établissements. */

import { INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import { lirePeriode, seulementPeriode, completerDates } from "@/lib/ialtair/periode";
import {
  heuresDUnePersonne,
  paiementDemande,
  canalDemande,
  serviceDemande,
  quantiteVendue,
} from "@/lib/ialtair/precision";
import { demandeUnCompte } from "@/lib/ialtair/gestes";
import { FILET_URGENCE } from "@/lib/ialtair/urgences";
import { phraseLue } from "@/lib/ialtair/noms";
import { normaliser, majuscule } from "@/lib/ialtair/texte";
import { type Reponse } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { sansMotsDuCalcul } from "@/lib/ialtair/calculs";
import * as presence from "@/lib/services/steering/ialtair-presence";
import { SUR_UNE_PERSONNE, precise } from "@/lib/services/steering/ialtair-sujets";
import { motsDePeriode, motsUtiles, periodeEcrite, uniquesTexte } from "@/lib/services/steering/ialtair-periodes";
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

/** La période demandée et celle à laquelle on la compare. */
export function separerPeriodes(e: Echange): Pick<Portee, "principal" | "contre"> {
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
  let principal = deuxChoses ? completerDates(l.texte) : comparee.principal;
  let contre = deuxChoses ? null : comparee.contre;
  // Un jeudi, « hier, plus que mercredi dernier ? » : le mercredi d'avant, et non hier comparé à lui-même.
  if (contre) {
    const a = lirePeriode(principal, today),
      b = lirePeriode(contre, today);
    if (a?.nature === "jour" && b?.nature === "jour" && a.period.from === b.period.from)
      contre = addDaysIso(b.period.from, -7).split("-").reverse().join("/");
    // « Compare novembre et décembre » le 24 décembre : le mois en cours d'abord, pour le comparer sur la même durée.
    const finie = a && b && a.nature === b.nature && a.nature !== "jour" && b.enCours && a.period.to < b.period.from;
    // Le résultat d'un mois en cours attend encore des factures : là, le mois fini reste la réponse.
    const sansFactures = !l.intentions.length || ["ca", "personnel", "couverts"].includes(l.intentions[0]!);
    const mots = finie && sansFactures && seulementPeriode(contre) ? motsDePeriode(principal, today) : "";
    if (mots && principal.includes(mots)) {
      principal = principal.replace(mots, contre);
      contre = mots;
    }
  }
  return { principal, contre };
}

/** Les sujets, la période et les établissements ; « et la semaine dernière ? » reprend ce qui n'est pas redit. */
export function lirePortee(e: Echange, a: Aides): Portee {
  const { today, tousSites, ditBrut, avant, suiteLue, site, rel, l, redite, relative } = e;
  const { dansDocuments } = a;
  const { principal, contre } = separerPeriodes(e);
  const aPeriode = !!relative || lirePeriode(principal, today) !== null;
  let sujets: IntentionId[] = dansDocuments
    ? ["documents"]
    : heuresDUnePersonne(l.texte)
      ? ["personnel"]
      : (!l.intentions.length || (l.devine && l.intentions[0] === "prix_produit")) && quantiteVendue(l.texte)
        ? ["ca"]
        : l.intentions;
  // « Combien hier ? », puis « quel plat a le mieux marché ? » ou « qui travaillait ? » : le passé parle du même jour.
  const memeMoment =
    !!avant?.periode &&
    !aPeriode &&
    /(?<= |^)(?:ce jour|cette semaine|ce mois|cette annee|ce moment) la(?= |$)|^(?:et )?(?:qui (?:travaillait|etait|bossait|servait)|(?:quels?|quelles?) .*(?:a|ont|avai(?:t|ent)) (?:le |la )?(?:plus|mieux|moins)(?= |$))|^(?:et )?(?:le|la) (?:meilleure?|pire|plus \w+) (?:service|heure|produit|plat|vente|moyen de paiement)s?$|^(?:et )?(?:combien|ils|elles) .*cout/.test(
      // Une tournure relue autrement garde le moment dit par les mots écrits.
      rel ? l.texte : ditBrut,
    );
  const reprend =
    !!rel ||
    memeMoment ||
    (!!avant && (l.suite || !sujets.length) && (aPeriode || !!site.id || site.tous || sujets.length > 0));
  if (!sujets.length && reprend) sujets = avant!.sujets;
  // « Le CA de samedi et de dimanche » : une réponse pour chacune des deux périodes.
  const paire = contre || relative || /(?<= |^)entre(?= )/.test(principal) ? null : / et (.+)$/.exec(principal);
  const seconde =
    paire &&
    seulementPeriode(paire[1]!) &&
    lirePeriode(paire[1]!, today) &&
    lirePeriode(principal.slice(0, paire.index), today)
      ? paire[1]!
      : null;
  const face = contre ? lirePeriode(contre, today) : null;
  const deduite =
    !aPeriode && !reprend && face
      ? face.nature === "jour" && face.period.from === addDaysIso(today, -1)
        ? "aujourd hui"
        : (EN_FACE[face.nature] ?? null)
      : null;
  // Relue plus tard par un autre sujet, « samedi » resterait celui de la réponse d'avant, passé ou à venir.
  const dAvant =
    reprend && avant!.periode
      ? periodeEcrite(
          avant!.periode,
          lirePeriode(avant!.periode, today, INTENTION[avant!.sujets[0]!]?.sens === "futur"),
        )
      : null;
  const textePeriode = relative
    ? relative
    : aPeriode && !(redite && dAvant)
      ? seconde
        ? principal.slice(0, paire!.index)
        : principal
      : (dAvant ?? deduite);
  // « CA des desserts hier », puis « et la semaine dernière ? » : la seconde question porte toujours sur les desserts.
  const suiteAVenir = !!dAvant && (lirePeriode(dAvant, today)?.period.from ?? today) > today;
  const garde = reprend && !l.intentions.length && !precise(l.texte) ? (avant!.precision ?? null) : null;
  const choisi =
    site.id ??
    (site.tous ? null : reprend || suiteLue || (avant && !avant.sujets.length) ? avant!.etablissement : null);
  const nommes = site.plusieurs;
  const sites = nommes
    ? tousSites.filter((s) => nommes.includes(s.id))
    : choisi && tousSites.some((s) => s.id === choisi)
      ? tousSites.filter((s) => s.id === choisi)
      : tousSites;

  return {
    principal,
    contre,
    sujets,
    reprend,
    seconde,
    deduite,
    aPeriode,
    textePeriode,
    suiteAVenir,
    garde,
    sites,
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
          titre: personnes.cites.map(presence.nomDe).join(", "),
          texte: personnes.cites
            .map(
              (e) =>
                `${presence.nomDe(e)} est dans votre équipe (${[e.team, ...(tousSites.length > 1 ? tousSites.filter((s) => s.id === e.establishmentId).map((s) => s.name) : [])].join(", ")}).`,
            )
            .join(" "),
          certitude: "sure",
          liens: personnes.cites
            .slice(0, 4)
            .map((e) => ({ href: `/equipe/${e.id}`, label: `Fiche de ${presence.nomDe(e)}` })),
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

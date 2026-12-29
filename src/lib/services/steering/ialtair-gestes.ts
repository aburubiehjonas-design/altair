/** Les questions qui ne demandent pas un chiffre du restaurant : une page, un geste, un jour férié, une limite ou un refus. */

import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { publicHolidays } from "@/lib/forecast/calendar";
import { INTENTION } from "@/lib/ialtair/intentions";
import { lirePeriode, nomJour, periodeTexte, periodeImpossible } from "@/lib/ialtair/periode";
import {
  documentDemande,
  donneePersonnelle,
  rapportDUnPoste,
  salaireDUnePersonne,
  ventesParServeur,
  simulationDemandee,
} from "@/lib/ialtair/precision";
import { gardeSonChiffre, gesteDemande, guidesPour, noterUnePerte } from "@/lib/ialtair/gestes";
import { embaucheDemandee } from "@/lib/ialtair/embauche";
import { normaliser } from "@/lib/ialtair/texte";
import { type Lien, type Reponse } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { coutEmbauche } from "@/lib/services/steering/ialtair-embauche";
import * as presenceCommun from "@/lib/services/steering/ialtair-presence-commun";
import { uniques, motsUtiles, SALAIRE_DE } from "@/lib/services/steering/ialtair-periodes";
import { bloc, sujetPermis, blocGuide } from "@/lib/services/steering/ialtair-exemples";
import { ventesDesServeurs } from "@/lib/services/steering/ialtair-serveurs";
import { LIMITES } from "@/lib/services/steering/ialtair-limites";
import { type Echange, type Cloture } from "@/lib/services/steering/ialtair-echange";

/** Les pages et les guides qui peuvent répondre, et ce que la question vise. */
export interface Aides {
  pages: (q: string) => Lien[];
  guides: () => Promise<ReturnType<typeof guidesPour>>;
  ecrit: string;
  dansDocuments: boolean;
  geste: ReturnType<typeof gesteDemande>;
}

/** Prépare la recherche des pages et des guides pour cette question. */
export function aidesPour(e: Echange): Aides {
  const { vue, brut, ditBrut, site, rel, personnes, l, redite } = e;
  const chercher = (q: string) =>
    (vue.chercherPages?.(q) ?? []).filter((x) => !pathHidden(x.href.split("?")[0]!, vue.view)).slice(0, 5);
  // « Comment ajouter un salarié ? » : la page s'appelle Équipe.
  const pages = (q: string) => {
    const lues = chercher(q);
    return lues.length || !/^(?:salaries?|employes?|serveu\w*|cuisini\w*|collaborateurs?|personnes?)$/.test(q)
      ? lues
      : chercher("equipe");
  };
  // Mots cherchés dans les documents : lus tels qu'ils sont écrits, sans correction d'orthographe.
  const ecrit = redite ?? (rel?.genre === "autre" ? rel.question : normaliser(site.texte || brut));
  const dansDocuments = documentDemande(ecrit) !== null;
  const perte = noterUnePerte(normaliser(brut));
  const geste = perte
    ? "comment"
    : l.ordre || (gardeSonChiffre(l.intentions) && !personnes?.cites.length)
      ? null
      : gesteDemande(ditBrut);
  const guides = async () =>
    guidesPour(
      perte ? "declarer une perte" : site.texte || brut,
      (await vue.guides?.()) ?? [],
      (mot) => !!personnes?.cites.some((p) => normaliser(presenceCommun.nomDe(p)).split(" ").includes(normaliser(mot))),
    );
  return { pages, guides, ecrit, dansDocuments, geste };
}

/** Un ordre (« paie cette facture ») ou un « comment faire » : la page ou le guide, jamais l'action. */
export async function montrerPage(e: Echange, c: Cloture, a: Aides): Promise<Reponse | null> {
  const { ctx, vue, l } = e;
  const { fin } = c;
  const { pages, dansDocuments, geste, guides } = a;
  if (l.ordre) {
    const objet = l.texte.slice(l.texte.indexOf(" ") + 1);
    const sujets = l.intentions.filter((i) => INTENTION[i].page && sujetPermis(ctx, vue.view, i) === "oui");
    return fin(
      [
        bloc({
          sujet: "action",
          titre: "Je ne fais aucune action à votre place",
          texte:
            "Pour votre sécurité, je lis et je calcule, mais je ne modifie, n'envoie et ne paie rien. Vous confirmez vous-même dans la page concernée.",
          certitude: "sure",
          liens: uniques([
            ...pages(motsUtiles(objet)),
            ...sujets.map((i) => ({ href: INTENTION[i].page!, label: INTENTION[i].label })),
          ]).slice(0, 4),
        }),
      ],
      [],
    );
  }
  // « Comment exporter mes ventes ? » : aucun fichier ne se crée ici, la limite le dit plus bas.
  if ((l.ouComment || geste === "comment") && !dansDocuments && !/(?<= |^)exporter(?= |$)/.test(l.texte)) {
    const pas = geste ? await guides() : [];
    if (pas.length) return fin([blocGuide(pas, true)], []);
  }
  if (l.ouComment && !dansDocuments && !/(?<= |^)exporter(?= |$)/.test(l.texte)) {
    const trouves = uniques([
      ...pages(motsUtiles(l.texte)),
      ...l.intentions
        .filter((i) => INTENTION[i].page && sujetPermis(ctx, vue.view, i) === "oui")
        .map((i) => ({ href: INTENTION[i].page!, label: INTENTION[i].label })),
    ]).slice(0, 5);
    if (trouves.length)
      return fin(
        [
          bloc({
            sujet: "page",
            titre: "C'est ici",
            texte:
              trouves.length === 1
                ? `Ouvrez « ${trouves[0]!.label} ».`
                : "Voici les pages qui en parlent, la plus proche en premier.",
            certitude: "sure",
            liens: trouves,
          }),
        ],
        [],
      );
  }

  return null;
}

/** « C'est férié demain ? », « les jours fériés de 2027 ». */
export function repondreFeries(e: Echange, c: Cloture): Reponse | null {
  const { today, l, compte } = e;
  const { fin } = c;
  // « C'est férié demain ? » : oui ou non, avec le nom de la fête.
  const jourDit = /(?<= |^)ferie(?= |$)/.test(l.texte) ? lirePeriode(l.texte, today, true) : null;
  if (jourDit?.nature === "jour") {
    const jour = jourDit.entiere.from;
    const nom = publicHolidays(Number(jour.slice(0, 4))).find((x) => x.date === jour)?.label;
    const dit = `le ${nomJour(jour)} ${jour.split("-").reverse().join("/")}`;
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Jour férié",
          texte: nom ? `Oui, ${dit} est férié : ${nom}.` : `Non, ${dit} n'est pas férié.`,
          certitude: "sure",
          aSavoir: ["Jours fériés de métropole. L'Alsace et la Moselle en ont deux de plus."],
        }),
      ],
      [],
    );
  }
  // « C'est quand Pâques ? », « la fête des mères tombe quel jour en 2027 ? » : la prochaine date.
  const FETE_DITE =
    "(?:le |la |l |les )?((?:lundi de )?(?:paques|pentecote)|ascension|fete des (?:meres?|peres?)|noel|saint valentin|saint sylvestre|toussaint|jour de l an|armistice|14 juillet|15 aout|8 mai|1er mai)(?: (?:en |de )?(20\\d\\d|cette annee|l annee prochaine))?";
  const fete =
    new RegExp(
      `^(?:c est quand|c est quel jour|quand (?:est ce que )?(?:est|c est|tombe|a lieu)|quel(?:le)? (?:jour|date) (?:est|c est|tombe|a lieu)|a quelle date (?:est|tombe)|date de) ${FETE_DITE}$`,
    ).exec(l.texte) ??
    new RegExp(
      `^${FETE_DITE} (?:c est |ca |tombe |est )*(?:quand|quel jour|quelle date|a quelle date)(?: en (20\\d\\d))?$`,
    ).exec(l.texte);
  const fetee = fete && lirePeriode([fete[1], fete[2] ?? fete[3]].filter(Boolean).join(" "), today, true);
  if (fetee?.nature === "jour") {
    const jour = fetee.entiere.from;
    const nom = publicHolidays(Number(jour.slice(0, 4))).find((x) => x.date === jour)?.label;
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Date d'une fête",
          texte: `Le ${nomJour(jour)} ${jour.split("-").reverse().join("/")}.${nom ? " C'est un jour férié." : ` Ce n'est pas un jour férié${fete![1] === "paques" ? ", mais le lundi qui suit en est un" : ""}.`}`,
          certitude: "sure",
        }),
      ],
      [],
    );
  }
  if (
    compte?.genre !== "feries" &&
    (/^(?:les )?(?:jours? )?feries?(?: (?:de |en |cette |l |de l )?(?:annee|an|20\d\d|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois)(?: prochaine?| 20\d\d)?)?$/.test(
      l.texte,
    ) ||
      (/(?<= |^)jours? feries?(?= |$)/.test(l.texte) &&
        /^(?:(?:j ai|on a|ai je|a t on)? ?(?:droit a )?combien|quels?|liste|les|y a|prochains?|(?:c est )?quand)/.test(
          l.texte,
        )))
  ) {
    const annee = lirePeriode(l.texte, today, true) ?? null;
    const p = annee ? annee.entiere : { from: today, to: addDaysIso(today, 365) };
    const jours = [...new Set([p.from.slice(0, 4), p.to.slice(0, 4)])]
      .flatMap((a) => publicHolidays(Number(a)))
      .filter((x) => x.date >= p.from && x.date <= p.to);
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Jours fériés",
          texte: jours.length
            ? `${!annee && /(?<= |^)prochaine?(?= |$)(?! \d)/.test(l.texte) ? `Le prochain est ${jours[0]!.date === today ? "aujourd'hui" : `le ${nomJour(jours[0]!.date)} ${jours[0]!.date.split("-").reverse().join("/")}`} : ${jours[0]!.label}. ` : ""}${pluriel(jours.length, "jour férié", "jours fériés")} ${annee ? `(${periodeTexte(p)})` : "dans les 12 mois à venir"}.`
            : `Aucun jour férié (${periodeTexte(p)}).`,
          points: jours
            .slice(0, 13)
            .map((x) => `${nomJour(x.date)} ${x.date.split("-").reverse().join("/")} : ${x.label}`),
          certitude: "sure",
          aSavoir: ["Jours fériés de métropole. L'Alsace et la Moselle en ont deux de plus."],
        }),
      ],
      [],
    );
  }
  return null;
}

/** Le coût d'une embauche, ce qu'IA.LTAIR ne sait pas faire, ou un geste à suivre dans l'Aide. */
export async function repondreLimite(e: Echange, c: Cloture, a: Aides): Promise<Reponse | null> {
  const { ctx, vue, today, tousSites, brut, ditBrut, site, l, compte } = e;
  const { fin, refuser } = c;
  const { geste, guides } = a;
  const embauche = embaucheDemandee(ditBrut, !!e.personnes?.cites.length) ?? embaucheDemandee(l.texte);
  if (embauche)
    return fin(
      [await coutEmbauche(ctx, site.id ? tousSites.filter((s) => s.id === site.id) : tousSites, today, embauche)],
      [],
    );
  // Lue aussi telle qu'elle est écrite : « exporter les ventes » a pu être corrigé en « emporter ».
  const limite =
    compte || l.texte.startsWith("prevision fermeture") || simulationDemandee(l.texte)?.genre === "prix_plat"
      ? undefined
      : LIMITES.find((x) => x.mots.test(l.texte) || x.mots.test(normaliser(brut)));
  if (limite) {
    const lien = limite.lien && !pathHidden(limite.lien.href, vue.view) ? [limite.lien] : [];
    return refuser(bloc({ sujet: "incompris", titre: limite.titre, texte: limite.texte, liens: lien }), []);
  }
  // « Un salarié s'est coupé », « je veux donner une prime » : un geste à faire, et non un chiffre à lire.
  if (geste) {
    const pas = await guides();
    if (pas.length) return fin([blocGuide(pas, true)], []);
  }
  return null;
}

/** « Combien gagne Lou ? », « et Alex ? » : la rémunération d'une seule personne. */
function salaireVoulu({ avant, personnes, l }: Echange) {
  return (
    salaireDUnePersonne(l.texte) ||
    // « Combien coûte Lou ? », puis « et Alex ? » : le même refus.
    (avant?.refus?.titre === SALAIRE_DE &&
      personnes?.cites.length &&
      /^(?:et )?(?:(?:pour|de|d|celui|celle|le|salaire|combien|a) )*[a-z]+(?: [a-z]+)?$/.test(l.texte)) ||
    // « Que me coûte Yanis cette semaine » : un prénom de l'équipe, et non un fournisseur.
    (personnes?.cites.length === 1 &&
      /^(?:combien|que) (?:(?:me |nous |m a |nous a )?coute|(?:je |on |nous )(?:paie|paye|payons|verse)s?(?: a)?|(?:j ai |on a |nous avons )(?:paye|verse)(?: a)?|(?:a |ont )coute) (?!le |la |les |l )/.test(
        l.texte,
      ))
  );
}

/** Les données jamais données (coordonnées, salaire d'une personne) ou jamais reçues (ventes par serveur, pourboires). */
export async function refuserDonnee(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, today, tousSites, site, personnes, l } = e;
  const { fin, refuser } = c;
  if (donneePersonnelle(l.texte))
    return refuser(
      bloc({
        sujet: "page",
        titre: "Coordonnées",
        texte:
          "Je n'écris pas les coordonnées ici. Celles d'une personne de l'équipe sont dans sa fiche, celles d'un fournisseur dans la sienne.",
        liens: [
          ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
            ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
            : []),
          ...(hasPermission(ctx, "purchases.view") && !pathHidden("/fournisseurs", vue.view)
            ? [{ href: "/fournisseurs", label: "Voir mes fournisseurs" }]
            : []),
        ],
      }),
      [],
    );
  if (salaireVoulu(e))
    return refuser(
      bloc({
        sujet: "page",
        titre: SALAIRE_DE,
        texte:
          "Je ne donne pas la rémunération d'une seule personne : c'est une donnée personnelle. Elle est dans sa fiche, ouverte aux comptes qui en ont le droit.",
        liens: [
          ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
            ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
            : []),
        ],
      }),
      sujetPermis(ctx, vue.view, "personnel") === "oui" ? [INTENTION.personnel.exemples[0]!] : [],
    );
  if (rapportDUnPoste(l.texte))
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Ce que rapporte un poste",
        texte:
          "Aucune vente n'est liée à une personne de la cuisine ou de la plonge : je ne peux pas dire ce qu'elle rapporte. Regardez plutôt la masse salariale en part du CA, et les heures prévues face aux couverts.",
      }),
      sujetPermis(ctx, vue.view, "personnel") === "oui" ? [INTENTION.personnel.exemples[0]!] : [],
    );
  // « Le chiffre de Lou en novembre », « la part de Lou dans le CA » : ses ventes, si la caisse porte son nom.
  const chiffreDUnePersonne =
    !!personnes?.cites.length &&
    /(?<= |^)(?:vend\w*|encaisse\w*|chiffres?|ca|ventes?|ticket moyen)(?= |$)/.test(l.texte) &&
    !/(?<= |^)(?:heures?|horaires?|planning|travaill\w*|shifts?|salaires?|coute?\w*|gagne|paye\w*|conges?|absen\w*|sam)(?= |$)/.test(
      l.texte,
    );
  // « Combien Camille a vendu hier ? » : ses ventes, et non celles du restaurant.
  const dVente =
    ventesParServeur(l.texte) ||
    (!!personnes?.cites.length && l.intentions[0] === "ca" && /(?<= |^)(?:vend\w*|encaisse\w*)(?= |$)/.test(l.texte));
  if (dVente || chiffreDUnePersonne) {
    const vendu = await ventesDesServeurs(
      e,
      site.id ? tousSites.filter((x) => x.id === site.id) : tousSites,
      l.texte,
      personnes?.cites ?? [],
      !dVente,
    );
    if (!vendu && !dVente) return null;
    if (vendu && vendu.sujet !== "incompris") return fin([vendu], []);
    return refuser(
      vendu ??
        bloc({
          sujet: "incompris",
          titre: "Ventes par serveur",
          texte:
            "Vos ventes importées ne disent pas qui a servi : je ne peux pas donner de chiffre par serveur. Si votre caisse exporte le nom du serveur, ajoutez cette colonne au fichier importé.",
        }),
      sujetPermis(ctx, vue.view, "ca") === "oui" ? [INTENTION.ca.exemples[0]!] : [],
    );
  }
  if (/(?<= |^)pourboires?(?= |$)/.test(l.texte))
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Pourboires",
        texte: "ALTAIR ne suit pas les pourboires : je n'ai aucun chiffre à vous donner.",
      }),
      sujetPermis(ctx, vue.view, "paiements") === "oui" ? [INTENTION.paiements.exemples[0]!] : [],
    );
  const impossible = periodeImpossible(l.texte, today);
  if (impossible)
    return refuser(bloc({ sujet: "incompris", titre: "Date à vérifier", texte: impossible }), [], l.intentions);

  return null;
}

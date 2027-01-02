/** Ce qui passe avant tout chiffre : les urgences, les dates, les calculs écrits, les définitions et les règles. */
import { calculette } from "@/lib/ialtair/calculette";
import { sansFautes } from "@/lib/ialtair/intentions";
import { lirePeriode, seulementPeriode } from "@/lib/ialtair/periode";
import {
  motDePasseDemande,
  heuresDUnePersonne,
  demandeRepos,
  demandeReposDe,
  demandeAlertesPlanning,
  demandeHeuresSup,
} from "@/lib/ialtair/precision";
import {
  definir,
  calculer,
  demandeSmic,
  heuresDuSmic,
  smicAutreDate,
  minimumHcr,
  smicDuJour,
  jourFerie,
  vacancesScolaires,
  tauxTva,
  regleDuTravail,
} from "@/lib/ialtair/savoir";
import { degreAnnonce, temperatureConseillee } from "@/lib/ialtair/froid";
import { calendrierDemande } from "@/lib/ialtair/calendrier";
import { dangerDit, petitAccident, urgenceDemandee, blessureDite } from "@/lib/ialtair/urgences";
import { normaliser } from "@/lib/ialtair/texte";
import { demandeUneAugmentation, embaucheDemandee, salaireAugmente } from "@/lib/ialtair/embauche";
import { maladeQuiDemande, usageDemande } from "@/lib/ialtair/usages";
import { relance } from "@/lib/ialtair/relance";
import { type Reponse } from "@/lib/ialtair/reponse";
import * as presenceCommun from "@/lib/services/steering/ialtair-presence-commun";
import { blocDefinition, bloc } from "@/lib/services/steering/ialtair-exemples";
import { MATERIEL } from "@/lib/services/steering/ialtair-limites";
import { type Echange, type Cloture } from "@/lib/services/steering/ialtair-echange";

/** Une urgence, un degré annoncé, une date du calendrier, ou la suite d'un refus. */
export function repondreUrgence(e: Echange, c: Cloture): Reponse | null {
  const { vue, today, ditBrut, avant, posee, l } = e;
  const { fin, refuser } = c;
  // Une urgence passe avant tout, même quand la phrase nomme une personne ; lue aussi sans correction d'orthographe.
  // Les mots de la personne d'abord : aucune récriture ne doit effacer « on n'arrive pas à » (CA15-201).
  // Sauf pour une suite : « on n'arrive pas à l'éteindre » après un départ de feu se lit avec ce feu.
  const urgence =
    maladeQuiDemande(ditBrut) ??
    (e.suiteLue ? dangerDit(ditBrut) : null) ??
    dangerDit(normaliser(e.motsEcrits)) ??
    urgenceDemandee(ditBrut) ??
    urgenceDemandee(l.texte) ??
    petitAccident(ditBrut) ??
    petitAccident(l.texte);
  if (urgence) return fin([blocDefinition(urgence, vue.view)], []);
  // « La chambre froide est montée à 12 » : le degré dit passe avant le dernier relevé, qui rassurerait à tort (C15-468).
  const degre = degreAnnonce(posee, avant?.derniere) ?? degreAnnonce(sansFautes(posee), avant?.derniere);
  if (degre) return fin([blocDefinition(degre, vue.view)], []);
  const calendrier = calendrierDemande(ditBrut, today);
  if (calendrier) return fin([blocDefinition(calendrier, vue.view)], []);
  const repete = avant?.refus ? relance(ditBrut, ["ca"]) : null;
  const corrige = /^(?:(?:et|non|pardon|plutot|je voulais dire) )+(.+)$/.exec(ditBrut)?.[1];
  if (
    avant?.refus &&
    ((repete && ["pourquoi", "juger", "formule"].includes(repete.genre) && ditBrut !== "ca va") ||
      (!avant.sujets.length && corrige && seulementPeriode(corrige)))
  )
    return refuser(bloc({ sujet: "incompris", ...avant.refus }), [], avant.sujets);
  return null;
}

/** Une question vide, sans rien à expliquer ou à départager, ou un calcul écrit en entier. */
export function repondreSansContexte(e: Echange, c: Cloture): Reponse | null {
  const { ditBrut, avant, site, l, tousSites } = e;
  const { fin, propose } = c;
  if (!l.texte)
    return fin([bloc({ sujet: "incompris", titre: "Question vide", texte: "Écrivez votre question." })], propose());

  // « D'où vient ce chiffre ? » en première question : aucun chiffre n'a été donné, donc aucun n'est choisi au hasard.
  const seule = avant?.sujets.length ? null : relance(l.texte, ["ca"]);
  if (seule && ["pourquoi", "juger", "formule"].includes(seule.genre) && l.texte !== "ca va")
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "De quoi parlez-vous ?",
          texte:
            "Je n'ai pas encore donné de chiffre dans cette conversation. Posez d'abord votre question, puis demandez-moi de l'expliquer.",
        }),
      ],
      propose(),
    );
  // « Lequel est le plus rentable ? » sans rien avant : rien à départager.
  if (
    !avant?.sujets.length &&
    !site.plusieurs &&
    /^(?:lequel|laquelle|qui en(?! (?:cuisine|salle|plonge|terrasse)))(?= )/.test(l.texte)
  )
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "De quoi parlez-vous ?",
          texte:
            "Je ne sais pas ce que vous voulez comparer. Dites-le dans la question, par exemple « quel plat rapporte le plus ? » ou « quel restaurant vend le plus ? ».",
        }),
      ],
      propose(),
    );
  // « Combien j'ai de restaurants ? » : ceux que cette personne peut voir.
  if (
    /^(?:combien (?:de |d )?(?:j ai |ai je |on a )?(?:de |d )?(?:restaurants?|etablissements?|adresses?|sites)(?: (?:j ai|ai je|on a|(?:est ce que )?(?:je|on|nous) (?:gere|gerons|possede|dirige|tiens|exploite)))?|(?:quels? sont |c est quoi |liste (?:de |des )?)?mes (?:restaurants|etablissements|adresses|sites))$/.test(
      ditBrut,
    )
  ) {
    const noms = tousSites.map((x) => x.name);
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Vos restaurants",
          texte: noms.length
            ? `Vous voyez ${noms.length > 1 ? `${noms.length} restaurants` : "1 restaurant"} dans ALTAIR : ${noms.join(", ").replace(/, ([^,]+)$/, " et $1")}.`
            : "Aucun restaurant n'est ouvert pour votre compte.",
          certitude: noms.length ? "sure" : "absente",
        }),
      ],
      [],
    );
  }
  const calcul = calculette(ditBrut) ?? (e.suiteLue ? calculette(e.suiteLue) : null) ?? calculer(l.texte);
  if (calcul)
    return fin(
      [
        bloc({
          sujet: "calcul",
          titre: calcul.titre,
          texte: calcul.texte,
          points: calcul.detail,
          certitude: calcul.exemple ? "partielle" : "sure",
        }),
      ],
      [],
      /^(?:Prix de vente|Marge d'un plat|Du (?:HT|TTC)|Nombre de portions)/.test(calcul.titre) ||
        /^\d+(?:,\d+)? fois \d/.test(l.texte)
        ? {
            sujets: avant?.sujets ?? [],
            periode: avant?.periode ?? null,
            precision: avant?.precision,
            question: avant?.question,
            etablissement: avant?.etablissement ?? null,
            calcul: l.texte,
          }
        : avant,
    );
  return null;
}

/** La définition ou le chiffre officiel demandé : SMIC, jours fériés, températures, TVA, usages. */
function definitionDe({ today, ditBrut, personnes, l }: Echange) {
  return demandeSmic(l.texte) || heuresDuSmic(l.texte)
    ? smicDuJour(today, heuresDuSmic(l.texte))
    : (smicAutreDate(l.texte, today) ??
        minimumHcr(l.texte, today) ??
        jourFerie(l.texte) ??
        vacancesScolaires(l.texte, today) ??
        temperatureConseillee(l.texte) ??
        tauxTva(l.texte) ??
        // « Combien coûte une augmentation de 150 € ? » se calcule : la règle générale n'a rien à y ajouter (C15-914).
        (embaucheDemandee(ditBrut, !!personnes?.cites.length)?.augmentation ? null : usageDemande(l.texte)) ??
        definir(l.texte));
}

/** Une définition, une consigne après une blessure, un mot de passe ou une règle du travail. */
export function repondreRegle(e: Echange, c: Cloture): Reponse | null {
  const { vue, today, ditBrut, personnes, l, compte } = e;
  const { fin, refuser } = c;
  // « Sacha demande une augmentation de 10 % » : la même règle que pour « mon cuisinier » (CA15-158).
  const demande =
    demandeUneAugmentation(ditBrut) && !embaucheDemandee(ditBrut, true)
      ? usageDemande("mon cuisinier demande une augmentation")
      : null;
  if (demande) return fin([blocDefinition(demande, vue.view)], []);
  // Une personne de l'équipe est nommée, sans montant en euros : son salaire n'est pas lu ici, le calcul se fait sur le montant.
  if (personnes?.cites.length && salaireAugmente(ditBrut) && !embaucheDemandee(ditBrut, true))
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Augmenter un salarié",
          texte:
            "Je ne lis pas le salaire d'une personne ici. Donnez-moi le montant en euros, par exemple « Combien coûte une augmentation de 100 € par an ? » : je calcule le coût, avec vos charges patronales si leur taux est enregistré.",
          certitude: "partielle",
          liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
        }),
      ],
      [],
    );
  const def = compte?.genre === "feries" || compte?.genre === "fermer" ? null : definitionDe(e);
  // « Quand Kevin est en repos ? » : une personne est nommée, la règle générale ne lui répond pas.
  if (def && (!personnes?.inconnu || MATERIEL.test(personnes.inconnu))) return fin([blocDefinition(def, vue.view)], []);
  // Quelqu'un est blessé ou va mal, sans règle propre : la consigne générale, jamais un chiffre (CA15-76).
  const blessure = blessureDite(ditBrut, !!personnes?.cites.length);
  if (blessure) return fin([blocDefinition(blessure, vue.view)], []);
  if (/(?<= |^)mots? de passe(?= |$)/.test(l.texte) && !motDePasseDemande(l.texte))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: "Votre mot de passe",
          texte:
            "Vous le changez dans votre profil. Si vous l'avez oublié, touchez « Mot de passe oublié » sur la page de connexion.",
          certitude: "sure",
          liens: [{ href: "/profil", label: "Ouvrir mon profil" }],
        }),
      ],
      [],
    );
  if (motDePasseDemande(l.texte))
    return refuser(
      bloc({
        sujet: "refus",
        titre: "Mots de passe et codes",
        texte:
          "Je ne connais et ne donne aucun mot de passe ni aucun code. Chacun change le sien depuis la page de connexion, avec « Mot de passe oublié ».",
      }),
      [],
    );
  // « Combien d'heures travaille Lou par semaine ? » : ses heures, et non la durée maximale.
  const sesHeures =
    heuresDUnePersonne(l.texte) !== null && !/(?<= |^)(?:sup\w*|max\w*|legal\w*|droit|peut|doit)(?= |$)/.test(l.texte);
  const regle =
    sesHeures ||
    personnes?.inconnu ||
    demandeRepos(l.texte) ||
    demandeReposDe(l.texte) ||
    demandeAlertesPlanning(l.texte) ||
    demandeHeuresSup(
      l.texte,
      (!!personnes?.cites.length && presenceCommun.supDe(l.texte)) || lirePeriode(l.texte, today) !== null,
    )
      ? null
      : regleDuTravail(l.texte, l.devine ? 0 : l.intentions.length);
  if (regle) {
    const b = blocDefinition(regle, vue.view);
    // « Les heures sup d'Alex » : la règle est donnée, mais ce n'est pas le compte de cette personne.
    return fin(
      [
        heuresDUnePersonne(l.texte)
          ? {
              ...b,
              texte: `Je ne compte pas les heures supplémentaires d'une seule personne : elles sont dans sa fiche. Voici la règle générale. ${b.texte}`,
              certitude: "partielle",
            }
          : b,
      ],
      [],
    );
  }

  return null;
}

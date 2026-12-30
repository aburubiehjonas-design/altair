/**
 * « La date de livraison est déjà passée. » : la personne recopie le message rouge d'ALTAIR dans l'aide (tour 164). Il y en a
 * plus de mille ; ils tiennent en quelques familles, chacune avec sa cause et le geste qui débloque. Une phrase n'est reconnue que si elle ressemble à un vrai message du code
 * (`messages-rouges.json`) : « la date du yaourt est passée » est une question (tour 170). Côté serveur : la liste est longue.
 */
import { normaliser } from "@/lib/ialtair/texte";
import MESSAGES from "./messages-rouges.json";

export type RedMessage = { titre: string; texte: string };

const mots = (re: string) => new RegExp(`(?:^| )(?:${re})(?: |$)`);

/** La première famille qui correspond gagne : la cause précise passe avant la forme de la phrase. */
const FAMILLES: readonly { si: RegExp; dit: RedMessage }[] = [
  {
    si: mots(
      "ne trouve pas votre fiche salarie|reliee? a aucune fiche salarie|votre fiche n est plus active|votre fiche est close",
    ),
    dit: {
      titre: "Votre compte et votre fiche salarié",
      texte:
        "ALTAIR ne trouve pas de fiche salarié en cours pour votre compte. Un responsable règle cela dans Équipe : il ouvre votre fiche, puis l'onglet Accès. Dites-lui avec quelle adresse e-mail vous vous connectez.",
    },
  },
  {
    si: mots(
      "rechargez|rouvrez (?:la|sa) (?:page|fiche)|vient d etre (?:modifie|change|corrige|annule|pris)e?|vient de changer|entre temps",
    ),
    dit: {
      titre: "Cela a changé pendant que la page était ouverte",
      texte:
        "Un collègue, ou vous dans un autre onglet, a touché à la même chose. Rechargez la page et relisez : c'est peut-être déjà fait. Sinon, refaites votre geste.",
    },
  },
  {
    si: mots(
      "n est pas (?:connectee?|configuree?)(?: pour cet etablissement)?|non (?:configuree?|reliee?)(?: pour cette organisation)?|(?:connectez|activez) d abord (?:ce service|l envoi)|reliez (?:d abord|a nouveau)|aucune fiche google reliee",
    ),
    dit: {
      titre: "Un compte extérieur n'est pas relié",
      texte:
        "Ce geste passe par un autre service : Google, Pennylane, la caisse ou votre boîte e-mail. Reliez-le dans Réglages › Connexions, puis recommencez. Vous ne voyez pas cette page ? Demandez au responsable du compte.",
    },
  },
  {
    si: mots("trop d essais|attendez une minute|reessayez dans (?:une|quelques) (?:heure|minutes?)|trop de recherches"),
    dit: {
      titre: "Trop de demandes en peu de temps",
      texte:
        "ALTAIR s'arrête un moment pour protéger votre compte. Attendez quelques minutes sans rien toucher, puis recommencez une seule fois.",
    },
  },
  {
    si: mots(
      "trop volumineu(?:x|se)|trop (?:lourde?|grande?) (?:\\d+|une fois|pour|a imprimer)|format non pris en charge|(?:doit|doivent) etre (?:une? )?(?:image )?(?:png|jpeg|pdf)|image jpeg png ou webp|(?:fichier|photo|image|pdf|video) (?:\\w+ )?illisible|format (?:accepte|non reconnu)|pdf seulement|ce fichier ne convient pas",
    ),
    dit: {
      titre: "Le fichier ne convient pas",
      texte:
        "Il est trop lourd ou d'un format que cette page ne lit pas : le message dit lequel. Un PDF trop lourd s'allège dans AltairPDF. Pour une photo, reprenez-la avec le téléphone, ou enregistrez-la en JPEG.",
    },
  },
  {
    si: mots(
      "ce lien (?:n est plus valable|a expire|ne sert plus)|(?:effacee?|expiree?|interrompue?)(?: \\w+){0,3} (?:envoyez|relancez|redeposez|recommencez)\\w*(?: \\w+)*",
    ),
    dit: {
      titre: "C'est trop vieux pour servir encore",
      texte:
        "Un lien, un code ou un fichier en attente ne sert qu'un moment, pour votre sécurité. Rien n'est abîmé : demandez un nouveau lien ou un nouveau code, ou envoyez le fichier une nouvelle fois.",
    },
  },
  {
    si: mots(
      "adressez vous a votre responsable|demandez(?: \\w+){0,4} a (?:un|votre) responsable|demandez a la direction|seul le proprietaire|(?:de |a )votre perimetre|votre role ne permet pas|demande le droit de|(?:seule?s? (?:un|une|la) )(?:responsable|direction|personne)|reservee? (?:aux|a la) (?:tablettes|direction|\\w+ haccp)|vous ne pouvez (?:pas )?(?:donner|retirer) (?:acces|votre)",
    ),
    dit: {
      titre: "Ce geste revient à quelqu'un d'autre",
      texte:
        "Votre accès ne permet pas de le faire vous-même. Montrez le message à votre responsable ou au propriétaire du compte : il peut le faire, ou changer votre accès.",
    },
  },
  {
    si: mots("mots de passe ne correspondent pas"),
    dit: {
      titre: "Les deux mots de passe sont différents",
      texte:
        "Le même mot de passe se tape deux fois. Effacez les deux cases, touchez l'œil pour voir ce que vous écrivez, et recommencez doucement.",
    },
  },
  {
    si: mots("session expiree|votre connexion a change|page est ouverte depuis longtemps"),
    dit: {
      titre: "Vous êtes resté longtemps sur la page",
      texte:
        "Pour votre sécurité, ALTAIR demande de confirmer que c'est vous. Reconnectez-vous si on vous le demande, relisez ce que vous aviez écrit, puis validez de nouveau.",
    },
  },
  {
    si: mots(
      "http \\d+|erreur technique|altair a eu un probleme|(?:indisponible|impossible)(?: \\w+)? pour le moment|pennylane n a pas rendu|reessayez (?:plus tard|demain|dans un instant)|n est pas encore ouvert sur ce serveur",
    ),
    dit: {
      titre: "Cela ne vient pas de vous",
      texte:
        "Un service n'a pas répondu, chez ALTAIR ou chez un partenaire comme Google ou Pennylane. Attendez quelques minutes, puis réessayez. Toujours pareil une heure après ? Écrivez à ALTAIR en recopiant le message.",
    },
  },
  {
    si: mots(
      "hors plage|non conformes?(?: \\d+)? (?:indiquez|decrivez|choisissez)|indiquez (?:aussi )?(?:l action corrective|ce qui a ete fait|ce que vous avez fait)",
    ),
    dit: {
      titre: "Il faut dire ce que vous avez fait",
      texte:
        "La mesure sort de la règle : ALTAIR garde la trace de votre réaction. Écrivez-la en quelques mots, par exemple « porte refermée, produits déplacés » ou « livraison refusée », puis validez.",
    },
  },
  {
    si: mots(
      "dans le futur|a l avance|ne peut pas (?:preceder|finir avant|finir apres)|doit etre apres|est avant (?:son debut|la remise)|(?:date|echeance) (?:\\w+ ){0,4}est (?:deja )?passee",
    ),
    dit: {
      titre: "La date n'est pas possible",
      texte:
        "Relisez le jour, le mois et surtout l'année. Un fait passé se note à sa vraie date, jamais à une date à venir. Un rendez-vous, une livraison ou une échéance se met aujourd'hui ou plus tard. Une fin vient toujours après son début.",
    },
  },
  {
    si: /^(?:date|heures?|siren|siret|jeton|prix|montant|quantite|volume|nombre|unite|numero|adresse|portions?|code|photo|image|identifiant|motif|clef?|taux|duree|etalement)(?: [a-z0-9]+){0,5} (?:invalide?s?|illisibles?|incompletes?|incorrecte?s?|attendues?|inconnue?s?|trop longue?s?)(?: |$)/,
    dit: {
      titre: "Ce qui est écrit dans la case n'est pas compris",
      texte:
        "Effacez la case et écrivez de nouveau, sans lettre ni espace en trop. Un prix : 12,50. Une heure : 14:30. Une date : jour, mois et année. Un téléphone : 06 12 34 56 78. Un code se recopie en entier.",
    },
  },
  {
    si: /^(?:indiquez|choisissez|cochez|ecrivez|saisissez|renseignez|precisez|donnez|repondez|tracez|remplissez|comptez|ajoutez) |^(?:prenom|nom|motif|date|heure|numero|montant|objet|titre|adresse|e mail|telephone)(?: [a-z]+){0,5} obligatoires?(?: |$)|^rien a enregistrer/,
    dit: {
      titre: "Il manque une information",
      texte:
        "ALTAIR attend ce que dit le message. Remontez dans la page et cherchez la case vide, souvent marquée d'une étoile rouge, ou la ligne à cocher. Remplissez-la, puis touchez de nouveau le bouton.",
    },
  },
  {
    si: /^(?:ce|cet|cette|ces) .*(?:est|sont|a|ont) deja (?!payee?)/,
    dit: {
      titre: "C'est déjà fait",
      texte:
        "Un collègue l'a fait, ou le bouton a été touché deux fois. Rechargez la page pour voir où cela en est. C'était une erreur ? Cherchez ici « annuler », puis le nom de la chose.",
    },
  },
  {
    si: /^(?:ce|cet|cette|la|le) (?:[a-z]+ ){1,5}est archivee?$|^[a-z]+ archivee? (?:il|elle|commande|reactivez)/,
    dit: {
      titre: "C'est rangé dans les archives",
      texte:
        "Ce qui est archivé se lit, mais ne se change plus. Retrouvez-le dans la liste, avec les archivés, et remettez-le en service. Vous pourrez ensuite le modifier.",
    },
  },
  {
    si: /^[a-z]+ez d abord /,
    dit: {
      titre: "Une étape vient avant",
      texte:
        "ALTAIR ne peut pas faire ce geste tout de suite. Faites d'abord ce que dit le message, puis revenez ici : ce sera possible.",
    },
  },
  {
    si: mots(
      "porten?t? deja ce nom|existe deja|numero de \\w+ deja utilise|^un \\w+ apparait deux fois|nom est reserve",
    ),
    dit: {
      titre: "Il y en a déjà un pareil",
      texte:
        "Cherchez-le dans la liste, et parmi les archivés : il suffit souvent de le reprendre. Si ce sont bien deux choses différentes, donnez un nom plus précis, par exemple avec la taille ou le lieu.",
    },
  },
  {
    si: mots(
      "(?:\\d+ (?:[a-z]+ ){1,4}|caracteres |fois )(?:au plus|au maximum|max)|trop (?:longue?|de) .*(?:au plus|max|d un coup|un seul dossier)|entre \\d+ et \\d+ (?:caracteres|heures)|\\d+ a \\d+ caracteres",
    ),
    dit: {
      titre: "C'est trop, ou trop long",
      texte:
        "Le message donne la limite. Un texte se raccourcit. Une longue liste se fait en plusieurs fois, et une longue période se coupe en deux.",
    },
  },
  {
    si: mots(
      "n est plus (?:modifiable|en attente|valide|proposee?)|ne (?:peut|peuvent) plus etre \\w+|ne se (?:corrige|modifie) plus|n attend (?:pas|plus) de \\w+|deja (?:validee?|envoyee?|annulee?|signee?|archivee?|repondue?|terminee?)$|historique est fige",
    ),
    dit: {
      titre: "C'est trop tard pour le changer",
      texte:
        "Une fois envoyé, signé, validé ou annulé, cela reste tel quel, pour garder une trace. Une erreur ? Annulez-le si le bouton existe, puis refaites-en un juste. Sinon, montrez-le à votre responsable.",
    },
  },
  {
    si: /^(?!(?:un|une|mon|ma|mes|le|la|les|des|ce|cette|notre|nos|position|localisation|adresse) )[a-z]+(?: [a-z]+){0,6} introuvables?(?: |$)|(?:^| )(?:est|sont) introuvables? (?:ou|dans?) /,
    dit: {
      titre: "ALTAIR ne le trouve pas ici",
      texte:
        "Il a été supprimé ou archivé, ou il est dans un autre de vos restaurants. Regardez en haut de l'écran quel restaurant est choisi, puis cherchez dans la liste au lieu de reprendre un ancien lien.",
    },
  },
];

const lire = (x: string) => normaliser(x).trim().replace(/\s+/g, " ");
const famille = (lu: string) => FAMILLES.find((f) => f.si.test(lu))?.dit;
/** Mots comparés : sans les nombres, ni la marque du pluriel. */
const motsDe = (lu: string) =>
  new Set(lu.split(" ").flatMap((m) => (!m || /^\d/.test(m) ? [] : [m.replace(/s$/, "")])));

type Connu = { mots: Set<string>; trous: boolean; dit: RedMessage };
let index: { connus: Connu[]; poids: (mot: string) => number } | undefined;

/** Chaque message d'une famille, entier et réduit à sa première phrase : on recopie souvent le début seulement. */
function connus() {
  if (index) return index;
  const vus = new Map<string, number>();
  const liste: Connu[] = [];
  for (const m of MESSAGES) {
    motsDe(lire(m.replaceAll("…", " "))).forEach((x) => vus.set(x, (vus.get(x) ?? 0) + 1));
    const debut = m.split(/ : |[.!;] /)[0]!;
    for (const partie of new Set([m, debut])) {
      const dit = famille(lire(partie.replaceAll("…", " 12 "))) ?? famille(lire(m.replaceAll("…", " 12 ")));
      const mots = motsDe(lire(partie.replaceAll("…", " ")));
      if (dit && mots.size >= 2) liste.push({ mots, trous: partie.includes("…"), dit });
    }
  }
  // Un mot rare compte plus que « la » ou « est » ; un mot absent de tous les messages compte le plus.
  const poids = (mot: string) => Math.log((MESSAGES.length + 1) / ((vus.get(mot) ?? 0) + 0.5));
  index = { connus: liste, poids };
  return index;
}

/** La famille du message recopié, ou `null` si la phrase ne ressemble à aucun message d'ALTAIR. */
export function redMessage(q: string): RedMessage | null {
  // « donnez-moi la liste des salariés », « qui s'occupe de cet avis » : une demande, pas un message.
  const asked = lire(q);
  if (/^[a-z]+ez moi |^(?:qui|que|quoi|quand|comment|pourquoi|combien|quels?|quelles?|ou est|est ce que) /.test(asked))
    return null;
  const dits = motsDe(asked);
  // Un nom entre guillemets change d'un message à l'autre : il ne compte pas contre la ressemblance.
  const hors = motsDe(lire(q.replace(/«[^»]*»/g, " ")));
  if (dits.size < (/ introuvables?$/.test(asked) ? 2 : 3)) return null;
  const { connus: liste, poids } = connus();
  const somme = (x: Iterable<string>) => [...x].reduce((t, m) => t + poids(m), 0);
  const total = somme(hors);
  let mieux: { note: number; dit: RedMessage } | null = null;
  for (const c of liste) {
    const communs = [...c.mots].filter((m) => dits.has(m));
    if (communs.length < 2) continue;
    const commun = somme(communs);
    const message = commun / somme(c.mots);
    const demande = Math.min(1, commun / total);
    if (message < 0.8 || demande < (c.trous ? 0.6 : 0.8)) continue;
    const note = message + demande;
    if (!mieux || note > mieux.note) mieux = { note, dit: c.dit };
  }
  return mieux?.dit ?? null;
}

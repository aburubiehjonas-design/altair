/** Textes des e-mails envoyés par ALTAIR (texte brut, en français, sans donnée sensible : ni NIR, ni IBAN, ni salaire). */
import { aLieu, deLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { premierDuMois } from "@/lib/format/premier-du-mois";
import { withoutAbsenceReason } from "@/lib/notify/private-push";

/** Retirée quand l'e-mail part de la boîte ALTAIR de secours, qui ne transmet pas les réponses (mail.ts). */
export const REPLY_HINT = " Pour répondre, répondez simplement à cet e-mail.";
const sign = (sender: string) => `\n\n${sender}\n— Envoyé avec ALTAIR.${REPLY_HINT}`;
export const frDate = (iso: string) =>
  premierDuMois(
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }),
  );
const frDateTime = (d: Date) =>
  premierDuMois(
    d.toLocaleString("fr-FR", {
      timeZone: "Europe/Paris",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  );

export function invitationMail(o: {
  firstName: string;
  organization: string;
  link: string;
  expiresAt: Date;
  sender: string;
}) {
  return {
    subject: `${o.organization} : votre accès à l'espace salarié`,
    text: `Bonjour ${o.firstName},\n\nVotre responsable vous a ouvert un accès à l'espace salarié ${deLieu(o.organization)} : planning, documents, bulletins de paie et demandes d'absence.\n\nChoisissez votre mot de passe avec ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}, utilisable une fois) :\n${o.link}\n\nSi vous n'attendiez pas cet e-mail, ignorez-le.${sign(o.sender)}`,
  };
}

/**
 * Un e-mail par accès ajouté (v0.256) : le lien de l'application du module et comment l'installer sur son téléphone.
 * `password` : « invitation » (mot de passe à choisir avec l'autre e-mail), « fixed » (donné par le responsable), « existing ».
 */
export function appInstallMail(o: {
  firstName: string;
  organization: string;
  access: string;
  apps: { name: string; link: string }[];
  password: "invitation" | "fixed" | "existing";
  sender: string;
}) {
  const list = o.apps.map((a) => `• ${a.name} : ${a.link}`).join("\n");
  const login =
    o.password === "invitation"
      ? "Choisissez d'abord votre mot de passe avec le lien de l'e-mail « votre accès à l'espace salarié », puis connectez-vous avec votre adresse e-mail."
      : o.password === "fixed"
        ? "Connectez-vous avec votre adresse e-mail et le mot de passe que votre responsable vous a donné."
        : "Connectez-vous avec votre adresse e-mail et votre mot de passe habituel.";
  return {
    subject: `${o.organization} : installez ${o.apps.length > 1 ? "les applications" : "l'application"} ${o.apps.map((a) => a.name).join(" et ")}`,
    text: `Bonjour ${o.firstName},\n\nVotre responsable vous a ouvert l'accès « ${o.access} » dans ALTAIR (${o.organization}). Installez ${o.apps.length > 1 ? "les applications" : "l'application"} sur votre téléphone :\n\n${list}\n\nSur iPhone : ouvrez le lien dans Safari, touchez le bouton Partager (carré avec une flèche), puis « Sur l'écran d'accueil ».\nSur Android : ouvrez le lien dans Chrome, touchez le menu ⋮, puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».\n\n${login}\n\nSi vous n'attendiez pas cet e-mail, ignorez-le.${sign(o.sender)}`,
  };
}

export function memberInvitationMail(o: {
  name: string;
  organization: string;
  role: string;
  link: string;
  expiresAt: Date;
  sender: string;
}) {
  return {
    subject: `${o.organization} : votre accès à ALTAIR`,
    text: `Bonjour ${o.name},\n\nVous avez reçu une invitation dans ALTAIR, l'outil de gestion ${deLieu(o.organization)}, avec le rôle « ${o.role} ».\n\nChoisissez votre mot de passe avec ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}, utilisable une fois) :\n${o.link}\n\nSi vous n'attendiez pas cet e-mail, ignorez-le.${sign(o.sender)}`,
  };
}

/**
 * Accès donné par un groupe d'établissements (audit admin AA-02, v0.602) : prévient le propriétaire du compte client. Aucun lien
 * à cliquer (un e-mail qui demande de cliquer ressemblerait à un hameçonnage) : il répond à l'e-mail ou écrit à ALTAIR.
 */
export function groupAccessMail(o: {
  name: string;
  organization: string;
  manager: string;
  managerEmail: string;
  establishments: string[];
  demande: string;
  sender: string;
}) {
  return {
    subject: `${o.organization} : nouvel accès Administrateur dans ALTAIR`,
    text: `Bonjour ${o.name},\n\nL'équipe ALTAIR a donné à ${o.manager} (${o.managerEmail}) un accès « Administrateur » à ${o.establishments.length > 1 ? "ces établissements" : "cet établissement"} ${deLieu(o.organization)} :\n${o.establishments.map((e) => `- ${e}`).join("\n")}\n\nDemande enregistrée : ${o.demande}\n\nCet accès est inscrit au journal de votre compte (Réglages › Journal et données). Si vous n'avez rien demandé, répondez à cet e-mail : l'accès sera retiré.${sign(o.sender)}`,
  };
}

/**
 * Suspension du compte par l'équipe ALTAIR (audit admin AA-12, v0.603) : prévient le propriétaire, avec le motif s'il est donné.
 * Aucun lien (ressemblerait à un hameçonnage) : il répond à l'e-mail pour en savoir plus ou demander la réactivation.
 */
export function suspensionMail(o: { name: string; organization: string; reason: string | null; sender: string }) {
  return {
    subject: `${o.organization} : accès à ALTAIR suspendu`,
    text: `Bonjour ${o.name},\n\nL'équipe ALTAIR a suspendu l'accès ${deLieu(o.organization)} à ALTAIR. Plus personne ne peut s'y connecter pour le moment. Vos données sont conservées, rien n'est supprimé.${o.reason ? `\n\nMotif : ${o.reason}` : ""}\n\nPour en savoir plus ou demander la réactivation, répondez à cet e-mail.${sign(o.sender)}`,
  };
}

/** Sans `name` (envoi par la boîte de la plateforme) : « Bonjour, » seulement, aucun texte choisi par un restaurant. */
export function passwordResetMail(o: { name?: string; link: string; expiresAt: Date; sender: string }) {
  return {
    subject: "ALTAIR : choisir un nouveau mot de passe",
    text: `Bonjour${o.name ? ` ${o.name}` : ""},\n\nUne demande de nouveau mot de passe a été faite pour votre compte ALTAIR.\n\nChoisissez-le avec ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}, utilisable une fois) :\n${o.link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe actuel reste valable.${sign(o.sender)}`,
  };
}

/** Aucun texte saisi par le visiteur (nom, société) : le formulaire public ne doit pas permettre d'écrire à un inconnu. */
export function signupVerifyMail(o: { link: string; expiresAt: Date; sender: string }) {
  return {
    subject: "ALTAIR : confirmez votre adresse e-mail",
    text: `Bonjour,\n\nUn compte ALTAIR (logiciel de gestion de restaurant) vient d'être demandé avec cette adresse e-mail.\n\nSi c'est vous, confirmez votre adresse avec ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}, utilisable une fois). Il vous sera demandé le mot de passe choisi à l'inscription :\n${o.link}\n\nSi vous n'avez pas demandé cette inscription, ignorez ce message : le compte ne pourra pas être utilisé et sera effacé sous 7 jours. Ne donnez jamais ce lien à quelqu'un d'autre.${sign(o.sender)}`,
  };
}

export interface PlanningLine {
  date: string;
  text: string;
}
export function planningMail(o: {
  firstName: string;
  monday: string;
  sunday: string;
  changed: boolean;
  lines: PlanningLine[];
  total: string;
  /** Null : salarié sans accès à ALTAIR. « Votre espace » l'envoyait sur une page de connexion qu'il ne peut pas passer. */
  link: string | null;
  sender: string;
  changedDays?: string[];
  /** Ce que le salarié avait lu pour ces jours (tour 243). */
  avant?: Record<string, string>;
  /** Restaurant d'accueil d'un salarié en prêt. */
  place?: string | null;
}) {
  const at = o.place ? ` ${aLieu(o.place)}` : "";
  // v0.395 : les jours changés sont marqués « (modifié) » pour que le salarié les repère d'un coup d'œil.
  const mark = new Set(o.changedDays ?? []);
  const off = [...mark]
    .filter((d) => !o.lines.some((l) => l.date === d))
    .map((date) => ({ date, text: "plus de shift" }));
  const all = [...o.lines, ...off].sort((a, b) => (a.date < b.date ? -1 : 1));
  const days = all.length
    ? all
        .map(
          (l) =>
            `- ${frDate(l.date)} : ${l.text}${mark.has(l.date) ? ` (modifié${o.avant?.[l.date] ? `, avant ${o.avant[l.date]}` : ""})` : ""}`,
        )
        .join("\n")
    : "- Aucun shift cette semaine.";
  return {
    subject: o.changed
      ? `Planning modifié${at} : semaine du ${frDate(o.monday)}`
      : `Votre planning${at} de la semaine du ${frDate(o.monday)}`,
    text: `Bonjour ${o.firstName},\n\n${o.changed ? "Le planning de la semaine a été modifié. Voici vos horaires à jour" : "Le planning de la semaine est publié. Voici vos horaires"}${at} (du ${frDate(o.monday)} au ${frDate(o.sunday)}) :\n\n${days}\n\n${o.lines.some((l) => /\d{2}:\d{2}/.test(l.text)) ? `Total : ${o.total}\n\n` : ""}${o.link ? `Le planning complet est dans votre espace : ${o.link}` : "Pour le voir à tout moment sur votre téléphone, demandez un accès à votre responsable."}${sign(o.sender)}`,
  };
}

export function planningWithdrawnMail(o: {
  firstName: string;
  monday: string;
  sunday: string;
  sender: string;
  place?: string | null;
}) {
  const at = o.place ? ` ${aLieu(o.place)}` : "";
  return {
    subject: `Planning retiré${at} : semaine du ${frDate(o.monday)}`,
    text: `Bonjour ${o.firstName},\n\nLe planning${at} de la semaine du ${frDate(o.monday)} au ${frDate(o.sunday)} a été retiré pour être corrigé. Les horaires reçus précédemment ne sont plus valables : vous recevrez la nouvelle version dès sa publication.${sign(o.sender)}`,
  };
}

/** IBAN de la fiche salarié changé par un responsable : jamais le numéro, même en partie. */
export function ibanChangeMail(o: { firstName: string; what: string; sender: string }) {
  return {
    subject: `${o.what} (ALTAIR)`,
    text: `Bonjour ${o.firstName},\n\n${o.what}. ${/retiré$/.test(o.what) ? "Votre salaire n'a plus de compte où être versé." : "C'est sur ce compte que votre salaire est versé."}\n\nSi vous l'avez demandé, il n'y a rien à faire. Sinon, prévenez tout de suite le responsable de votre restaurant, de vive voix ou par téléphone.\n\nALTAIR ne vous demandera jamais votre IBAN par e-mail.${sign(o.sender)}`,
  };
}

/**
 * E-mails d'absence sans le motif (C16-155) : la demande part vers la boîte du restaurant, souvent partagée, et tout e-mail
 * s'affiche sur l'écran verrouillé. « Arrêt maladie » et le mot du salarié se lisent dans ALTAIR.
 */
const absenceDates = (what: string) => withoutAbsenceReason(what)?.replace(/^Absence /, "") ?? "";

/**
 * E-mail qui dit seulement qu'il y a quelque chose à voir (C16-339, C16-342) : ni montant, ni motif, ni message recopié. Pour
 * l'option `emailSansTelephone` d'une notification.
 */
export const pointerMail =
  (subject: string, sentence: string) =>
  ({ firstName, link, cfg }: { firstName: string; link: string | null; cfg: { senderName: string } }) => ({
    subject,
    text: `Bonjour${firstName ? ` ${firstName}` : ""},\n\n${sentence}\n\n${link ? `${link}\n\n` : ""}${cfg.senderName}`,
  });

export function absenceRequestMail(o: {
  employee: string;
  what: string;
  comment: string | null;
  link: string;
  sender: string;
}) {
  return {
    subject: `Demande d'absence : ${o.employee}`,
    text:
      `Bonjour,\n\n${o.employee} demande une absence ${absenceDates(o.what)}`.trimEnd() +
      `.${o.comment ? "\nUn message accompagne la demande." : ""}\n\nLe motif se lit dans ALTAIR. Acceptez ou refusez la demande : ${o.link}${sign(o.sender)}`,
  };
}

/** Sans dire laquelle : l'alerte se lit sur l'écran verrouillé. */
export const keptDaysText = (days: number) =>
  `${pluriel(days, "jour garde", "jours gardent")} l'absence déjà posée au planning`;

export function absenceDecisionMail(o: {
  firstName: string;
  what: string;
  accepted: boolean;
  note: string | null;
  /** Jours demandés qui gardent une absence déjà posée (arrêt, férié…) : le congé n'y est pas posé. */
  keptDays?: number;
  /** Null : salarié sans accès, il ne passerait pas la page de connexion. */
  link: string | null;
  sender: string;
}) {
  return {
    subject: o.accepted ? "Demande d'absence acceptée" : "Demande d'absence refusée",
    text:
      `Bonjour ${o.firstName},\n\nVotre demande d'absence ${absenceDates(o.what)}`.trimEnd() +
      ` a été ${o.accepted ? "acceptée : l'absence est posée sur le planning" : "refusée"}.${o.keptDays ? `\n${keptDaysText(o.keptDays)}.` : ""}${o.note ? `\nRéponse : « ${o.note} »` : ""}${o.link ? `\n\nVotre espace : ${o.link}` : ""}${sign(o.sender)}`,
  };
}

/** Objet d'un e-mail : « Avertissement » ou « Rupture… » ne s'y écrit pas, il se lit sans ouvrir le téléphone. */
const SENSITIVE_DOC = /avertissement|rupture|licenciement|sanction|mise à pied|acompte|solde de tout compte/i;
const docInSubject = (before: string, title: string, sep = " : ") =>
  SENSITIVE_DOC.test(title) ? before : `${before}${sep}${title}`;

export function signatureRequestMail(o: {
  firstName: string;
  title: string;
  organization: string;
  link: string;
  expiresAt: Date;
  sender: string;
}) {
  return {
    subject: docInSubject("Document à signer", o.title),
    text: `Bonjour ${o.firstName},\n\n${o.organization} vous adresse un document à signer électroniquement : ${o.title}.\n\n1. Ouvrez ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}) :\n${o.link}\n2. Lisez le document.\n3. Demandez votre code de signature : il vous est envoyé par e-mail à cette même adresse.\n\nNe transférez pas cet e-mail : le lien vous est personnel.${sign(o.sender)}`,
  };
}

/**
 * Relance automatique d'un document en attente de signature (v0.101) : nouveau lien, même échéance. `space` : le salarié
 * ouvre Mon espace ; sans accès (contrat signé avant l'embauche), on ne l'y envoie pas (tour 115).
 */
export function signatureReminderMail(o: {
  firstName: string;
  title: string;
  organization: string;
  link: string;
  expiresAt: Date;
  space: boolean;
  sender: string;
}) {
  return {
    subject: docInSubject("Rappel : document à signer", o.title, ", "),
    text: `Bonjour ${o.firstName},\n\n${o.organization} attend toujours votre signature électronique pour : ${o.title}.\n\nVoici votre lien personnel (le lien précédent ne fonctionne plus), valable jusqu'au ${frDateTime(o.expiresAt)} :\n${o.link}\n\n${o.space ? "Vous pouvez aussi signer depuis votre espace salarié ALTAIR, onglet Documents. " : ""}Si vous ne souhaitez pas signer, indiquez-le depuis le lien : votre responsable sera prévenu.\n\nNe transférez pas cet e-mail : le lien vous est personnel.${sign(o.sender)}`,
  };
}

/** Durée d'un code de signature. Passé ce délai, l'e-mail resté en file ne part plus (mail-perimes.ts). */
export const CODE_MINUTES = 15;

export function signatureCodeMail(o: { code: string; title: string; sender: string }) {
  return {
    subject: `Votre code de signature : ${o.code}`,
    text: `Bonjour,\n\nVotre code pour signer « ${o.title} » : ${o.code}\n\nIl est valable ${CODE_MINUTES} minutes. Si vous n'êtes pas à l'origine de cette demande, ne le communiquez à personne.${sign(o.sender)}`,
  };
}

export function signatureDoneMail(o: {
  firstName: string;
  title: string;
  signedAt: Date;
  forEmployer: boolean;
  /** Le salarié ouvre Mon espace : son exemplaire y reste. Sinon, il n'a que cet e-mail. */
  space: boolean;
  employee: string;
  sender: string;
}) {
  return {
    subject: docInSubject(o.forEmployer ? `Document signé par ${o.employee}` : "Document signé", o.title),
    text: o.forEmployer
      ? `Bonjour,\n\n${o.employee} a signé « ${o.title} » le ${frDateTime(o.signedAt)}.\nLe document signé, avec son certificat de signature, est joint et rangé sur la fiche du salarié (onglet Documents).${sign(o.sender)}`
      : `Bonjour ${o.firstName},\n\nVous avez signé « ${o.title} » le ${frDateTime(o.signedAt)}. Votre exemplaire signé est joint à cet e-mail${o.space ? " et reste disponible dans votre espace salarié ALTAIR, onglet Documents." : " : gardez-le."}${sign(o.sender)}`,
  };
}

export function signatureRefusedMail(o: { employee: string; title: string; note: string | null; sender: string }) {
  return {
    subject: docInSubject(`Signature refusée par ${o.employee}`, o.title),
    text: `Bonjour,\n\n${o.employee} a refusé de signer « ${o.title} ».${o.note ? `\nMotif : « ${o.note} »` : ""}${sign(o.sender)}`,
  };
}

/** Réservations (lot 6) : e-mails au client, sans aucune note interne. */
/** Phrase « empêchement » des e-mails de réservation : lien d'annulation en un clic (v0.171) quand il existe. */
const hindrance = (link: string | null | undefined, fallback: string) =>
  link ? `Un empêchement ? Annulez en un clic : ${link}\n(ou répondez simplement à cet e-mail)` : fallback;

export function reservationConfirmedMail(o: {
  name: string;
  restaurant: string;
  address: string | null;
  day: string;
  time: string;
  covers: number;
  request: string | null;
  sender: string;
  manageLink?: string | null;
}) {
  return {
    subject: `Votre réservation ${aLieu(o.restaurant)} : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nNous avons le plaisir de confirmer votre réservation :\n\n- ${frDate(o.day)} à ${o.time.replace(":", " h ")}\n- ${o.covers} personne${o.covers > 1 ? "s" : ""}${o.address ? `\n- ${o.restaurant}, ${o.address}` : ""}${o.request ? `\n\nVotre demande : « ${o.request} »` : ""}\n\n${hindrance(o.manageLink, "Un empêchement ? Répondez simplement à cet e-mail pour modifier ou annuler.")}\n\nÀ très bientôt,${sign(o.sender)}`,
  };
}

export function reservationRequestedMail(o: {
  name: string;
  restaurant: string;
  day: string;
  time: string;
  covers: number;
  sender: string;
  manageLink?: string | null;
}) {
  return {
    subject: `Demande de réservation reçue : ${o.restaurant}, ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nNous avons bien reçu votre demande de réservation :\n\n- ${frDate(o.day)} à ${o.time.replace(":", " h ")}\n- ${o.covers} personne${o.covers > 1 ? "s" : ""}\n\nElle n'est pas encore confirmée : nous revenons vers vous très vite. ${hindrance(o.manageLink, "Un empêchement ? Répondez simplement à cet e-mail.")}${sign(o.sender)}`,
  };
}

export function groupRequestedMail(o: {
  name: string;
  restaurant: string;
  kind: string;
  guests: number;
  day: string | null;
  sender: string;
}) {
  return {
    subject: `Demande reçue : ${o.kind.toLowerCase()} ${aLieu(o.restaurant)}`,
    text: `Bonjour ${o.name},\n\nNous avons bien reçu votre demande :\n\n- ${o.kind}\n- ${o.guests} personne${o.guests > 1 ? "s" : ""}${o.day ? `\n- ${frDate(o.day)}` : ""}\n\nRien n'est encore réservé : nous revenons vers vous très vite avec une proposition. Une précision ? Répondez simplement à cet e-mail.${sign(o.sender)}`,
  };
}

export function reservationChangedMail(o: {
  name: string;
  restaurant: string;
  address?: string | null;
  day: string;
  time: string;
  covers: number;
  sender: string;
  /** Demande encore sans réponse : l'e-mail ne doit pas laisser croire que la table est acquise. */
  pending?: boolean;
  manageLink?: string | null;
}) {
  return {
    subject: `${o.pending ? "Demande de réservation" : "Réservation"} modifiée : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nVotre ${o.pending ? "demande de réservation" : "réservation"} ${aLieu(o.restaurant)} a été modifiée. La voici à jour :\n\n- ${frDate(o.day)} à ${o.time.replace(":", " h ")}\n- ${o.covers} personne${o.covers > 1 ? "s" : ""}${o.address ? `\n- ${o.restaurant}, ${o.address}` : ""}\n\n${o.pending ? "Elle n'est pas encore confirmée : nous revenons vers vous très vite. " : ""}${hindrance(o.manageLink, "Pour toute question, répondez simplement à cet e-mail.")}${sign(o.sender)}`,
  };
}

export function reservationCancelledMail(o: {
  name: string;
  restaurant: string;
  day: string;
  time: string;
  sender: string;
  /** Demande jamais acceptée : le client n'avait pas de réservation, on ne lui en « annule » pas une. */
  refused?: boolean;
  /** Page de réservation ouverte, ou plateforme choisie par le restaurant. */
  bookingLink?: string | null;
}) {
  const again = o.bookingLink
    ? `Pour choisir une autre date : ${o.bookingLink}\n(ou répondez simplement à cet e-mail)`
    : "Pour choisir une autre date, répondez simplement à cet e-mail.";
  if (o.refused)
    return {
      subject: `Demande de réservation non acceptée : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
      text: `Bonjour ${o.name},\n\nNous ne pouvons malheureusement pas vous recevoir ${aLieu(o.restaurant)} le ${frDate(o.day)} à ${o.time.replace(":", " h ")} : votre demande de réservation n'est pas acceptée.\n\n${again}${sign(o.sender)}`,
    };
  return {
    subject: `Réservation annulée : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nVotre réservation ${aLieu(o.restaurant)} du ${frDate(o.day)} à ${o.time.replace(":", " h ")} est annulée.\n\nNous espérons vous accueillir une prochaine fois. ${again}${sign(o.sender)}`,
  };
}

/** Liste d'attente (v0.162) : une place s'est libérée, le client est invité à rappeler ou répondre pour la confirmer. */
export function waitlistOfferMail(o: {
  name: string;
  restaurant: string;
  day: string;
  time: string;
  covers: number;
  phone: string | null;
  sender: string;
}) {
  return {
    subject: `Une table s'est libérée : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nVous étiez sur notre liste d'attente : une table pour ${o.covers} personne${o.covers > 1 ? "s" : ""} vient de se libérer ${aLieu(o.restaurant)} le ${frDate(o.day)} à ${o.time.replace(":", " h ")}.\n\nPour la réserver, répondez à cet e-mail${o.phone ? ` ou appelez-nous au ${o.phone}` : ""} dès que possible : la place est proposée dans l'ordre de la liste d'attente.${sign(o.sender)}`,
  };
}

/** Demande de prix à un fournisseur (v0.165) : lien personnel pour répondre en ligne, ligne par ligne. */
export function priceRequestMail(o: {
  supplier: string;
  number: string;
  lines: number;
  replyBy: string;
  neededBy: string | null;
  organization: string;
  link: string;
  note: string | null;
  sender: string;
}) {
  return {
    subject: `Demande de prix ${o.number} : ${o.organization}`,
    text: `Bonjour ${o.supplier},\n\nNous préparons une commande de ${o.lines} produit${o.lines > 1 ? "s" : ""}${o.neededBy ? ` pour une livraison le ${frDate(o.neededBy)}` : ""}. Pourriez-vous nous indiquer vos meilleurs prix HT avant le ${frDate(o.replyBy)} ?${o.note ? `\n\n${o.note}` : ""}\n\nLa liste et le formulaire de réponse (deux minutes, sans compte à créer) :\n${o.link}\n\nMerci d'avance.${sign(o.sender)}`,
  };
}

/** Réponse de l'équipe ALTAIR à une idée ou une demande, ou nouveau statut. */
export function feedbackAnswerMail(o: {
  firstName: string;
  title: string;
  /** Nouveau statut, ou null si seul un message est envoyé. */
  status: string | null;
  note: string | null;
  link: string;
  /** Lu par le propriétaire à la place d'un auteur parti : ce n'est pas « sa » demande. */
  duRestaurant?: boolean;
}) {
  const la = o.duRestaurant ? "La demande de votre restaurant" : "Votre demande";
  return {
    subject: o.status ? `${la} à ALTAIR : ${o.status}` : "L'équipe ALTAIR vous a répondu",
    text: `Bonjour ${o.firstName},\n\n${o.status ? `${la} « ${o.title} » passe au statut : ${o.status}.` : `L'équipe ALTAIR a répondu à ${o.duRestaurant ? "une demande de votre restaurant" : "votre demande"} « ${o.title} ».`}${o.note ? `\n\n${o.note}` : ""}\n\nVoir la demande et répondre : ${o.link}${sign("L'équipe ALTAIR")}`,
  };
}

/** En-têtes de désabonnement d'une campagne : lien en un clic (POST, RFC 8058) et, à défaut, réponse par e-mail à la boîte d'envoi. */
export const listHeaders = (url: string, address: string) => ({
  "List-Unsubscribe": `<${url}>, <mailto:${address}?subject=${encodeURIComponent("Désabonnement")}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

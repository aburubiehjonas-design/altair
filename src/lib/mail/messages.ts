/** Textes des e-mails envoyés par ALTAIR (texte brut, en français, sans donnée sensible : ni NIR, ni IBAN, ni salaire). */

const sign = (sender: string) => `\n\n${sender}\n— Envoyé avec ALTAIR. Pour répondre, répondez simplement à cet e-mail.`;
const frDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const frDateTime = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function invitationMail(o: { firstName: string; organization: string; link: string; expiresAt: Date; sender: string }) {
  return {
    subject: `${o.organization} : votre accès à l'espace salarié`,
    text: `Bonjour ${o.firstName},\n\nVotre responsable vous a ouvert un accès à l'espace salarié de ${o.organization} : planning, documents, bulletins de paie, demandes d'absence et messages.\n\nChoisissez votre mot de passe avec ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}, utilisable une fois) :\n${o.link}\n\nSi vous n'attendiez pas cet e-mail, ignorez-le.${sign(o.sender)}`,
  };
}

export function memberInvitationMail(o: { name: string; organization: string; role: string; link: string; expiresAt: Date; sender: string }) {
  return {
    subject: `${o.organization} : votre accès à ALTAIR`,
    text: `Bonjour ${o.name},\n\nVous avez été invité(e) dans ALTAIR, l'outil de gestion de ${o.organization}, avec le rôle « ${o.role} ».\n\nChoisissez votre mot de passe avec ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}, utilisable une fois) :\n${o.link}\n\nSi vous n'attendiez pas cet e-mail, ignorez-le.${sign(o.sender)}`,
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

/** Aucun nom : le nom d'un compte peut être choisi par un restaurant (invitation), jamais repris dans un e-mail de la plateforme. */
export function signupExistingMail(o: { loginLink: string; forgotLink: string; sender: string }) {
  return {
    subject: "ALTAIR : tentative d'inscription avec votre adresse",
    text: `Bonjour,\n\nQuelqu'un vient d'essayer de créer un nouveau compte ALTAIR avec votre adresse e-mail. Votre adresse a déjà un compte : aucun nouveau compte n'a été créé et rien n'a changé sur le vôtre.\n\nSi c'était vous, connectez-vous ici :\n${o.loginLink}\n\nMot de passe oublié ? Choisissez-en un nouveau ici :\n${o.forgotLink}\n\nSi ce n'était pas vous, ignorez cet e-mail.${sign(o.sender)}`,
  };
}

export function unreadMessagesMail(o: { firstName: string; count: number; conversations: number; from: string[]; link: string; sender: string }) {
  const who = o.from.length ? ` de ${o.from.length > 1 ? `${o.from.slice(0, -1).join(", ")} et ${o.from.at(-1)}` : o.from[0]}` : "";
  return {
    subject: `${o.count} message${o.count > 1 ? "s" : ""} non lu${o.count > 1 ? "s" : ""} dans ALTAIR`,
    text: `Bonjour ${o.firstName},\n\nVous avez ${o.count} message${o.count > 1 ? "s" : ""} non lu${o.count > 1 ? "s" : ""}${who}${o.conversations > 1 ? ` dans ${o.conversations} conversations` : ""}.\n\nLisez-les et répondez dans ALTAIR : ${o.link}\n\nPour ne plus recevoir ces rappels, décochez « Me prévenir par e-mail » dans Messages.${sign(o.sender)}`,
  };
}

export interface PlanningLine { date: string; text: string }
export function planningMail(o: { firstName: string; monday: string; sunday: string; changed: boolean; lines: PlanningLine[]; total: string; link: string; sender: string }) {
  const days = o.lines.length ? o.lines.map((l) => `- ${frDate(l.date)} : ${l.text}`).join("\n") : "- Aucun shift cette semaine.";
  return {
    subject: o.changed ? `Planning modifié : semaine du ${frDate(o.monday)}` : `Votre planning de la semaine du ${frDate(o.monday)}`,
    text: `Bonjour ${o.firstName},\n\n${o.changed ? "Le planning de la semaine a été modifié. Voici vos horaires à jour" : "Le planning de la semaine est publié. Voici vos horaires"} (du ${frDate(o.monday)} au ${frDate(o.sunday)}) :\n\n${days}\n\nTotal : ${o.total}\n\nLe planning complet est dans votre espace : ${o.link}${sign(o.sender)}`,
  };
}

export function planningWithdrawnMail(o: { firstName: string; monday: string; sunday: string; sender: string }) {
  return {
    subject: `Planning retiré : semaine du ${frDate(o.monday)}`,
    text: `Bonjour ${o.firstName},\n\nLe planning de la semaine du ${frDate(o.monday)} au ${frDate(o.sunday)} a été retiré pour être corrigé. Les horaires reçus précédemment ne sont plus valables : vous recevrez la nouvelle version dès sa publication.${sign(o.sender)}`,
  };
}

export function absenceRequestMail(o: { employee: string; what: string; comment: string | null; link: string; sender: string }) {
  return {
    subject: `Demande d'absence : ${o.employee}`,
    text: `Bonjour,\n\n${o.employee} demande : ${o.what}.${o.comment ? `\nMessage : « ${o.comment} »` : ""}\n\nAcceptez ou refusez la demande dans ALTAIR : ${o.link}${sign(o.sender)}`,
  };
}

export function absenceDecisionMail(o: { firstName: string; what: string; accepted: boolean; note: string | null; link: string; sender: string }) {
  return {
    subject: o.accepted ? "Demande d'absence acceptée" : "Demande d'absence refusée",
    text: `Bonjour ${o.firstName},\n\nVotre demande (${o.what}) a été ${o.accepted ? "acceptée : l'absence est posée sur le planning" : "refusée"}.${o.note ? `\nRéponse : « ${o.note} »` : ""}\n\nVotre espace : ${o.link}${sign(o.sender)}`,
  };
}

export function signatureRequestMail(o: { firstName: string; title: string; organization: string; link: string; expiresAt: Date; sender: string }) {
  return {
    subject: `Document à signer : ${o.title}`,
    text: `Bonjour ${o.firstName},\n\n${o.organization} vous adresse un document à signer électroniquement : ${o.title}.\n\n1. Ouvrez ce lien personnel (valable jusqu'au ${frDateTime(o.expiresAt)}) :\n${o.link}\n2. Lisez le document.\n3. Demandez votre code de signature : il vous est envoyé par e-mail à cette même adresse.\n\nNe transférez pas cet e-mail : le lien vous est personnel.${sign(o.sender)}`,
  };
}

/** Relance automatique d'un document en attente de signature (v0.101) : nouveau lien, même échéance. */
export function signatureReminderMail(o: { firstName: string; title: string; organization: string; link: string; expiresAt: Date; sender: string }) {
  return {
    subject: `Rappel : document à signer, ${o.title}`,
    text: `Bonjour ${o.firstName},\n\n${o.organization} attend toujours votre signature électronique pour : ${o.title}.\n\nVoici votre lien personnel (le lien précédent ne fonctionne plus), valable jusqu'au ${frDateTime(o.expiresAt)} :\n${o.link}\n\nVous pouvez aussi signer depuis votre espace salarié ALTAIR (Mon profil). Si vous ne souhaitez pas signer, indiquez-le depuis le lien : votre responsable sera prévenu.\n\nNe transférez pas cet e-mail : le lien vous est personnel.${sign(o.sender)}`,
  };
}

export function signatureCodeMail(o: { code: string; title: string; sender: string }) {
  return {
    subject: `Votre code de signature : ${o.code}`,
    text: `Bonjour,\n\nVotre code pour signer « ${o.title} » : ${o.code}\n\nIl est valable 15 minutes. Si vous n'êtes pas à l'origine de cette demande, ne le communiquez à personne.${sign(o.sender)}`,
  };
}

export function signatureDoneMail(o: { firstName: string; title: string; signedAt: Date; forEmployer: boolean; employee: string; sender: string }) {
  return {
    subject: o.forEmployer ? `Document signé par ${o.employee} : ${o.title}` : `Document signé : ${o.title}`,
    text: o.forEmployer
      ? `Bonjour,\n\n${o.employee} a signé « ${o.title} » le ${frDateTime(o.signedAt)}.\nLe document signé, avec son certificat de signature, est joint et rangé sur la fiche du salarié (onglet Documents).${sign(o.sender)}`
      : `Bonjour ${o.firstName},\n\nVous avez signé « ${o.title} » le ${frDateTime(o.signedAt)}. Votre exemplaire signé est joint à cet e-mail et reste disponible dans votre espace salarié (Mon profil).${sign(o.sender)}`,
  };
}

export function signatureRefusedMail(o: { employee: string; title: string; note: string | null; sender: string }) {
  return {
    subject: `Signature refusée par ${o.employee} : ${o.title}`,
    text: `Bonjour,\n\n${o.employee} a refusé de signer « ${o.title} ».${o.note ? `\nMotif : « ${o.note} »` : ""}${sign(o.sender)}`,
  };
}

/** Réservations (lot 6) : e-mails au client, sans aucune note interne. */
export function reservationConfirmedMail(o: { name: string; restaurant: string; address: string | null; day: string; time: string; covers: number; request: string | null; sender: string }) {
  return {
    subject: `Votre réservation au ${o.restaurant} : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nNous avons le plaisir de confirmer votre réservation :\n\n- ${frDate(o.day)} à ${o.time.replace(":", " h ")}\n- ${o.covers} personne${o.covers > 1 ? "s" : ""}${o.address ? `\n- ${o.restaurant}, ${o.address}` : ""}${o.request ? `\n\nVotre demande : « ${o.request} »` : ""}\n\nUn empêchement ? Répondez simplement à cet e-mail pour modifier ou annuler.\n\nÀ très bientôt,${sign(o.sender)}`,
  };
}

export function reservationRequestedMail(o: { name: string; restaurant: string; day: string; time: string; covers: number; sender: string }) {
  return {
    subject: `Demande de réservation reçue : ${o.restaurant}, ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nNous avons bien reçu votre demande de réservation :\n\n- ${frDate(o.day)} à ${o.time.replace(":", " h ")}\n- ${o.covers} personne${o.covers > 1 ? "s" : ""}\n\nElle n'est pas encore confirmée : nous revenons vers vous très vite. Un empêchement ? Répondez simplement à cet e-mail.${sign(o.sender)}`,
  };
}

export function groupRequestedMail(o: { name: string; restaurant: string; kind: string; guests: number; day: string | null; sender: string }) {
  return {
    subject: `Demande reçue : ${o.kind.toLowerCase()} au ${o.restaurant}`,
    text: `Bonjour ${o.name},\n\nNous avons bien reçu votre demande :\n\n- ${o.kind}\n- ${o.guests} personne${o.guests > 1 ? "s" : ""}${o.day ? `\n- ${frDate(o.day)}` : ""}\n\nRien n'est encore réservé : nous revenons vers vous très vite avec une proposition. Une précision ? Répondez simplement à cet e-mail.${sign(o.sender)}`,
  };
}

export function reservationReminderMail(o: { name: string; restaurant: string; address: string | null; day: string; time: string; covers: number; sender: string }) {
  return {
    subject: `Rappel : votre table demain à ${o.time.replace(":", " h ")} au ${o.restaurant}`,
    text: `Bonjour ${o.name},\n\nNous vous attendons demain, ${frDate(o.day)}, à ${o.time.replace(":", " h ")} pour ${o.covers} personne${o.covers > 1 ? "s" : ""}${o.address ? `, ${o.address}` : ""}.\n\nUn empêchement ? Répondez simplement à cet e-mail pour modifier ou annuler : la table pourra profiter à d'autres clients.\n\nÀ demain,${sign(o.sender)}`,
  };
}

export function reservationChangedMail(o: { name: string; restaurant: string; day: string; time: string; covers: number; sender: string }) {
  return {
    subject: `Réservation modifiée : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nVotre réservation au ${o.restaurant} a été modifiée. La voici à jour :\n\n- ${frDate(o.day)} à ${o.time.replace(":", " h ")}\n- ${o.covers} personne${o.covers > 1 ? "s" : ""}\n\nPour toute question, répondez simplement à cet e-mail.${sign(o.sender)}`,
  };
}

export function reservationCancelledMail(o: { name: string; restaurant: string; day: string; time: string; sender: string }) {
  return {
    subject: `Réservation annulée : ${frDate(o.day)} à ${o.time.replace(":", " h ")}`,
    text: `Bonjour ${o.name},\n\nVotre réservation au ${o.restaurant} du ${frDate(o.day)} à ${o.time.replace(":", " h ")} est annulée.\n\nNous espérons vous accueillir une prochaine fois : répondez à cet e-mail pour réserver une autre date.${sign(o.sender)}`,
  };
}

export function quoteMail(o: { clientName: string; title: string; number: string; total: string; validUntil: string; organization: string; link: string; sender: string }) {
  return {
    subject: `Votre devis ${o.number} : ${o.title}`,
    text: `Bonjour ${o.clientName},\n\nMerci pour votre demande. Voici notre devis ${o.number} pour « ${o.title} », d'un montant de ${o.total} TTC, valable jusqu'au ${frDate(o.validUntil)}.\n\nConsultez-le, téléchargez-le en PDF et donnez votre accord en ligne avec ce lien :\n${o.link}\n\nNous restons à votre disposition pour l'ajuster.${sign(o.sender)}`,
  };
}

export function quoteAnsweredMail(o: { number: string; title: string; client: string; accepted: boolean; note: string | null; link: string; sender: string }) {
  return {
    subject: o.accepted ? `Devis ${o.number} accepté par ${o.client}` : `Devis ${o.number} refusé par ${o.client}`,
    text: `Bonjour,\n\n${o.client} a ${o.accepted ? "accepté" : "refusé"} en ligne le devis ${o.number} (« ${o.title} »).${o.note ? `\nMessage : « ${o.note} »` : ""}\n\nLe devis dans ALTAIR : ${o.link}${sign(o.sender)}`,
  };
}

/** Boîte à idées : le statut d'une idée suivie (proposée ou votée) a changé. */
export function feedbackStatusMail(o: { firstName: string; number: number; title: string; status: string; note: string | null; delivered: boolean; link: string; sender: string }) {
  return {
    subject: o.delivered ? `C'est livré : ${o.title}` : `Votre idée n°${o.number} : ${o.status}`,
    text: `Bonjour ${o.firstName},\n\n${o.delivered ? `Bonne nouvelle : l'idée « ${o.title} », que vous avez proposée ou soutenue, est disponible dans ALTAIR.` : `L'idée « ${o.title} », que vous avez proposée ou soutenue, passe au statut : ${o.status}.`}${o.note ? `\n\nLe mot de la direction : « ${o.note} »` : ""}\n\nVoir l'idée : ${o.link}\n\nMerci de faire avancer ALTAIR.${sign(o.sender)}`,
  };
}

/** En-têtes de désabonnement d'une campagne : lien en un clic (POST, RFC 8058) et, à défaut, réponse par e-mail à la boîte d'envoi. */
export const listHeaders = (url: string, address: string) => ({
  "List-Unsubscribe": `<${url}>, <mailto:${address}?subject=${encodeURIComponent("Désabonnement")}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

/** Échanges de shift (v0.101) : demande au collègue, transmission au responsable, réponses. */
export function shiftSwapMail(o: { step: "ask" | "manager" | "refused" | "accepted" | "refused_manager"; firstName: string; from: string; to?: string; give: string; take: string | null; message: string | null; link: string; sender: string }) {
  const what = o.take ? `échanger son shift du ${o.give} contre votre shift du ${o.take}` : `vous donner son shift du ${o.give}`;
  const deal = o.take ? `${o.from} ⇄ ${o.to ?? ""} : ${o.give} contre ${o.take}` : `${o.from} → ${o.to ?? ""} : ${o.give}`;
  const note = o.message ? `\nMessage : « ${o.message} »` : "";
  switch (o.step) {
    case "ask": return { subject: `Échange de shift proposé par ${o.from}`, text: `Bonjour ${o.firstName},\n\n${o.from} vous propose d'${what}.${note}\n\nAcceptez ou refusez dans votre espace : ${o.link}\nSi vous acceptez, votre responsable valide ensuite l'échange.${sign(o.sender)}` };
    case "manager": return { subject: "Échange de shift à valider", text: `Bonjour,\n\nDeux salariés se sont mis d'accord sur un échange de shift :\n${deal}.${note}\n\nValidez ou refusez dans ALTAIR : ${o.link}\nLe planning ne change qu'après votre validation.${sign(o.sender)}` };
    case "refused": return { subject: "Échange de shift refusé", text: `Bonjour ${o.firstName},\n\n${o.from} a refusé votre proposition pour le shift du ${o.give}. Votre planning ne change pas.\n\nVotre espace : ${o.link}${sign(o.sender)}` };
    case "accepted": return { subject: "Échange de shift validé", text: `Bonjour ${o.firstName},\n\nVotre responsable a validé l'échange : ${deal}. Le planning est à jour.${note ? `\nRéponse : « ${o.message} »` : ""}\n\nVotre planning : ${o.link}${sign(o.sender)}` };
    case "refused_manager": return { subject: "Échange de shift refusé", text: `Bonjour ${o.firstName},\n\nVotre responsable a refusé l'échange : ${deal}. Le planning ne change pas.${o.message ? `\nRéponse : « ${o.message} »` : ""}\n\nVotre planning : ${o.link}${sign(o.sender)}` };
  }
}

/**
 * Contenu vu à l'écran au moment du geste (audit 360°, chantier 04, tour 10). Un collègue peut réécrire une campagne ou une
 * publication pendant qu'on la relit : l'envoi, la validation ou l'enregistrement joint l'empreinte de ce qui était affiché,
 * et le service refuse si le contenu a changé depuis. Seul le contenu compte : une image dessinée ou un nouvel essai en
 * arrière-plan ne bloque personne. Page ouverte avant ce champ : aucune empreinte, comme avant.
 */
import { createHash } from "node:crypto";

const empreinte = (parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

export const versionCampagne = (c: {
  establishmentId: string;
  title: string;
  segment: string;
  subject: string;
  body: string;
  smsText: string | null;
}) => empreinte([c.establishmentId, c.title, c.segment, c.subject, c.body, c.smsText]);

export const versionPublication = (p: {
  networks: string[];
  caption: string;
  scheduledAt: Date;
  mediaIds: string[] | null;
  videoId: string | null;
}) => empreinte([[...p.networks].sort(), p.caption, p.scheduledAt.toISOString(), p.mediaIds ?? [], p.videoId]);

export const versionXhs = (p: {
  kind: string;
  title: string;
  body: string;
  hashtags: string[];
  mediaIds: string[];
  scheduledAt: Date;
}) => empreinte([p.kind, p.title, p.body, p.hashtags, p.mediaIds, p.scheduledAt.toISOString()]);

export const versionActualite = (p: {
  topicType: string;
  summary: string;
  ctaType: string | null;
  ctaUrl: string | null;
  eventTitle: string | null;
  eventStartDate: string | null;
  eventStartTime: string | null;
  eventEndDate: string | null;
  eventEndTime: string | null;
  offerCoupon: string | null;
  offerUrl: string | null;
  offerTerms: string | null;
  photoMediaId: string | null;
  scheduledFor: Date;
}) =>
  empreinte([
    p.topicType,
    p.summary,
    p.ctaType,
    p.ctaUrl,
    p.eventTitle,
    p.eventStartDate,
    p.eventStartTime,
    p.eventEndDate,
    p.eventEndTime,
    p.offerCoupon,
    p.offerUrl,
    p.offerTerms,
    p.photoMediaId,
    p.scheduledFor.toISOString(),
  ]);

/** Texte seul (réponse prévue, note interne) : les retours à la ligne changés par le navigateur ne comptent pas. */
export const versionTexte = (t: string | null) => empreinte([(t ?? "").replace(/\r\n?/g, "\n").trim()]);

/** Geste sans saisie (envoyer, valider, publier). */
export const CHANGE_AVANT_ENVOI =
  "Le contenu vient d'être modifié par quelqu'un d'autre : rien n'est parti. Rechargez la page et relisez-le.";
/** Validation d'un texte relu. */
export const CHANGE_AVANT_VALIDATION =
  "Le contenu vient d'être modifié par quelqu'un d'autre : rien n'est validé. Rechargez la page et relisez-le.";
/** Enregistrement d'un formulaire : la saisie reste à l'écran. */
export const CHANGE_AVANT_SAISIE =
  "Le contenu vient d'être modifié par quelqu'un d'autre : rien n'est enregistré. Copiez votre texte, rechargez la page, puis reprenez.";

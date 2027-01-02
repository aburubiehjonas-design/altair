import { formatDiffere } from "@/lib/format/format-differe";
import { withoutTime } from "@/lib/notifications/group";
import { pluriel } from "@/lib/format/pluriel";
import type { ABSENCE_KIND_CODES } from "@/lib/db/value-lists";
import { createHash } from "node:crypto";

/**
 * Priorité d'une notification sur le téléphone (audit 360° du 23/12/2026, chantier 16). Module pur.
 *
 * - « urgent » : quelque chose se passe maintenant (chambre froide hors plage, panne, tentative d'accès au compte) : son,
 *   priorité haute, traverse un mode Concentration sur iPhone ;
 * - « normal » : son habituel ;
 * - « discret » : résumés, rapports, avis : ni son ni écran allumé.
 * Avant la v0.901, tout le sujet Hygiène était « urgent », y compris « thermomètre à vérifier » ou une relance d'écart.
 */
export type PushLevel = "urgent" | "normal" | "discret";

const URGENT = new Set(["hygiene", "securite", "maintenance"]);
const DISCRET = new Set([
  "rapports",
  "resume_groupe",
  "resume_achats",
  "resume_haccp",
  "automatisations",
  "avis",
  "idees",
  "entraide",
  "courrier",
  "challenges",
  "systeme",
]);
/** Dans un sujet urgent, ce qui peut attendre quelques heures. */
const NOT_URGENT = new Set([
  "formation_hygiene",
  "thermometre_a_verifier",
  "temperature_revenue",
  "sonde_muette",
  "suivi_a_terminer",
  "import_a_reprendre",
  "releve_saisi_en_retard",
  "ecart_ouvert",
  "ecart_a_valider",
  "ecart_en_retard",
  "nuisibles_activite",
  "devis_a_valider",
  "devis_decide",
  "facture_rattachee",
  "panne_reparee",
  "panne_rouverte",
  "petite_panne",
  "entretien_a_suivre",
  "conservation_preavis",
  "acces_conserve",
  "appareil_arrete",
  "journal_altere",
  "resume_nuit",
  "resume_rappels",
]);

export function pushLevel(category: string | undefined, kind?: string | null): PushLevel {
  // L'essai doit sonner : « discret », il arrivait sans bruit et laissait croire que les notifications ne marchaient pas.
  if (kind === "test") return "normal";
  if (!category) return "normal";
  if (URGENT.has(category)) return kind && NOT_URGENT.has(kind) ? "normal" : "urgent";
  return DISCRET.has(category) ? "discret" : "normal";
}

/** Étiquette « Urgent » dans la liste : une vraie urgence du restaurant, pas chaque connexion depuis un nouvel appareil. */
export const showsUrgent = (category: string, kind: string): boolean =>
  category !== "securite" && pushLevel(category, kind) === "urgent";

/** La nuit (heure de Paris) : le téléphone ne reçoit que ce qui ne peut pas attendre le matin. */
export const NIGHT_FROM = 23;
export const NIGHT_TO = 7;
/** Réglage « La nuit, seulement les urgences » : rangé avec les préférences de la personne (canal push), activé par défaut. */
export const NIGHT_PREF = "nuit";

/** Notifications qui sonnent aussi la nuit : urgence réelle, sécurité du compte, ou heure choisie par la personne. */
export const NIGHT_OK = new Set([
  "temperature_hors_plage",
  // Réveillé par l'alerte, le responsable part au restaurant : il doit savoir que le froid est revenu.
  "temperature_revenue",
  "temperature_produit_non_conforme",
  "refroidissement_non_conforme",
  "rappel_fournisseur",
  "tiac",
  "panne_signalee",
  "essais_mot_de_passe",
  "connexion_nouvel_appareil",
  "appareil_relie",
  "boite_envoi_changee",
  // Compte ou IBAN changé : au matin, il serait trop tard pour réagir.
  "compte_mot_de_passe",
  "compte_identifiant",
  "compte_code_retire",
  "compte_code_active",
  "compte_codes_secours",
  "compte_secours_utilise",
  "compte_email",
  "iban_modifie",
  // Décision grave sur tout le compte (C13-075, C13-076) : même raison.
  "fermeture_demandee",
  "restaurant_supprime",
  "societe_supprimee",
  "direction_transferee",
  "mandat_signe",
  "acces_direction",
  "archive_telechargee",
  "oubli_pointage",
  "retard_annonce",
  "mineur_tard",
  "commande_a_valider",
  "resume_groupe",
  "xiaohongshu_publier",
  "xiaohongshu_commentaires",
  "test",
]);

/** Réglage « Pendant mes congés, seulement les urgences ». */
export const LEAVE_PREF = "conges";
/** Réglage « Me rappeler mes services » (tour 217) : coupé d'origine, la personne le choisit. */
export const SHIFT_PREF = "rappel_service";
/** Sujets du travail de l'équipe, qu'un collègue présent peut traiter. Ce qui concerne la personne elle-même arrive toujours. */
const TEAM_WORK = new Set([
  "hygiene",
  "maintenance",
  "securite_restaurant",
  "commandes",
  "achats",
  "reservations",
  "avis",
  "publications",
  "publicite",
  "presence",
  "papiers",
  "echeances_rh",
  "tresorerie",
  "hausses_prix",
  "courrier",
  "connexions",
  "automatisations",
  "validations",
]);
/** Même règle dans les sujets personnels et pour deux demandes pressées : ce que toute l'équipe de direction reçoit d'un salarié. */
const TEAM_KINDS = new Set([
  "absence_demande",
  "acompte_demande",
  "document_salarie",
  "pret_absent",
  "pret_disponible",
  "document_signe",
  "document_refuse",
  "signature_non_remise",
  "signature_expiree",
  "planning_non_remis",
  "planning_non_prevenu",
  "salarie_mute",
  "fiche_correction",
  "fiche_completee",
  "transport_depose",
  "oubli_pointage",
  "retard_annonce",
  "mineur_tard",
  "report_pointages_arrete",
  "depart_indique",
  "reprise_indiquee",
  "commande_a_valider",
]);
/** Absences où la personne n'est pas joignable pour le travail (ni repos de la semaine, ni formation, ni visite médicale). */
export const ON_LEAVE: readonly (typeof ABSENCE_KIND_CODES)[number][] = [
  "conge_paye",
  "maladie",
  "evenement_familial",
  "sans_solde",
  "recuperation",
  "accident_trajet",
  "accident_travail",
  "conge_parental",
  "conge_maternite",
  "conge_paternite",
  "conge_naissance",
  "conge_naissance_supp",
  "conge_adoption",
  "enfant_malade",
  "presence_parentale",
  "proche_aidant",
  "maladie_pro",
  "recup_ferie",
  "recup_bande",
  "repos_comp_nuit",
];
/** Peut rester dans la cloche d'une personne en congé : travail de l'équipe, et rien d'urgent. */
export const waitsForReturn = (category: string, kind: string) =>
  TEAM_KINDS.has(kind) || (TEAM_WORK.has(category) && !NIGHT_OK.has(kind));

/** Au-delà, les notifications gardées la nuit arrivent en une seule au matin : dix sonneries à 7 h ne sont plus lues. */
export const NIGHT_SUMMARY_OVER = 3;

/** Cloche et e-mail ; le téléphone a sa limite à lui (`TEMPLATE_LIMITS`). */
export const BODY_MAX = 2000;

/**
 * Rappels que le planificateur envoie dans la même passe du matin, jamais pressés à dix minutes près (C16-120) : le téléphone
 * les attend dix minutes pour sonner une fois au lieu d'une fois par sujet et par restaurant. La cloche et l'e-mail n'attendent pas.
 * De même pour ce qu'une passe automatique envoie une fois par commande, par salarié, par compte relié ou par restaurant (C16-300).
 */
export const GROUPED: ReadonlySet<string> = new Set([
  "document_echeance",
  "echeance_rh",
  "tresorerie_alerte",
  "hausse_prix",
  "formation_hygiene",
  "securite_a_jour",
  "entretien_a_suivre",
  "thermometre_a_verifier",
  "publicite_budget",
  "commande_recurrente",
  "livraison_du_jour",
  "signature_expiree",
  "google_post_a_valider",
  "presence_a_corriger",
  "connexion_coupee",
  "lecture_incomplete",
  "cle_a_renouveler",
  "ventes_incompletes",
]);
export const GROUP_WAIT_MS = 10 * 60_000;
export const GROUP_OVER = 2;

/** Texte du matin, et la page à ouvrir : celle des notifications si elles ne parlent pas toutes de la même. */
export function nightSummary(
  list: readonly { title: string; href: string | null }[],
  what = "notifications de la nuit",
) {
  const titles = [...new Set(list.map((x) => x.title))];
  const rest = titles.length - 3;
  const href = list[0]?.href ?? null;
  return {
    title: `${list.length} ${what}`,
    body: `${titles.slice(0, 3).join(" · ")}${rest > 0 ? ` et ${pluriel(rest, "autre")}` : ""}`,
    href: href && list.every((x) => x.href === href) ? href : "/notifications",
  };
}

/** E-mail du matin (tous les sujets de la nuit) ou des rappels du jour de plusieurs restaurants (`day`) : un seul bouton. */
export function nightMail(v: {
  day?: boolean;
  name: string | null;
  organization: string;
  appUrl: string;
  list: readonly { title: string; body: string | null; href: string | null }[];
}) {
  const s = nightSummary(v.list, v.day ? "rappels à voir" : undefined);
  const lines = [...new Set(v.list.map((x) => (x.body ? `${x.title}\n${x.body}` : x.title)))];
  return {
    subject: s.title,
    text: [
      `${`Bonjour ${v.name?.trim().split(/\s+/)[0] ?? ""}`.trim()},`,
      `Voici ce qui vous attend${v.day ? "" : " depuis cette nuit"}, chez ${v.organization} :`,
      ...lines.map((l) => `• ${l}`),
      `${v.appUrl}${s.href}`,
      `—\nChoisir les e-mails que je reçois : ${v.appUrl}/notifications/preferences`,
    ].join("\n\n"),
  };
}

const parisClock = formatDiffere("en-GB", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Jours que concerne une nuit en cours : horaires changés pour l'un d'eux, le salarié doit le savoir avant de dormir. */
export function nightDays(now: Date): string[] {
  const day = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" });
  return [...new Set([day.format(now), day.format(new Date(now.getTime() + NIGHT_TO * 3600_000))])];
}

/** Heure à laquelle envoyer le push s'il tombe la nuit et peut attendre ; null : tout de suite. */
export function nightDeferral(kind: string, now: Date): Date | null {
  if (NIGHT_OK.has(kind)) return null;
  const [h = 0, m = 0] = parisClock.format(now).split(":").map(Number);
  if (h >= NIGHT_TO && h < NIGHT_FROM) return null;
  const minutes = ((NIGHT_TO + 24 - h) % 24) * 60 - m;
  const at = new Date(now.getTime() + minutes * 60_000);
  // Nuit du changement d'heure : une heure de plus ou de moins pour tomber sur 7 h.
  const got = Number(parisClock.format(at).slice(0, 2));
  return new Date(at.getTime() + (NIGHT_TO - got) * 3600_000);
}

/** Envoi automatique décidé à cette heure : 7 h la nuit, ou null pour tout de suite. Coupé pour les tests, lancés à toute heure. */
export const untilMorning = (kind: string, now: Date): Date | null =>
  process.env.ALTAIR_PUSH_NIGHT === "off" ? null : nightDeferral(kind, now);

/** Rappels qui donnent la liste complète de ce qui reste à faire : le nouveau prend la place du précédent (et sonne). */
export const FULL_LIST: ReadonlySet<string> = new Set(["haccp_en_retard", "ecart_en_retard"]);

/** Rappels écrits par restaurant à la même heure : réunis au-delà de deux restaurants, immédiats en dessous (C16-353, C16-354). */
export const PER_PLACE: ReadonlySet<string> = new Set([...FULL_LIST, "livraison_en_retard", "social_a_valider"]);

/**
 * Étiquette de remplacement sur le téléphone : la même alerte envoyée deux fois n'occupe qu'une place, deux alertes
 * différentes restent affichées toutes les deux. Avant la v0.901, l'étiquette était le sujet : sur Android et dans les
 * navigateurs, une deuxième chambre froide hors plage effaçait la première, sans sonner.
 */
export function pushTag(
  category: string,
  title: string,
  href: string | null,
  body?: string | null,
  kind?: string | null,
): string {
  const what = kind && FULL_LIST.has(kind) ? kind : `${title}\u0000${withoutTime(body)}`;
  return `${category}-${createHash("sha256")
    .update(`${href ?? ""}\u0000${what}`)
    .digest("hex")
    .slice(0, 16)}`;
}

/** Exemples de ce qui sonne la nuit, selon les modules affichés (C07-190) : un compte Achats lisait « pointage oublié ». */
export const urgencesDeNuit = (packs: readonly string[]): string[] => [
  ...(packs.includes("haccp") ? ["température hors plage", "suspicion d'intoxication", "rappel d'un fournisseur"] : []),
  "panne",
  "alerte de sécurité",
  ...(packs.includes("rh") ? ["pointage oublié", "horaires changés pour le lendemain"] : []),
];

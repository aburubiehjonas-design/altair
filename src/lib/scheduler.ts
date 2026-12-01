import { runDueSchedules } from "@/lib/services/reports";
import { deliverAllPending } from "@/lib/services/mail";
import { deliverPendingPush, purgeOldDeliveries } from "@/lib/services/notification-center";
import { runAllAutomations } from "@/lib/services/automations";
import { runChallengeClosing } from "@/lib/services/challenges";
import { expireStaleDrafts } from "@/lib/services/automation-drafts";
import { runReservationReminders } from "@/lib/services/reservations";
import { runOrderReminders } from "@/lib/services/order-planning";
import { runPartnerBookingSyncs } from "@/lib/services/partner-bookings";
import { runMessageReminders } from "@/lib/services/messaging";
import { purgeUnverifiedSignups } from "@/lib/services/signup";
import { runEmployeeExits } from "@/lib/services/employee-exit";
import { runHaccpAutomation } from "@/lib/services/haccp-corrective";
import { runClockAutoApply } from "@/lib/services/clock";
import { runAutoSyncs } from "@/lib/services/connect";
import { runContextSync } from "@/lib/services/context-data";
import { runRecallWatch } from "@/lib/services/product-recalls";
import { runPestReminders } from "@/lib/services/pest-control";
import { runSignatureReminders } from "@/lib/services/signatures";
import { runGoogleReviews } from "@/lib/services/google-business";
import { runGooglePosts } from "@/lib/services/google-posts";
import { runMailboxSyncs } from "@/lib/services/mailbox";
import { todayParis } from "@/lib/web/scope";
import { noteSchedulerTick, pingHeartbeat } from "@/lib/services/supervision";
import { generateAutoPosts, refreshSocialStats, renderPendingImages, runSocialPublisher } from "@/lib/services/social";

/** Adresse publique du site pour les liens des e-mails automatiques (aucune requête HTTP à laquelle la demander). */
export function publicAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  if (env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)) return `https://${env.ALTAIR_DOMAIN}`;
  return null;
}
/** Heure à Paris (0-23). */
export const parisHour = (now = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).formatToParts(now).find((p) => p.type === "hour")?.value ?? 0);
/** Heure à Paris « HH:MM » (envoi des rapports programmés à l'heure choisie). */
export const parisHHMM = (now = new Date()) => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("hour")}:${g("minute")}`;
};
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
/** Jour de la semaine à Paris (ISO : 1 = lundi … 7 = dimanche). */
export const parisIsoWeekday = (now = new Date()) => WD[new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short" }).format(now)] ?? 1;

const g = globalThis as { __altairScheduler?: NodeJS.Timeout };
let running = false;

/**
 * Une passe : automatisations (7 h – 22 h : signalements et brouillons à valider), brouillons expirés, rappels de réservation de la veille,
 * e-mails restés en file (campagnes de plus de 50 destinataires, nouvel essai après une erreur), puis rapports programmés dus
 * (à l'heure choisie, heure de Paris, entre 5 h et 22 h 45).
 */
export async function tick(now = new Date()) {
  if (running) return;
  running = true;
  const started = Date.now();
  let failure: unknown = null;
  try {
    // HACCP : écarts détectés (sondes muettes, relevés et nettoyage de la veille, DLC dépassées) ouverts au registre,
    // avant les automatisations pour qu'elles les signalent dans la même passe.
    const h = await runHaccpAutomation(now);
    if (h.opened) console.info(`[planificateur] HACCP : ${h.opened} action(s) corrective(s) ouverte(s)`);
    // Automatisations d'abord : leurs e-mails partent dans la même passe.
    const a = await runAllAutomations(todayParis(now), parisHour(now), undefined, now);
    if (a.notified || a.drafts) console.info(`[planificateur] automatisations : ${a.notified} situation(s) signalée(s), ${a.drafts} brouillon(s) préparé(s), ${a.emailed} e-mail(s)`);
    // Avis Google (v0.132) : synchronisation (25 min au plus) et publication automatique des réponses dues (8 h – 22 h).
    // Rien sans identifiant client Google configuré ; organisations de démonstration exclues ; arrêt d'urgence respecté.
    const gr = await runGoogleReviews(now);
    if (gr.added || gr.published) console.info(`[planificateur] avis Google : ${gr.added} nouvel(s) avis, ${gr.published} réponse(s) publiée(s)`);
    // Actualités Google (v0.136) : brouillons expirés, préparation (IA ou modèle) des créneaux à venir, publication des actualités
    // validées (8 h – 22 h). Sans accès Google : rien n'est envoyé (« en attente d'accès »). Une erreur ici n'arrête pas la passe.
    try {
      const gp = await runGooglePosts(now, publicAppUrl());
      if (gp.generated || gp.published || gp.failed || gp.expired) console.info(`[planificateur] actualités Google : ${gp.generated} préparée(s), ${gp.published} publiée(s), ${gp.failed} en échec, ${gp.expired} expirée(s)`);
    } catch (e) { console.error("[planificateur] actualités Google", e); }
    // Challenges des serveurs terminés (v0.167) : classement figé et résultat notifié, une fois.
    try {
      const ch = await runChallengeClosing(todayParis(now));
      if (ch.closed) console.info(`[planificateur] challenges clôturés : ${ch.closed}`);
    } catch (e) { console.error("[planificateur] challenges", e); }
    // Brouillons en attente depuis plus de 14 jours : « expiré » (rangement, tourne aussi pendant l'arrêt d'urgence).
    const xp = await expireStaleDrafts(now);
    if (xp) console.info(`[planificateur] brouillons expirés : ${xp}`);
    // Réservations des plateformes reliées (TheFork, OpenTable, Google) versées dans l'agenda avant les rappels.
    const pb = await runPartnerBookingSyncs(now);
    if (pb.changed) console.info(`[planificateur] réservations des plateformes : ${pb.changed} création(s), modification(s) ou annulation(s)`);
    // Rappels des réservations du lendemain (établissements qui l'ont activé), avant l'envoi de la file.
    const rr = await runReservationReminders(todayParis(now), parisHour(now));
    if (rr.sent) console.info(`[planificateur] rappels de réservation : ${rr.sent}`);
    // Commandes du jour (v0.171) : à partir de 7 h, fournisseurs à commander aujourd'hui, une fois par jour et par établissement.
    try {
      const orr = await runOrderReminders(now);
      if (orr.sent) console.info(`[planificateur] rappels « commandes du jour » : ${orr.sent}`);
    } catch (e) { console.error("[planificateur] commandes du jour", e); }
    // Messages d'équipe non lus depuis plus de 30 minutes (7 h – 22 h).
    const mr = await runMessageReminders(now, parisHour(now));
    if (mr.sent) console.info(`[planificateur] rappels de messages non lus : ${mr.sent}`);
    // Connecteurs en synchronisation automatique (ALTAIR Connect) : lecture due, reprise progressive après une erreur.
    // Données publiques (v0.143) : météo de Paris (Météo-France) et occupation des hôtels (INSEE), au plus une fois par jour.
    try {
      const cx = await runContextSync(now, { hour: parisHour(now) });
      if (cx.insee !== null || cx.meteo !== null) console.info(`[planificateur] données publiques : INSEE ${cx.insee ?? "—"}, Météo-France ${cx.meteo ?? "—"}`);
    } catch (e) { console.error("[planificateur] données publiques", e); }
    // Veille RappelConso (v0.172) : rappels « alimentation » lus une fois par jour (après 6 h), croisés à chaque passe avec
    // les produits de chaque établissement ; un produit concerné ouvre une action corrective HACCP et prévient les responsables.
    try {
      const rc = await runRecallWatch(now, { hour: parisHour(now) });
      if (rc.fetched !== null || rc.opened) console.info(`[planificateur] RappelConso : ${rc.fetched ?? "—"} fiche(s) lue(s), ${rc.opened} établissement(s) concerné(s)`);
    } catch (e) { console.error("[planificateur] RappelConso", e); }
    // Nuisibles (v0.172) : passage prévu au contrat en retard ou contrat échu → une action corrective par contrat et par mois.
    try {
      const pc = await runPestReminders(now);
      if (pc.opened) console.info(`[planificateur] nuisibles : ${pc.opened} rappel(s) ouvert(s)`);
    } catch (e) { console.error("[planificateur] nuisibles", e); }
    // ALTAIR Mail (v0.160) : boîtes Gmail reliées lues toutes les 30 minutes (factures, devis, attestations repérés).
    try {
      const mb = await runMailboxSyncs(now);
      if (mb.ok || mb.failed) console.info(`[planificateur] boîtes mail : ${mb.ok} lue(s), ${mb.failed} en échec`);
    } catch (e) { console.error("[planificateur] boîtes mail", e); }
    const sy = await runAutoSyncs(now);
    if (sy.ok || sy.failed) console.info(`[planificateur] synchronisations automatiques : ${sy.ok} réussie(s), ${sy.failed} en échec`);
    // Réseaux sociaux : publications automatiques (menu du jour, événements, fermetures, avis), publication des
    // publications dues (seulement avec un accès Meta vérifié), puis statistiques. Une erreur ici n'arrête pas la passe.
    try {
      const sg = await generateAutoPosts(now);
      const si = await renderPendingImages();
      if (si) console.info(`[planificateur] réseaux sociaux : ${si} image(s) dessinée(s)`);
      const sp = await runSocialPublisher(now, publicAppUrl());
      const ss = await refreshSocialStats(now);
      if (sg || sp.published || sp.failed || ss) console.info(`[planificateur] réseaux sociaux : ${sg} préparée(s), ${sp.published} publiée(s), ${sp.failed} en échec, ${ss} statistique(s) relue(s)`);
    } catch (e) { console.error("[planificateur] réseaux sociaux", e); }
    // Documents RH pas encore signés : relance 3 puis 7 jours après l'envoi (9 h – 20 h).
    const sig = await runSignatureReminders(now, parisHour(now));
    if (sig.sent) console.info(`[planificateur] relances de signature : ${sig.sent}`);
    const m = await deliverAllPending();
    if (m.sent || m.failed) console.info(`[planificateur] e-mails envoyés : ${m.sent}, en échec : ${m.failed}`);
    // Notifications push restées en file (nouvel essai après une erreur du service de notification).
    const pp = await deliverPendingPush(undefined, now);
    if (pp.sent || pp.failed) console.info(`[planificateur] notifications push envoyées : ${pp.sent}, en échec : ${pp.failed}`);
    const pd = await purgeOldDeliveries(now);
    if (pd) console.info(`[planificateur] historique des notifications de plus de 180 jours effacé : ${pd}`);
    // Inscriptions publiques jamais confirmées depuis 7 jours : compte et organisation vide supprimés.
    const pu = await purgeUnverifiedSignups(now);
    if (pu) console.info(`[planificateur] inscriptions non confirmées supprimées : ${pu}`);
    // Salariés dont le dernier contrat est terminé : sortis des effectifs, accès ALTAIR et code PIN retirés.
    const ex = await runEmployeeExits(todayParis(now));
    if (ex) console.info(`[planificateur] salariés sortis des effectifs (accès et code PIN retirés) : ${ex}`);
    // Pointeuse : heures pointées de la veille reportées dans le planning (à partir de 6 h, établissements qui l'ont activé).
    const ca = await runClockAutoApply(now);
    if (ca.applied) console.info(`[planificateur] heures pointées reportées dans le planning : ${ca.applied} shift(s), ${ca.establishments} établissement(s)`);
    // Heure minimale 05:00 imposée par la contrainte report_schedules_time_ck ; les envois existants partent à 07:00 (défaut).
    const r = await runDueSchedules(todayParis(now), publicAppUrl(), undefined, { hhmm: parisHHMM(now), isoWeekday: parisIsoWeekday(now) });
    if (r.sent || r.skipped) console.info(`[planificateur] rapports envoyés : ${r.sent}, ignorés : ${r.skipped}`);
  } catch (e) {
    failure = e;
    console.error("[planificateur]", e);
  } finally {
    running = false;
    // Supervision (ADR-185) : état de la passe pour la console, et signal de vie extérieur s'il est configuré.
    noteSchedulerTick(now, Date.now() - started, failure);
    void pingHeartbeat(!!failure);
  }
}

/** Démarre le planificateur interne (toutes les 15 minutes, première passe 1 minute après le démarrage). Un seul par processus. */
export function startScheduler() {
  if (g.__altairScheduler) return;
  setTimeout(() => void tick(), 60_000).unref();
  g.__altairScheduler = setInterval(() => void tick(), 15 * 60_000);
  g.__altairScheduler.unref();
  console.info("[planificateur] démarré");
}

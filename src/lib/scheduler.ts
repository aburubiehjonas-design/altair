import { purgeOldMarks } from "@/lib/cache/empreinte";
import { pluriel } from "@/lib/format/pluriel";
import { purgeOldTracePhotos } from "@/lib/services/haccp/haccp-trace";
import { purgeOldClientMeasures } from "@/lib/services/platform/client-measures";
import { deliverAllPending } from "@/lib/services/core/mail";
import { runBounces } from "@/lib/services/core/mail-retours";
import { runPriceRiseNotices } from "@/lib/services/purchasing/price-rise-notices";
import { runHygieneTrainingReminders } from "@/lib/services/haccp/hygiene-training-reminders";
import { runTreasuryReminders } from "@/lib/services/finance/treasury-reminders";
import { runSupplierPaymentNotices } from "@/lib/services/purchasing/supplier-payment-notices";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { signalerConnexionsCoupees } from "@/lib/services/core/connexions-coupees";
import { signalerPagesCoupees } from "@/lib/services/reservations/online-booking";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { deliverPendingPush, schedulePushFlush } from "@/lib/services/core/notification-envois";
import { purgeOldDeliveries, purgeOldNotifications } from "@/lib/services/core/notification-center";
import { runPlanningSignatureAuto } from "@/lib/services/team/planning-signatures";
import { runOrderTemplates } from "@/lib/services/purchasing/order-templates";
import { runDeliveryAlerts } from "@/lib/services/purchasing/delivery-alerts";
import { runWeeklyPurchasingDigest } from "@/lib/services/account/establishment-comparison";
import { runWeeklyHaccpDigest } from "@/lib/services/haccp/haccp-weekly";
import { runClubSyncs } from "@/lib/services/marketing/group-bookings";
import { purgeUnverifiedSignups } from "@/lib/services/account/signup";
import { runBilling } from "@/lib/services/billing/billing-run";
import { runEinvoices } from "@/lib/services/billing/einvoices";
import { closeDueAccounts } from "@/lib/services/account/account-closure";
import { runEmployeeExits } from "@/lib/services/team/employee-exit";
import { runDpaeReceipts } from "@/lib/services/team/dpae";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective";
import { runThermometerReminders } from "@/lib/services/haccp/haccp-thermometers";
import { runHaccpLateAlerts } from "@/lib/services/haccp/haccp-now";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective";
import { runClockAutoApply } from "@/lib/services/team/clock-validation";
import { runApeRefresh } from "@/lib/services/account/ape-refresh";
import { runAutoSyncs } from "@/lib/services/account/connect";
import { CHANGES_EVERY_MS, runPennylaneChanges } from "@/lib/services/finance/pennylane-changes";
import { runContextSync } from "@/lib/services/steering/context-data";
import { legalRatesCheck, runPublicDataSync } from "@/lib/services/steering/public-data";
import { runWeatherSync } from "@/lib/services/steering/weather";
import { runRecallWatch } from "@/lib/services/haccp/product-recalls";
import { runAuditChainChecks } from "@/lib/services/core/audit-chain";
import { runRetention } from "@/lib/services/compliance/retention";
import { sealLegacyEmployeeFiles, sealLegacySignaturePdfs } from "@/lib/services/team/file-encryption";
import { entretenirDossierPreuves } from "@/lib/services/team/preuves-pointage";
import { purgeExpiredPunchProofs } from "@/lib/services/team/clock-preuves";
import { runObjectiveSendings } from "@/lib/services/administratif/administratif-objectifs-envois";
import { indexDocumentContents } from "@/lib/services/administratif/administratif-contenu";
import { runDocumentReminders } from "@/lib/services/administratif/administratif-rappels";
import { purgeOldQuizzes } from "@/lib/services/administratif/administratif-qcm";
import { runPestReminders } from "@/lib/services/haccp/pest-control";
import { runRhDeadlineReminders } from "@/lib/services/team/rh-deadlines";
import { runRequestReminders } from "@/lib/services/team/request-reminders";
import { runSignatureReminders } from "@/lib/services/team/signatures";
import { runTransportReminders } from "@/lib/services/team/transport";
import { syncTeamsFromContracts } from "@/lib/services/team/team-contrats";
import { runGoogleReviews } from "@/lib/services/marketing/google-business";
import { runGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { syncAdSpend } from "@/lib/services/marketing/ads";
import { runMonthlyMarketingReports } from "@/lib/services/marketing/monthly-report";
import { runPresenceAlerts } from "@/lib/services/marketing/presence";
import { purgeSocialVideos } from "@/lib/services/marketing/social-video";
import { runPriceListInbox } from "@/lib/services/purchasing/price-list-inbox";
import { todayParis } from "@/lib/web/scope";
import { noteSchedulerTick, pingHeartbeat } from "@/lib/services/platform/supervision";
import { recordIncidents } from "@/lib/services/platform/platform-incidents";
import { passFailure, safeTaskError } from "@/lib/platform/incidents";
import { runDbGuard, runRegistryGuardCheck } from "@/lib/services/platform/db-guard";
import { pool } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";
import { prepareXhsPosts, runXhsReminders } from "@/lib/services/marketing/xiaohongshu";
import { moduleOfferedAnywhere } from "@/lib/modules/packs";
import { runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { generateAutoPosts } from "@/lib/services/marketing/social-auto";
import { refreshSocialStats, runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { renderPendingImages } from "@/lib/services/marketing/social-images";

/** Adresse publique du site pour les liens des e-mails automatiques (aucune requête HTTP à laquelle la demander). */
export function publicAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  if (env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)) return `https://${env.ALTAIR_DOMAIN}`;
  return null;
}
/** Heure à Paris (0-23). */
export const parisHour = (now = new Date()) =>
  Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" })
      .formatToParts(now)
      .find((p) => p.type === "hour")?.value ?? 0,
  );
/** Heure à Paris « HH:MM » (envoi des rapports programmés à l'heure choisie). */
export const parisHHMM = (now = new Date()) => {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("hour")}:${g("minute")}`;
};
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
/** Jour de la semaine à Paris (ISO : 1 = lundi … 7 = dimanche). */
export const parisIsoWeekday = (now = new Date()) =>
  WD[new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short" }).format(now)] ?? 1;

const g = globalThis as { __altairScheduler?: NodeJS.Timeout };
let running = false;
let pausedLogged = false;

/**
 * Une étape de la passe : un nom (journal, supervision) et le traitement. `module` : slug du registre dont l'étape dépend ;
 * l'étape est suspendue tant que ce module est masqué pour tout le monde (TECH-006), et reprend seule à sa réactivation.
 */
export interface SchedulerStep {
  name: string;
  run: () => Promise<unknown>;
  module?: string;
  /**
   * Tâche faite une seule fois par jour : son échec sonne tout de suite (C12-028). `run` rend `true` quand elle a vraiment
   * tourné pendant cette passe, ce qui ferme l'incident de la veille.
   */
  quotidienne?: boolean;
}

/**
 * Étapes à exécuter : celles des modules masqués pour tout le monde (réservations, challenges, boîtes mail, réseaux sociaux,
 * rapports, données publiques de Finance) sont retirées. Rien n'est supprimé : réactiver le côté (`SIDES` dans
 * `src/lib/modules/packs.ts`) les relance à la passe suivante.
 */
export function activeSchedulerSteps(
  steps: SchedulerStep[],
  offered: (slug: string) => boolean = moduleOfferedAnywhere,
): { run: SchedulerStep[]; paused: string[] } {
  const run: SchedulerStep[] = [],
    paused: string[] = [];
  for (const s of steps) {
    if (s.module && !offered(s.module)) paused.push(s.name);
    else run.push(s);
  }
  return { run, paused };
}

/** Au-delà, la passe n'attend plus l'étape et fait les suivantes (C12-080). */
export const STEP_LIMIT_MS = 10 * 60_000;
type Fin = { error?: string; done?: boolean };
/** Étapes que la passe a cessé d'attendre : `fin` est posé quand elles se terminent, et lu à la passe suivante. */
const detachees = new Map<string, { depuis: number; fin?: Fin & { le: number } }>();
/** L'autre copie du serveur a pu faire les passes d'après : plus vieille, l'erreur parlerait d'un incident réglé (C12-103). */
const FIN_VALABLE_MS = 60 * 60_000;

type Exclusif = (
  name: string,
  run: () => Promise<unknown>,
) => Promise<{ pris: true; valeur: unknown } | { pris: false }>;
type StepFailure = { name: string; error: string; quotidienne?: boolean };

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * Exécute les étapes dans l'ordre, chacune isolée (TEC-002) : une étape qui lève est journalisée avec son nom et sa durée,
 * les suivantes s'exécutent quand même (la file d'e-mails, les rapports et les sorties de salariés ne dépendent plus de l'HACCP).
 *
 * C12-080 : une étape qui ne finit pas (service extérieur en panne, relu restaurant par restaurant) retenait toutes les
 * suivantes, e-mails et alertes compris, pour tout le monde. Au bout de `limiteMs`, elle continue seule et la passe avance.
 * Elle n'est jamais lancée en double : tant qu'elle tourne, les passes suivantes la sautent et la comptent en échec, ici comme
 * dans l'autre copie du serveur (`exclusif`). Son résultat est repris à la passe qui suit sa fin.
 */
export async function runSchedulerSteps(
  steps: SchedulerStep[],
  log: Pick<Console, "error" | "warn"> = console,
  {
    limiteMs = STEP_LIMIT_MS,
    exclusif = async (_name, run) => ({ pris: true, valeur: await run() }),
  }: { limiteMs?: number; exclusif?: Exclusif } = {},
): Promise<{ failed: StepFailure[]; slow: string[]; dailyDone: string[] }> {
  const failed: StepFailure[] = [];
  const dailyDone: string[] = [];
  const slow: string[] = [];
  for (const step of steps) {
    // Un seul échec par étape : celui d'une étape détachée et celui de sa reprise ouvriraient deux fois le même incident.
    const echec = (error: string) => {
      if (!failed.some((f) => f.name === step.name))
        failed.push({ name: step.name, error, ...(step.quotidienne ? { quotidienne: true } : {}) });
    };
    const faite = () => {
      if (step.quotidienne && !failed.some((f) => f.name === step.name)) dailyDone.push(step.name);
    };
    const avant = detachees.get(step.name);
    if (avant && !avant.fin) {
      echec(`toujours en cours depuis ${Math.round((Date.now() - avant.depuis) / 60_000)} min`);
      continue;
    }
    if (avant?.fin) {
      detachees.delete(step.name);
      const { error, done, le } = avant.fin;
      if (error && Date.now() - le <= FIN_VALABLE_MS) echec(error);
      else if (done) faite();
    }

    const t0 = Date.now();
    const travail = exclusif(step.name, step.run).then(
      (r) => (r.pris ? { done: r.valeur === true } : { error: "toujours en cours dans l'autre copie du serveur" }),
      (e: unknown) => {
        log.error(`[planificateur] étape « ${step.name} » en échec (${Date.now() - t0} ms)`, e);
        return { error: messageErreur(e) };
      },
    );
    let minuteur: NodeJS.Timeout | undefined;
    const fin: Fin | null = await Promise.race([
      travail,
      new Promise<null>((ok) => (minuteur = setTimeout(() => ok(null), limiteMs))),
    ]);
    clearTimeout(minuteur);
    if (!fin) {
      const suivi: { depuis: number; fin?: Fin & { le: number } } = { depuis: t0 };
      detachees.set(step.name, suivi);
      void travail.then((f) => (suivi.fin = { ...f, le: Date.now() }));
      slow.push(step.name);
      log.warn(`[planificateur] étape « ${step.name} » trop longue : la passe continue sans l'attendre`);
      continue;
    }
    if (fin.error !== undefined) echec(fin.error);
    else if (fin.done) faite();
    const ms = Date.now() - t0;
    if (ms > 60_000) {
      slow.push(step.name);
      log.warn(`[planificateur] étape « ${step.name} » lente : ${Math.round(ms / 1000)} s`);
    }
  }
  return { failed, slow, dailyDone };
}

/** Clé du verrou PostgreSQL du planificateur (TEC-010) : une seule passe à la fois, même avec plusieurs processus. */
export const SCHEDULER_LOCK_KEY = 74_102_026;

/**
 * Verrou de session sur une connexion dédiée : null si un autre processus tient déjà la passe.
 * La connexion est gardée pendant la passe (le verrou vit avec elle) puis rendue par `release`.
 */
export async function acquireSchedulerLock(
  p: Pick<typeof pool, "connect"> = pool,
  key: number = SCHEDULER_LOCK_KEY,
): Promise<{ release: () => Promise<void> } | null> {
  const client = await p.connect();
  try {
    const r = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [key]);
    if (!r.rows[0]?.ok) {
      client.release();
      return null;
    }
  } catch (e) {
    client.release(e as Error);
    throw e;
  }
  return {
    release: async () => {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [key]);
        client.release();
      } catch (e) {
        client.release(e as Error);
      }
    },
  };
}

const info = (msg: string) => console.info(`[planificateur] ${msg}`);

/** Les étapes d'une passe, dans l'ordre (les automatisations avant l'envoi de la file pour que leurs e-mails partent dans la même passe). */
export function schedulerSteps(now: Date): SchedulerStep[] {
  return [
    // HACCP : écarts détectés (sondes muettes, relevés et nettoyage de la veille, DLC dépassées) ouverts au registre,
    // avant les automatisations pour qu'elles les signalent dans la même passe.
    {
      name: "HACCP",
      run: async () => {
        const h = await runHaccpAutomation(now);
        if (h.opened) info(`HACCP : ${h.opened} action(s) corrective(s) ouverte(s)`);
      },
    },
    // Thermomètres (v0.399) : vérification dans l'eau glacée attendue chaque mois ; rappel hebdomadaire tant qu'elle manque.
    {
      name: "thermomètres",
      run: async () => {
        const n = await runThermometerReminders(now);
        if (n) info(`thermomètres : ${n} rappel(s) envoyé(s)`);
      },
    },
    {
      name: "HACCP en retard",
      run: async () => {
        const h = await runHaccpLateAlerts(now);
        if (h.sent) info(`HACCP en retard : ${h.sent} rappel(s) envoyé(s), ${h.establishments} établissement(s)`);
      },
    },
    // Écarts HACCP encore ouverts (HX-11, v0.611) : relance à 2 h, puis direction à 24 h et 72 h.
    {
      name: "écarts HACCP ouverts",
      run: async () => {
        const r = await runCorrectiveReminders(now);
        if (r.sent) info(`écarts HACCP : ${r.sent} relance(s), ${r.establishments} établissement(s)`);
      },
    },
    // Avis Google : boucle à part, toutes les minutes (googleReviewsTick, v0.303).
    {
      name: "actualités Google",
      run: async () => {
        const gp = await runGooglePosts(now, publicAppUrl());
        if (gp.generated || gp.published || gp.failed || gp.expired)
          info(
            `actualités Google : ${gp.generated} préparée(s), ${gp.published} publiée(s), ${gp.failed} en échec, ${gp.expired} expirée(s)`,
          );
      },
    },
    // Groupes du Club des restaurants : compte du restaurant relu toutes les 15 minutes (nouveaux, modifiés, annulés).
    {
      name: "groupes du Club",
      module: "groupes",
      run: async () => {
        const gc = await runClubSyncs(now);
        if (gc.changed)
          info(
            `groupes du Club : ${gc.changed} création(s), modification(s) ou annulation(s), ${gc.accounts} compte(s)`,
          );
      },
    },
    // Commandes du jour (v0.171) : à partir de 7 h, une fois par jour et par établissement.
    // Planning à signer (v0.322) : envoi automatique chaque lundi (semaine passée) ou le 1er (mois passé), à partir de 9 h.
    {
      name: "planning à signer",
      run: async () => {
        const ps = await runPlanningSignatureAuto(now);
        if (ps.establishments) info(`planning à signer : ${ps.sent} envoi(s), ${ps.establishments} établissement(s)`);
      },
    },
    // Planning modifié après publication (v0.395) : chaque salarié dont les horaires ont changé est prévenu une fois, 10 min après la dernière modification.
    {
      name: "alertes de planning modifié",
      run: async () => {
        const pn = await runPlanningNotices(now);
        if (pn.notified) info(`planning modifié : ${pn.notified} salarié(s) prévenu(s)`);
      },
    },
    // Audit RH R-18 : un quart d'heure après le début d'un shift publié sans pointage, rappel au salarié et aux responsables.
    {
      name: "oublis de pointage",
      run: async () => {
        const mc = await runMissedClockAlerts(now);
        if (mc.sent) info(`oublis de pointage : ${mc.sent} rappel(s), ${mc.establishments} établissement(s)`);
      },
    },
    // Rappel du matin « fournisseurs à commander » retiré (Jonas 15/12/2026) : le restaurant sait quoi commander et quand.
    // Lot 3 de l'audit Achats (A-19) : à partir de 7 h, livraisons attendues aujourd'hui puis en retard (une fois par commande).
    {
      name: "livraisons achats",
      module: "achats",
      run: async () => {
        const d = await runDeliveryAlerts(now);
        if (d.due || d.late) info(`livraisons achats : ${d.due} attendue(s), ${d.late} en retard`);
      },
    },
    // Commandes récurrentes (V2 §6) : brouillons préparés les jours choisis, jamais envoyés sans relecture.
    {
      name: "commandes récurrentes",
      run: async () => {
        const ot = await runOrderTemplates(now);
        if (ot.prepared) info(`commandes récurrentes préparées : ${ot.prepared}`);
      },
    },
    // Données publiques (v0.143) : météo de Paris et occupation des hôtels (INSEE), au plus une fois par jour.
    // v0.764 : plus suspendue avec le module Bénéfice (SMIC, minimum garanti et hôtels servent au planning et aux contrats).
    {
      name: "données publiques",
      quotidienne: true,
      run: async () => {
        const cx = await runContextSync(now, { hour: parisHour(now) });
        if (cx.insee !== null || cx.meteo !== null)
          info(`données publiques : INSEE ${cx.insee ?? "—"}, Météo-France ${cx.meteo ?? "—"}`);
        // v0.764 : une revalorisation du SMIC ou du MG publiée par l'INSEE et absente d'ALTAIR fait échouer l'étape,
        // donc la supervision prévient le porteur (les grilles datées sont dans src/lib/team/minimum-wage.ts et meal-value.ts).
        if (typeof cx.insee === "number") {
          const rc = await legalRatesCheck();
          const bad = [
            ...rc.smic.mismatches.map(
              (m) => `SMIC ${m.period.slice(0, 7)} : INSEE ${m.insee} €, ALTAIR ${m.altair ?? "—"} €`,
            ),
            ...rc.mg.mismatches.map(
              (m) => `MG ${m.period.slice(0, 7)} : INSEE ${m.insee} €, ALTAIR ${m.altair ?? "—"} €`,
            ),
          ];
          if (bad.length) throw new Error(`taux légaux à mettre à jour : ${bad.slice(0, 4).join(" ; ")}`);
          return true;
        }
      },
    },
    // Météo du planning (v0.446) : position des établissements, prévisions MET Norway, observations Météo-France.
    {
      name: "météo du planning",
      run: async () => {
        const w = await runWeatherSync(now, { hour: parisHour(now) });
        if (w.located || w.forecasts || w.observed || w.errors.length)
          info(
            `météo du planning : ${w.located} adresse(s), ${w.forecasts} jour(s) prévus, ${w.observed} jour(s) observés${w.errors.length ? `, erreurs : ${w.errors.join(" ; ")}` : ""}`,
          );
      },
    },
    // API publiques gratuites (v0.764) : calendrier scolaire, Ciqual, Alim'confiance, événements à proximité (Paris).
    {
      name: "API publiques",
      run: async () => {
        const p = await runPublicDataSync(now, { hour: parisHour(now) });
        if (p.school !== null || p.ciqual !== null || p.matched || p.sirets || p.events || p.errors.length)
          info(
            `API publiques : vacances ${p.school ?? "—"}, Ciqual ${p.ciqual ?? "—"}, ${p.matched} produit(s) rapproché(s), ${p.sirets} SIRET relu(s) (${p.inspections} contrôle(s)), ${p.events} événement(s)${p.errors.length ? `, erreurs : ${p.errors.join(" ; ")}` : ""}`,
          );
      },
    },
    // Veille RappelConso (v0.172) : un produit concerné ouvre une action corrective HACCP et prévient les responsables.
    {
      name: "RappelConso",
      run: async () => {
        const rc = await runRecallWatch(now, { hour: parisHour(now) });
        if (rc.fetched !== null || rc.opened)
          info(`RappelConso : ${rc.fetched ?? "—"} fiche(s) lue(s), ${rc.opened} établissement(s) concerné(s)`);
      },
    },
    // Journal d'audit (v0.462) : chaîne de chaque organisation recalculée une fois par nuit (à partir de 3 h), alerte si abîmée.
    {
      name: "contrôle du journal",
      quotidienne: true,
      run: async () => {
        const ac = await runAuditChainChecks(now, { hour: parisHour(now) });
        if (ac.checked)
          info(
            `contrôle du journal : ${ac.checked} organisation(s), ${ac.broken} en échec${ac.left ? `, ${ac.left} au prochain passage` : ""}`,
          );
        // Journal altéré ou impossible à vérifier : le restaurant est prévenu par le contrôle, l'exploitant ici (C12-028).
        const bad = [
          ...(ac.broken ? [pluriel(ac.broken, "journal altéré", "journaux altérés")] : []),
          ...(ac.failed ? [pluriel(ac.failed, "contrôle impossible", "contrôles impossibles")] : []),
          ...(ac.platform === "altere" ? ["journal de la plateforme altéré"] : []),
          ...(ac.platform === "impossible" ? ["journal de la plateforme impossible à vérifier"] : []),
        ];
        if (bad.length) throw new Error(bad.join(", "));
        return ac.checked > 0;
      },
    },
    // Garde de la base (v0.497) : cloisonnement des restaurants et croissance des tables, une fois par nuit (à partir de 4 h).
    // Un cloisonnement abîmé fait échouer l'étape : le signal de vie extérieur passe en échec et prévient le porteur.
    // HX-23 (v0.612) : une garde « ajout seul » désactivée fait échouer la passe (signal de vie en échec, porteur prévenu).
    {
      name: "gardes des registres",
      run: async () => {
        await runRegistryGuardCheck();
      },
    },
    {
      name: "garde de la base",
      run: async () => {
        const gd = await runDbGuard(now, { hour: parisHour(now) });
        if (gd) info(`garde de la base : ${gd.tables} table(s), ${gd.warnings.length} avertissement(s)`);
      },
    },
    // Pièces d'identité et de santé d'avant le chiffrement (audit 60 métiers A-06, v0.558) : rechiffrées par paquets de 50.
    {
      name: "chiffrement des pièces",
      run: async () => {
        const n = await sealLegacyEmployeeFiles();
        if (n) info(`chiffrement des pièces : ${n} pièce(s) du dossier salarié chiffrée(s)`);
        const g = await sealLegacySignaturePdfs();
        if (g) info(`chiffrement des pièces : ${g} contrat(s) envoyé(s) en signature chiffré(s)`);
      },
    },
    // Photos et signatures de pointage : 31 jours, quelle que soit la voie du pointage (audit ChatGPT PEO-04, v0.563).
    {
      name: "preuves de pointage",
      run: async () => {
        const n = await purgeExpiredPunchProofs();
        if (n) info(`preuves de pointage : ${n} photo(s) ou signature(s) de plus de 31 jours effacée(s)`);
      },
    },
    // Dossier des preuves (C12-010) : déplacement et ménage, une fois par nuit, après la sauvegarde de 3 h.
    {
      name: "dossier des preuves de pointage",
      quotidienne: true,
      run: async () => {
        const r = await entretenirDossierPreuves(now, { hour: parisHour(now) });
        if (r?.deplaces) info(`preuves de pointage : ${r.deplaces} fichier(s) déplacé(s) entre la base et le dossier`);
        if (r?.effaces) info(`preuves de pointage : ${r.effaces} fichier(s) sans pointage effacé(s) du dossier`);
        return r !== null;
      },
    },
    // QCM des étapes de vente : notes effacées après 12 mois, comme l'annonce la note d'information (v0.804).
    {
      name: "notes de QCM",
      run: async () => {
        const n = await purgeOldQuizzes();
        if (n) info(`QCM : ${n} questionnaire(s) de plus de 12 mois effacé(s)`);
      },
    },
    // Objectif et analyses (v0.805) : point de la semaine le lundi, bilan et plan le 1er du mois, si la direction les a activés.
    {
      name: "objectif et analyses",
      run: async () => {
        const r = await runObjectiveSendings(todayParis(now), parisHHMM(now));
        if (r.sent || r.skipped) info(`objectif et analyses : ${r.sent} PDF en file, ${r.skipped} ignoré(s)`);
      },
    },
    // Papiers à renouveler (v0.897) : échéances et préavis des documents, une fois par étape, entre 8 h et 20 h.
    {
      name: "papiers à renouveler",
      run: async () => {
        const r = await runDocumentReminders(now, { hour: parisHour(now) });
        if (r.reminders) info(`papiers à renouveler : ${r.reminders} rappel(s), ${r.establishments} établissement(s)`);
      },
    },
    // Échéances RH (C16-112) : essai, contrat, DPAE, titre de séjour, visite médicale, une fois par étape, entre 8 h et 20 h.
    {
      name: "échéances RH",
      run: async () => {
        const r = await runRhDeadlineReminders(now, { hour: parisHour(now) });
        if (r.reminders) info(`échéances RH : ${r.reminders} rappel(s), ${r.establishments} établissement(s)`);
      },
    },
    // Demandes d'absence et d'acompte sans réponse (C16-113) : un seul rappel par demande, entre 8 h et 20 h.
    {
      name: "demandes sans réponse",
      run: async () => {
        const n = await runRequestReminders(now, { hour: parisHour(now) });
        if (n) info(`demandes sans réponse : ${n} rappel(s)`);
      },
    },
    // Trésorerie (C16-114) : seuil d'alerte, TVA proche, factures en retard, une notification par restaurant quand c'est nouveau.
    {
      name: "alertes de trésorerie",
      run: async () => {
        const n = await runTreasuryReminders(now, { hour: parisHour(now) });
        if (n) info(`alertes de trésorerie : ${n} établissement(s) prévenu(s)`);
      },
    },
    // Hausses de prix payées au-delà du seuil réglé (C16-117) : une notification par semaine au plus.
    {
      name: "hausses de prix",
      run: async () => {
        const n = await runPriceRiseNotices(now, { hour: parisHour(now) });
        if (n) info(`hausses de prix : ${n} société(s) prévenue(s)`);
      },
    },
    // Recyclage de la formation hygiène (C16-118) : le jour choisi dans HACCP › Personnel.
    {
      name: "formation hygiène à renouveler",
      run: async () => {
        const n = await runHygieneTrainingReminders(now, { hour: parisHour(now) });
        if (n) info(`formation hygiène : ${n} établissement(s) prévenu(s)`);
      },
    },
    // Contenu des documents cherchable (C05-016) : quelques fichiers par passage.
    {
      name: "contenu des documents",
      run: async () => {
        const n = await indexDocumentContents();
        if (n) info(`contenu des documents : ${n} fichier(s) lu(s)`);
      },
    },
    // Durées de conservation (v0.489) : préavis 30 jours, puis effacement ou anonymisation des données personnelles arrivées à échéance.
    {
      name: "durées de conservation",
      quotidienne: true,
      run: async () => {
        const rt = await runRetention(now, { hour: parisHour(now) });
        if (rt.notified || rt.applied || rt.technical)
          info(
            `durées de conservation : ${rt.notified} fiche(s) annoncée(s), ${rt.applied} effacée(s) ou anonymisée(s), ${rt.technical} trace(s) technique(s)`,
          );
        if (rt.failed.length) throw new Error(`effacement impossible : ${[...new Set(rt.failed)].join(", ")}`);
        return rt.organizations > 0;
      },
    },
    // Sécurité (audit 360°, chantier 06) : contrôles de plus d'un an, DUERP, actions dépassées ; une fois par semaine au plus.
    {
      name: "rappels de sécurité",
      module: "administratif",
      run: async () => {
        const n = await runSafetyReminders(now, parisHour(now));
        if (n) info(`rappels de sécurité : ${n} rappel(s) envoyé(s)`);
      },
    },
    // Pannes et entretien (audit 360°, chantier 06, tour 5) : entretien en retard, panne qui traîne, devis à valider.
    {
      name: "rappels d'entretien",
      module: "administratif",
      run: async () => {
        const n = await runMaintenanceReminders(now, parisHour(now));
        if (n) info(`rappels d'entretien : ${n} rappel(s) envoyé(s)`);
      },
    },
    {
      name: "nuisibles",
      run: async () => {
        const pc = await runPestReminders(now);
        if (pc.opened) info(`nuisibles : ${pc.opened} rappel(s) ouvert(s)`);
      },
    },
    // Mercuriales reçues par e-mail (v0.694) : boîte d'ALTAIR lue toutes les 15 minutes, prix mis à jour.
    {
      name: "mercuriales par e-mail",
      module: "achats",
      run: async () => {
        const pl = await runPriceListInbox(now);
        if (pl.messages) info(`mercuriales par e-mail : ${pl.messages} reçue(s), ${pl.accounts} compte(s) mis à jour`);
      },
    },
    // Adresse fausse ou boîte pleine : Gmail le dit après coup, par un avis dans la boîte d'ALTAIR (C16-142).
    {
      name: "e-mails non remis",
      run: async () => {
        const n = await runBounces(now);
        if (n) info(`e-mails non remis : ${n}`);
      },
    },
    {
      name: "synchronisations automatiques",
      run: async () => {
        const sy = await runAutoSyncs(now);
        if (sy.ok || sy.failed) info(`synchronisations automatiques : ${sy.ok} réussie(s), ${sy.failed} en échec`);
      },
    },
    // Avis de paiement (v0.492) : juste après la lecture de Pennylane, le fournisseur dont la facture vient d'être payée est prévenu une fois.
    {
      name: "avis de paiement fournisseurs",
      run: async () => {
        const pn = await runSupplierPaymentNotices(now);
        if (pn.emails) info(`avis de paiement : ${pn.emails} e-mail(s) pour ${pn.invoices} facture(s)`);
      },
    },
    // Rapport marketing du mois (v0.635, MKX-14) : le 1er à partir de 8 h, mois écoulé, seulement aux personnes qui l'ont demandé.
    {
      name: "rapport marketing du mois",
      module: "marketing-aujourdhui",
      run: async () => {
        const r = await runMonthlyMarketingReports(todayParis(now), parisHHMM(now), publicAppUrl());
        if (r.sent || r.skipped) info(`rapports marketing du mois : ${r.sent} envoyé(s), ${r.skipped} ignoré(s)`);
      },
    },
    // Publicité en lecture (v0.639, audit Marketing lot 6) : dépenses Meta relues au plus toutes les 6 h ; aucune écriture chez Meta.
    {
      name: "publicité (lecture)",
      module: "marketing-aujourdhui",
      run: async () => {
        const r = await syncAdSpend(todayParis(now), now);
        if (r.read || r.failed) info(`publicité : ${r.read} compte(s) relu(s), ${r.failed} en erreur`);
      },
    },
    // Réseaux sociaux : publications automatiques, images, publication (accès Meta vérifié seulement), statistiques.
    {
      name: "réseaux sociaux",
      module: "instagram",
      run: async () => {
        const sg = await generateAutoPosts(now);
        const si = await renderPendingImages();
        if (si) info(`réseaux sociaux : ${si} image(s) dessinée(s)`);
        const ss = await refreshSocialStats(now);
        const sv = await purgeSocialVideos(now);
        if (sv) info(`réseaux sociaux : ${sv} vidéo(s) effacée(s) après publication`);
        // En dernier : son échec, signalé à la supervision, n'empêche pas ce qui précède.
        const sp = await runSocialPublisher(now, publicAppUrl());
        if (sg || sp.published || sp.failed || ss)
          info(
            `réseaux sociaux : ${sg} préparée(s), ${sp.published} publiée(s), ${sp.failed} en échec, ${ss} statistique(s) relue(s)`,
          );
      },
    },
    // Xiaohongshu (v0.791) : publications préparées « à valider ». Aucun appel à Xiaohongshu ; les sonneries ont leur propre boucle.
    {
      name: "xiaohongshu",
      module: "xiaohongshu",
      run: async () => {
        const n = await prepareXhsPosts(now);
        if (n) info(`xiaohongshu : ${n} publication(s) préparée(s) à valider`);
      },
    },
    // Documents RH pas encore signés : relance 3 puis 7 jours après l'envoi (9 h – 20 h).
    // v0.291 : l'équipe suit le poste du contrat en cours (contrat ou avenant qui prend effet ce jour).
    {
      name: "équipe selon le contrat",
      run: async () => {
        const n = await syncTeamsFromContracts(todayParis(now), { daily: true });
        if (n) info(`équipe mise à jour selon le contrat : ${n}`);
      },
    },
    // Codes APE de la NAF 2025 (à partir du 1er janvier 2027) : relus dans l'annuaire public, une fois par jour.
    {
      name: "codes APE 2027",
      run: async () => {
        const a = await runApeRefresh(todayParis(now));
        if (a.updated) info(`codes APE mis à jour : ${a.updated} sur ${a.checked}`);
      },
    },
    // Navigo et transports (v0.656) : justificatif manquant ou abonnement qui finit, demandé seul une fois par mois.
    {
      name: "relances transport",
      run: async () => {
        const tr = await runTransportReminders(now, parisHour(now));
        if (tr.sent) info(`demandes de justificatif de transport : ${tr.sent} (${tr.establishments} établissement(s))`);
      },
    },
    {
      name: "relances de signature",
      run: async () => {
        const sig = await runSignatureReminders(now, parisHour(now));
        if (sig.sent) info(`relances de signature : ${sig.sent}`);
      },
    },
    // Résumé Achats du lundi (lot 6) : à partir du lundi 8 h, une fois par organisation et par semaine, à ceux qui l'ont demandé.
    {
      name: "résumé achats du lundi",
      run: async () => {
        const wd = await runWeeklyPurchasingDigest(now, publicAppUrl());
        if (wd.organizations)
          info(`résumé achats du lundi : ${wd.recipients} destinataire(s), ${wd.organizations} organisation(s)`);
      },
    },
    // Présence (v0.697) : le lundi à partir de 9 h, infos à corriger sur Google ou Facebook (une notification par établissement et par semaine).
    {
      name: "présence en ligne du lundi",
      module: "marketing-aujourdhui",
      run: async () => {
        const r = await runPresenceAlerts(now);
        if (r.checked) info(`présence en ligne : ${r.checked} établissement(s) relu(s), ${r.notified} alerte(s)`);
      },
    },
    // Résumé HACCP du lundi (H-14) : à partir du lundi 8 h, une fois par organisation et par semaine, aux responsables HACCP.
    {
      name: "résumé haccp du lundi",
      run: async () => {
        const wh = await runWeeklyHaccpDigest(now, publicAppUrl());
        if (wh.organizations)
          info(`résumé haccp du lundi : ${wh.recipients} destinataire(s), ${wh.organizations} organisation(s)`);
      },
    },
    // Avant les e-mails et les push : une alerte réglée pendant la nuit ne part plus au matin (C16-125).
    {
      name: "alertes réglées",
      run: async () => {
        const n = await settleSolvedAlerts();
        if (n) info(`alertes réglées : ${n}`);
      },
    },
    {
      name: "file d'e-mails",
      run: async () => {
        const m = await deliverAllPending();
        if (m.sent || m.failed) info(`e-mails envoyés : ${m.sent}, en échec : ${m.failed}`);
      },
    },
    {
      name: "connexions coupées",
      run: async () => {
        const n = await signalerConnexionsCoupees();
        if (n) info(`connexions coupées signalées : ${n}`);
      },
    },
    {
      name: "pages de réservation coupées",
      run: async () => {
        const n = await signalerPagesCoupees();
        if (n) info(`pages de réservation coupées signalées : ${n}`);
      },
    },
    {
      name: "notifications push",
      run: async () => {
        const pp = await deliverPendingPush(undefined, now);
        // Reprend les heures prévues, perdues à chaque redémarrage : sans elle, attente du quart d'heure suivant (C16-140).
        schedulePushFlush();
        if (pp.sent || pp.failed) info(`notifications push envoyées : ${pp.sent}, en échec : ${pp.failed}`);
      },
    },
    // Photos d'étiquettes HACCP gardées 6 mois (v0.410) : seule l'image part, le texte de traçabilité reste.
    {
      name: "photos d'étiquettes de plus de 6 mois",
      run: async () => {
        const tp = await purgeOldTracePhotos(now);
        if (tp) info(`photos d'étiquettes de plus de 6 mois effacées : ${tp}`);
      },
    },
    // Mesures des vrais utilisateurs (PERF-15, v0.643) : gardées 30 jours.
    {
      name: "mesures de vitesse réelle",
      run: async () => {
        const cm = await purgeOldClientMeasures(now);
        if (cm) info(`mesures de vitesse de plus de 30 jours effacées : ${cm}`);
      },
    },
    // Témoins de modification (vitesse, tour 29) : deux jours, plus le dernier de chacun.
    {
      name: "témoins de modification",
      run: async () => void (await purgeOldMarks(now)),
    },
    {
      name: "historique des notifications",
      run: async () => {
        const pd = await purgeOldDeliveries(now);
        if (pd) info(`historique des notifications de plus de 180 jours effacé : ${pd}`);
        const pn = await purgeOldNotifications(now);
        if (pn) info(`notifications de plus d'un an effacées : ${pn}`);
      },
    },
    // Abonnements : factures du mois suivant, engagements, accès, rappels et avis de prélèvement.
    {
      name: "abonnements des membres",
      run: async () => {
        const b = await runBilling(now);
        if (b.mails || b.invoices || b.failed)
          info(`abonnements : ${b.mails} e-mail(s), ${b.invoices} facture(s), ${b.failed} en échec`);
        // Facture, fermeture ou avis de prélèvement manqué : la supervision doit le dire (C14-157).
        if (b.failed) throw new Error(`abonnements : ${b.failed} traitement(s) en échec, repris à la passe suivante`);
      },
    },
    // Factures d'abonnement transmises en facture électronique par le Pennylane d'AJM (rien sans sa clé).
    {
      name: "factures électroniques des membres",
      run: async () => {
        const e = await runEinvoices(now);
        if (e.sent || e.failed) info(`factures électroniques : ${e.sent} transmise(s), ${e.failed} en échec`);
      },
    },
    // Comptes dont le propriétaire a demandé la fermeture il y a 30 jours (AUTONOMIE-004) : tout est effacé.
    {
      name: "fermetures de compte",
      run: async () => {
        await closeDueAccounts(info, now);
      },
    },
    // Inscriptions publiques jamais confirmées depuis 7 jours : compte et organisation vide supprimés.
    {
      name: "inscriptions non confirmées",
      run: async () => {
        const pu = await purgeUnverifiedSignups(now);
        if (pu) info(`inscriptions non confirmées supprimées : ${pu}`);
      },
    },
    // Salariés dont le dernier contrat est terminé : sortis des effectifs, accès ALTAIR retiré.
    {
      name: "sorties de salariés",
      run: async () => {
        const ex = await runEmployeeExits(todayParis(now));
        if (ex) info(`salariés sortis des effectifs (accès retiré) : ${ex}`);
      },
    },
    // DPAE envoyées par l'API (v0.338) : accusés de réception rangés seuls dans le dossier du salarié (lecture toutes les 10 minutes).
    {
      name: "accusés DPAE",
      run: async () => {
        const d = await runDpaeReceipts(now);
        if (d.filed) info(`accusés DPAE rangés : ${d.filed} sur ${d.checked}`);
      },
    },
    // Pointeuse : heures pointées de la veille reportées dans le planning (à partir de 6 h, établissements qui l'ont activé).
    {
      name: "report des pointages",
      quotidienne: true,
      run: async () => {
        const ca = await runClockAutoApply(now);
        if (ca.applied)
          info(
            `heures pointées reportées dans le planning : ${ca.applied} shift(s), ${ca.establishments} établissement(s)`,
          );
        return ca.establishments > 0;
      },
    },
  ];
}

/**
 * Une passe : chaque étape isolée (TEC-002), une seule passe à la fois sur tous les processus (verrou PostgreSQL, TEC-010).
 * La supervision reçoit la liste des étapes en échec.
 */
export async function tick(now = new Date()) {
  if (running) return;
  running = true;
  const started = Date.now();
  let failure: unknown = null;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  let skipped = false;
  try {
    lock = await acquireSchedulerLock();
    if (!lock) {
      skipped = true;
      info("passe déjà en cours dans un autre processus : ignorée");
      return;
    }
    const { run, paused } = activeSchedulerSteps(schedulerSteps(now));
    if (paused.length && !pausedLogged) {
      pausedLogged = true;
      info(`suspendues tant que leur module est masqué : ${paused.join(", ")}`);
    }
    const r = await runSchedulerSteps(run, console, {
      exclusif: (name, travail) => siLibre(`planificateur:${name}`, travail),
    });
    // Incidents du site (C14-025) : relevés à la fin de chaque passe, étapes en échec comprises.
    await recordIncidents(r.failed, now, undefined, undefined, r.dailyDone).catch((e) =>
      console.error("[planificateur] relevé des incidents", e),
    );
    if (r.failed.length) failure = new Error(passFailure(r.failed));
  } catch (e) {
    failure = new Error(safeTaskError(e instanceof Error ? e.message : String(e)));
    console.error("[planificateur]", e);
  } finally {
    running = false;
    if (lock) await lock.release();
    // Supervision (ADR-185) : état de la passe pour la console, et signal de vie extérieur s'il est configuré.
    // Une passe ignorée (autre processus déjà en cours) n'est pas comptée comme réussie : c'est l'autre passe qui signale.
    if (!skipped) {
      noteSchedulerTick(now, Date.now() - started, failure);
      void pingHeartbeat(!!failure);
    }
  }
}

/** Verrou PostgreSQL de la boucle des avis Google (une seule à la fois sur tous les processus). */
export const GOOGLE_REVIEWS_LOCK_KEY = 74_102_027;
let googleRunning = false;
/**
 * Avis Google (v0.132, toutes les minutes depuis la v0.303 : demande du porteur « répondre à la minute près ») : lecture des
 * nouveaux avis puis publication des réponses dues (8 h – 22 h) ; rien sans identifiant Google. Une lecture par fiche et par
 * minute au plus (BASE_SYNC_INTERVAL_MS, sync-budget.ts), soit environ 1 requête par minute et par fiche sur le quota de 300 (K-389) ; depuis la
 * v0.638 au plus 200 lectures par minute pour tout ALTAIR, fiches les moins récemment lues d'abord (sync-budget.ts).
 */
export async function googleReviewsTick(now = new Date()) {
  if (googleRunning) return;
  googleRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, GOOGLE_REVIEWS_LOCK_KEY);
    if (!lock) return;
    const gr = await runGoogleReviews(now);
    if (gr.added || gr.published)
      info(`avis Google : ${gr.added} nouvel(s) avis, ${gr.published} réponse(s) publiée(s)`);
  } catch (e) {
    console.error("[planificateur] avis Google", e);
  } finally {
    googleRunning = false;
    if (lock) await lock.release();
  }
}

/** Verrou PostgreSQL de la boucle des changements Pennylane (lot 6 « Pennylane dans ALTAIR », v0.544). */
const PENNYLANE_CHANGES_LOCK_KEY = 74_102_028;
let pennylaneRunning = false;
/** Pennylane en temps réel : changements relus toutes les 5 minutes, Pennylane relu seulement si une pièce a changé. */
async function pennylaneChangesTick(now = new Date()) {
  if (pennylaneRunning) return;
  pennylaneRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, PENNYLANE_CHANGES_LOCK_KEY);
    if (!lock) return;
    const r = await runPennylaneChanges(now);
    if (r.synced) info(`Pennylane : ${r.synced} connexion(s) relue(s) après un changement`);
  } catch (e) {
    console.error("[planificateur] changements Pennylane", e);
  } finally {
    pennylaneRunning = false;
    if (lock) await lock.release();
  }
}

/** Verrou PostgreSQL des sonneries Xiaohongshu (v0.791). */
const XHS_LOCK_KEY = 74_102_029;
let xhsRunning = false;
/** Sonneries Xiaohongshu : chaque minute, pour sonner à l'heure choisie (publier, regarder les commentaires). */
async function xhsRemindersTick(now = new Date()) {
  if (xhsRunning || !moduleOfferedAnywhere("xiaohongshu")) return;
  xhsRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, XHS_LOCK_KEY);
    if (!lock) return;
    const n = await runXhsReminders(now);
    if (n) info(`xiaohongshu : ${n} rappel(s) envoyé(s)`);
  } catch (e) {
    console.error("[planificateur] rappels Xiaohongshu", e);
  } finally {
    xhsRunning = false;
    if (lock) await lock.release();
  }
}

/**
 * Démarre le planificateur interne (toutes les 15 minutes, première passe 1 minute après le démarrage) et la boucle des avis
 * Google (toutes les minutes). Un seul par processus.
 */
export function startScheduler() {
  if (g.__altairScheduler) return;
  setTimeout(() => void tick(), 60_000).unref();
  g.__altairScheduler = setInterval(() => void tick(), 15 * 60_000);
  g.__altairScheduler.unref();
  setInterval(() => void googleReviewsTick(), 60_000).unref();
  setInterval(() => void xhsRemindersTick(), 60_000).unref();
  setInterval(() => void pennylaneChangesTick(), CHANGES_EVERY_MS).unref();
  console.info("[planificateur] démarré");
}

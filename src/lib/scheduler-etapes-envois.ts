import { purgeOldMarks } from "@/lib/cache/empreinte";
import { purgeOldTracePhotos } from "@/lib/services/haccp/haccp-trace-lecture";
import { purgeOldClientMeasures } from "@/lib/services/platform/client-measures";
import { deliverAllPending } from "@/lib/services/core/mail-envoi";
import {
  signalerClesBientotFinies,
  signalerConnexionsCoupees,
  signalerLecturesIncompletes,
  signalerVentesIncompletes,
} from "@/lib/services/core/connexions-coupees";
import { signalerPagesCoupees } from "@/lib/services/reservations/online-booking";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { deliverPendingPush, schedulePushFlush } from "@/lib/services/core/notification-envois";
import { purgeOldDeliveries, purgeOldNotifications } from "@/lib/services/core/notification-center";
import { purgeUnverifiedSignups } from "@/lib/services/account/signup";
import { runBilling } from "@/lib/services/billing/billing-run";
import { runEinvoices } from "@/lib/services/billing/einvoices";
import { closeDueAccounts } from "@/lib/services/account/account-closure";
import { exitDay, runEmployeeExits } from "@/lib/services/team/employee-exit";
import { runDpaeReceipts } from "@/lib/services/team/dpae";
import { runClockAutoApply } from "@/lib/services/team/clock-validation";
import { info, type SchedulerStep } from "@/lib/scheduler-commun";

/** Envoi des e-mails et des notifications, puis ménage, abonnements, comptes et salariés sortis. */
export const etapesEnvois = (now: Date): SchedulerStep[] => [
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
    name: "lectures incomplètes",
    run: async () => {
      const n = await signalerLecturesIncompletes();
      if (n) info(`lectures Pennylane incomplètes signalées : ${n}`);
    },
  },
  {
    name: "clés bientôt finies",
    run: async () => {
      const n = await signalerClesBientotFinies();
      if (n) info(`clés Pennylane à renouveler signalées : ${n}`);
    },
  },
  {
    name: "ventes incomplètes",
    run: async () => {
      const n = await signalerVentesIncompletes();
      if (n) info(`clôtures de caisse incomplètes signalées : ${n}`);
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
      // Pas avant midi le lendemain : à minuit, un service du soir le dernier jour n'est pas fini, et le départ ne se pointait
      // plus (tour 186).
      const ex = await runEmployeeExits(exitDay(now));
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

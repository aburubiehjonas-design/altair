import { runPriceRiseNotices } from "@/lib/services/purchasing/price-rise-notices";
import { runImportRechecks } from "@/lib/services/haccp/haccp-import-relecture";
import { runHygieneTrainingReminders } from "@/lib/services/haccp/hygiene-training-reminders";
import { runTreasuryReminders } from "@/lib/services/finance/treasury-reminders";
import { runRetention } from "@/lib/services/compliance/retention";
import { runObjectiveSendings } from "@/lib/services/administratif/administratif-objectifs-envois";
import { indexDocumentContents } from "@/lib/services/administratif/administratif-contenu";
import { runDocumentReminders } from "@/lib/services/administratif/administratif-rappels";
import { runPestReminders } from "@/lib/services/haccp/pest-control";
import { runRhDeadlineReminders } from "@/lib/services/team/rh-deadlines";
import { runExitNotices } from "@/lib/services/team/depart-annonce";
import { runRequestReminders } from "@/lib/services/team/request-reminders";
import { todayParis } from "@/lib/web/scope";
import { runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { info, parisHHMM, parisHour, type SchedulerStep } from "@/lib/scheduler-commun";

/** Rappels aux responsables : papiers, RH, trésorerie, prix, hygiène, sécurité et entretien. */
export const etapesRappels = (now: Date): SchedulerStep[] => [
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
  // C16-337 : une semaine avant son dernier jour, le salarié sait qu'il doit télécharger ses fiches de paie.
  {
    name: "départs annoncés",
    run: async () => {
      const n = await runExitNotices(now, { hour: parisHour(now) });
      if (n) info(`salariés prévenus de la fin de leur accès : ${n}`);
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
  // Historiques HACCP importés avant une correction de lecture (C01-319) : relus une fois, le restaurant est prévenu si besoin.
  {
    name: "historiques HACCP importés",
    run: async () => {
      const r = await runImportRechecks();
      if (r.checked) info(`historiques HACCP importés : ${r.checked} fichier(s) relu(s), ${r.wrong} à reprendre`);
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
];

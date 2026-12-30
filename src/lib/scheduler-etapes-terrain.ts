import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { runMinorLateAlerts } from "@/lib/services/team/mineur-tard";
import { runShiftReminders } from "@/lib/services/team/rappel-service";
import { runLongBreakReminders } from "@/lib/services/team/pause-oubliee";
import { runMissedOutReminders } from "@/lib/services/team/missed-out";
import { runPlanningSignatureAuto } from "@/lib/services/team/planning-signatures-auto";
import { runOrderTemplates } from "@/lib/services/purchasing/order-templates";
import { runDeliveryAlerts } from "@/lib/services/purchasing/delivery-alerts";
import { runClubSyncs } from "@/lib/services/marketing/group-bookings";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { runThermometerReminders } from "@/lib/services/haccp/haccp-thermometers";
import { runRunningLateAlerts } from "@/lib/services/haccp/haccp-suivis-retard";
import { runHaccpLateAlerts } from "@/lib/services/haccp/haccp-now";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { runGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { info, publicAppUrl, type SchedulerStep } from "@/lib/scheduler-commun";

/** Ce qui touche le service du jour : HACCP, groupes, planning, pointages, livraisons et commandes récurrentes. */
export const etapesTerrain = (now: Date): SchedulerStep[] => [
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
  {
    name: "refroidissements en retard",
    run: async () => {
      const r = await runRunningLateAlerts(now);
      if (r.sent) info(`suivis de température en retard : ${r.sent} alerte(s)`);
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
        info(`groupes du Club : ${gc.changed} création(s), modification(s) ou annulation(s), ${gc.accounts} compte(s)`);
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
  // Tour 217 : deux heures avant le premier service de la journée, ou la veille au soir, pour qui l'a demandé.
  {
    name: "rappels avant service",
    run: async () => {
      const n = await runShiftReminders(now);
      if (n) info(`rappels avant service : ${n} envoyé(s)`);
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
  // Tour 220 : pause ouverte depuis plus d'une heure alors que le service continue, rappel au salarié.
  {
    name: "pauses oubliées",
    run: async () => {
      const n = await runLongBreakReminders(now);
      if (n) info(`pauses oubliées : ${n} rappel(s)`);
    },
  },
  // Tour 105 : une heure après la fin d'un shift publié sans départ pointé, rappel au salarié.
  {
    name: "départs oubliés",
    run: async () => {
      const n = await runMissedOutReminders(now);
      if (n) info(`départs oubliés : ${n} rappel(s)`);
    },
  },
  // Tour 210 : moins de 18 ans encore pointé après 22 h (20 h avant 16 ans), le responsable est prévenu le soir même.
  {
    name: "mineurs encore pointés le soir",
    run: async () => {
      const n = await runMinorLateAlerts(now);
      if (n) info(`mineurs encore pointés le soir : ${n} alerte(s)`);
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
];

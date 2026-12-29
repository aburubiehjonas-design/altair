import { runBounces } from "@/lib/services/core/mail-retours";
import { runSupplierPaymentNotices } from "@/lib/services/purchasing/supplier-payment-notices";
import { runWeeklyPurchasingDigest } from "@/lib/services/account/establishment-comparison";
import { runWeeklyHaccpDigest } from "@/lib/services/haccp/haccp-weekly";
import { runApeRefresh } from "@/lib/services/account/ape-refresh";
import { runAutoSyncs } from "@/lib/services/account/connect";
import { runExpiredSignatures, runSignatureReminders } from "@/lib/services/team/signatures-rappels";
import { runTransportReminders } from "@/lib/services/team/transport-relances";
import { syncTeamsFromContracts } from "@/lib/services/team/team-contrats";
import { syncAdSpend } from "@/lib/services/marketing/ads";
import { runMonthlyMarketingReports } from "@/lib/services/marketing/monthly-report";
import { runPresenceAlerts } from "@/lib/services/marketing/presence";
import { purgeSocialVideos } from "@/lib/services/marketing/social-video";
import { runPriceListInbox } from "@/lib/services/purchasing/price-list-inbox-traitement";
import { todayParis } from "@/lib/web/scope";
import { prepareXhsPosts } from "@/lib/services/marketing/xiaohongshu-auto";
import { generateAutoPosts } from "@/lib/services/marketing/social-auto";
import { checkMetaAccess } from "@/lib/services/marketing/social-acces";
import { recheckFacebookVideos } from "@/lib/services/marketing/social-video-suivi";
import { refreshSocialStats, runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { renderPendingImages } from "@/lib/services/marketing/social-images";
import { info, parisHHMM, parisHour, publicAppUrl, type SchedulerStep } from "@/lib/scheduler-commun";

/** Échanges avec l'extérieur (boîte d'ALTAIR, connexions, réseaux) et résumés du lundi. */
export const etapesEchanges = (now: Date): SchedulerStep[] => [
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
  // Accès Meta relu une fois par jour et par page (tour 72) ; étape à part, son échec ne retient aucune publication.
  {
    name: "accès Meta",
    module: "instagram",
    run: async () => {
      const r = await checkMetaAccess(now);
      if (r.revoked || r.restored)
        info(`accès Meta : retiré pour ${r.revoked} page(s), revenu pour ${r.restored} page(s)`);
    },
  },
  // Réseaux sociaux : publications automatiques préparées et images dessinées, avant l'envoi de la même passe.
  {
    name: "réseaux sociaux",
    module: "instagram",
    run: async () => {
      const sg = await generateAutoPosts(now);
      if (sg) info(`réseaux sociaux : ${sg} préparée(s)`);
    },
  },
  {
    name: "images des publications",
    module: "instagram",
    run: async () => {
      const si = await renderPendingImages();
      if (si) info(`réseaux sociaux : ${si} image(s) dessinée(s)`);
    },
  },
  // Étapes à part (C04-406) : une panne de la préparation ou des statistiques n'empêche plus une publication de partir.
  {
    name: "publications Instagram et Facebook",
    module: "instagram",
    run: async () => {
      const sp = await runSocialPublisher(now, publicAppUrl());
      if (sp.published || sp.failed)
        info(`publications Instagram et Facebook : ${sp.published} publiée(s), ${sp.failed} en échec`);
    },
  },
  {
    name: "statistiques Instagram et Facebook",
    module: "instagram",
    run: async () => {
      const ss = await refreshSocialStats(now);
      if (ss) info(`statistiques Instagram et Facebook : ${ss} relue(s)`);
    },
  },
  {
    name: "vidéos publiées à effacer",
    module: "instagram",
    run: async () => {
      const sv = await purgeSocialVideos(now);
      if (sv) info(`réseaux sociaux : ${sv} vidéo(s) effacée(s) après publication`);
    },
  },
  // Étape à part : un échec ici ne retient pas les publications.
  {
    name: "vidéos Facebook",
    module: "facebook",
    run: async () => {
      const fv = await recheckFacebookVideos(now);
      if (fv.refused) info(`vidéos Facebook : ${fv.refused} refusée(s) après l'envoi`);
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
  {
    name: "documents non signés à temps",
    run: async () => {
      const late = await runExpiredSignatures(now, parisHour(now));
      if (late.told) info(`documents non signés à temps : ${late.told} alerte(s)`);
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
];

import { pluriel } from "@/lib/format/pluriel";
import { runContextSync } from "@/lib/services/steering/context-data";
import { legalRatesCheck, runPublicDataSync } from "@/lib/services/steering/public-data";
import { runWeatherSync } from "@/lib/services/steering/weather";
import { runRecallWatch } from "@/lib/services/haccp/product-recalls";
import { runAuditChainChecks } from "@/lib/services/core/audit-chain";
import { sealLegacyEmployeeFiles, sealLegacySignaturePdfs } from "@/lib/services/team/file-encryption";
import { entretenirDossierPreuves } from "@/lib/services/team/preuves-pointage";
import { purgeExpiredPunchProofs } from "@/lib/services/team/clock-preuves";
import { purgeOldQuizzes } from "@/lib/services/administratif/administratif-qcm";
import { runDbGuard, runRegistryGuardCheck } from "@/lib/services/platform/db-guard";
import { info, parisHour, type SchedulerStep } from "@/lib/scheduler-commun";

/** Données publiques, gardes de la base et des registres, chiffrement et ménage des preuves. */
export const etapesVeille = (now: Date): SchedulerStep[] => [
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
];

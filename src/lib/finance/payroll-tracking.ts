/**
 * Suivi de la masse salariale (v0.134, docs/regles/FINANCIAL_RULES.md §16 bis, FIN-PAYROLL-005 à 008). Moteur pur, testé.
 *
 * - **Prévu** : heures planifiées (shifts du planning, semaines publiées ou non, signalées) × taux horaire brut du
 *   contrat en vigueur ce jour-là.
 * - **Réel** : heures validées, sinon pointées (`chooseDayMinutes`), jamais le planning ; seulement jusqu'à aujourd'hui.
 *   Un jour passé planifié sans validation ni pointage n'a pas de réel : « Donnée manquante », jamais 0.
 * - **Chargé** : × (1 + coefficient de charges patronales ÷ 100), version en vigueur le jour travaillé (à valider par
 *   l'expert-comptable, aucun taux par défaut). Sans coefficient : chargé « Donnée manquante », le brut reste affiché.
 * - **Écart** : réel − prévu, sur les seules personnes et les seuls jours où le réel est connu (périmètre comparable).
 * - **Projection** : réel à date + prévu des shifts d'aujourd'hui pas encore pointés et des jours restants (« prévisionnel »).
 * - **Ratio** : masse salariale chargée ÷ CA HT importé, sur les jours complets qui ont les deux.
 * Aucun flottant ; arrondi au centime sur les totaux seulement. Ce n'est ni une paie ni une écriture comptable.
 */
import { type PayrollTrackingInput, type PayrollTracking } from "./payroll-tracking-commun";
import { lireLignes } from "./payroll-tracking-lignes";
import { situerLesHeures } from "./payroll-tracking-majorations";
import { calculerLesCouts } from "./payroll-tracking-couts";
import { jourParJour, regrouper } from "./payroll-tracking-groupes";
import { totaliser, avertir } from "./payroll-tracking-totaux";
import { montants } from "./payroll-tracking-chiffres";
import { ratiosSurLesVentes, primesEtRepas } from "./payroll-tracking-ratios";

export {
  type PlannedRow,
  type ExtraItem,
  type ActualRow,
  type PayrollTrackingInput,
  type Amounts,
  type PayrollTracking,
  NO_POSITION,
} from "./payroll-tracking-commun";

export function computePayrollTracking(input: PayrollTrackingInput): PayrollTracking {
  const calcul = etapesDuSuivi(input);
  for (;;) {
    const etape = calcul.next();
    if (etape.done) return etape.value;
  }
}

/** Le même calcul, qui laisse passer les autres pages entre deux étapes (`souffler`, C10-175). */
export async function computePayrollTrackingLong(
  input: PayrollTrackingInput,
  souffler: () => Promise<void>,
): Promise<PayrollTracking> {
  const calcul = etapesDuSuivi(input);
  for (;;) {
    const etape = calcul.next();
    if (etape.done) return etape.value;
    await souffler();
  }
}

function* etapesDuSuivi(input: PayrollTrackingInput): Generator<void, PayrollTracking> {
  const lignes = lireLignes(input);
  yield;
  const heures = situerLesHeures(input, lignes);
  yield;
  const couts = calculerLesCouts(input, heures);
  yield;
  const jours = jourParJour(input, { ...lignes, ...couts });
  yield;
  const groupes = regrouper({ ...lignes, ...couts });
  yield;
  const totaux = totaliser(input, { ...lignes, ...couts, ...jours });
  const avis = avertir(input, { ...lignes, ...heures, ...totaux });
  const montantsAffiches = montants(input, { ...lignes, ...totaux, ...avis });
  const ventes = ratiosSurLesVentes(input, { ...lignes, ...jours });
  const primes = primesEtRepas({ ...lignes, ...totaux, ...montantsAffiches });
  const { days } = jours;
  const { teams, positions, weeks } = groupes;
  const { P, A, hasCoefficient, draftMinutes } = totaux;
  const { warnings } = avis;
  const { plannedLoaded, plannedGross, actualLoaded, actualGross, comparablePlannedLoaded, variance, projection } =
    montantsAffiches;
  const { salesHt, sumOf, ratioActual, ratioPlanned, threshold } = ventes;
  const { extrasFig } = primes;
  return {
    extras: extrasFig,
    days,
    weeks,
    teams,
    positions,
    plannedLoaded,
    plannedGross,
    actualLoaded,
    actualGross,
    comparablePlannedLoaded,
    variance,
    projection,
    salesHt,
    ratioActual,
    ratioPlanned,
    threshold,
    daysOverThreshold: days.filter((d) => d.overThreshold).map((d) => d.date),
    plannedMinutes: P.minutes,
    actualMinutes: A.minutes,
    productivityBase: (() => {
      const full = days.filter(
        (d) => d.salesHt !== null && d.actual !== null && d.actual.minutes > 0 && d.unconfirmedMinutes === 0,
      );
      return {
        salesHt: full.length ? sumOf(full.map((d) => d.salesHt)) : null,
        minutes: full.reduce((t, d) => t + d.actual!.minutes, 0),
        days: full.length,
      };
    })(),
    draftMinutes,
    hasCoefficient,
    warnings,
  };
}

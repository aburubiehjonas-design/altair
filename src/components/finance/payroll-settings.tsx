import { Alert } from "@/components/ui/primitives";
import { pct, sourceText, type Primes, type Salaries, type Versions } from "./payroll-commun";
import { NouvelleVersion } from "./payroll-nouvelle-version";
import { PrimesDeLaPeriode } from "./payroll-primes";
import { VersionsDesParametres } from "./payroll-versions";

/**
 * Coefficient de charges patronales (versions datées), primes de la période et paramètres de masse salariale, partagés
 * par Finance › Masse salariale et RH › Masse salariale (v0.386 : le module Finance peut être masqué, le coefficient doit
 * rester accessible depuis RH). Aucun taux par défaut : « à valider par l'expert-comptable ».
 */
export function PayrollSettings({
  est,
  versions,
  bonuses,
  people,
  canEdit,
  canBonus,
  period,
  today,
}: {
  est: { id: string; name: string };
  versions: Versions;
  bonuses: Primes | null;
  people: Salaries;
  canEdit: boolean;
  canBonus: boolean;
  period: { from: string; to: string };
  today: string;
}) {
  const monthStart = `${today.slice(0, 7)}-01`;
  // Une version sans coefficient (seuil seul) reprend le coefficient de la version précédente (`chargeRateAt`).
  const current = versions.find((v) => v.effectiveFrom <= today && v.employerChargePct !== null) ?? null;
  return (
    <>
      <div className="mt-4">
        {current?.employerChargePct ? (
          <Alert
            tone="info"
            title={`Coefficient de charges patronales en vigueur : ${pct(current.employerChargePct)} (à valider par l'expert-comptable)`}
          >
            {sourceText(current.sourceNote) ?? "Origine du taux non précisée."}
          </Alert>
        ) : (
          <Alert tone="warning" title="Coefficient de charges patronales : donnée manquante, à renseigner">
            Sans coefficient, la masse salariale chargée n&apos;est pas calculée et rien n&apos;est injecté dans le
            résultat estimé. ALTAIR ne propose aucun taux par défaut.
          </Alert>
        )}
      </div>
      {canBonus && <PrimesDeLaPeriode est={est} bonuses={bonuses} people={people} period={period} today={today} />}
      <VersionsDesParametres est={est} versions={versions} canEdit={canEdit} />
      {canEdit ? (
        <NouvelleVersion est={est} monthStart={monthStart} />
      ) : (
        <p className="mt-4 text-xs text-muted">
          Lecture seule : la direction ou le comptable renseignent ces paramètres.
        </p>
      )}
    </>
  );
}

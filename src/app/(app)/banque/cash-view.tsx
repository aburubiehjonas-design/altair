import Link from "next/link";
import { RefreshCw, Upload } from "lucide-react";
import type { AccessContext } from "@/lib/auth/permissions";
import { hasPermission } from "@/lib/auth/permissions";
import { allMissing } from "@/lib/finance";
import { CASH_HORIZONS, cashPosition } from "@/lib/services/finance/cash-position";
import { cashAlertsOf } from "@/lib/services/finance/cash-position-alertes";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { todayParis } from "@/lib/web/scope";
import { ComptesEtTva } from "./cash-comptes";
import { fr } from "./cash-commun";
import { Echeancier } from "./cash-echeancier";
import { ReglagesTresorerie } from "./cash-reglages";
import { ChiffresTresorerie, SoldePrevu } from "./cash-solde";
import { TransactionsPennylane } from "./cash-transactions";

/**
 * Trésorerie unique (audit Finance F-01, v0.459) : solde, échéancier, TVA et transactions lus dans Pennylane.
 * Les relevés importés ne servent plus qu'en secours, pour un établissement sans Pennylane.
 */
export async function CashView({
  ctx,
  sp,
  establishments,
  est,
  today,
}: {
  ctx: AccessContext;
  sp: Record<string, string | string[] | undefined>;
  establishments: { id: string; name: string }[];
  est: { id: string; name: string };
  today: string;
}) {
  const horizon = (CASH_HORIZONS as readonly number[]).includes(Number(sp.h)) ? Number(sp.h) : 30;
  const manage = hasPermission(ctx, "bank.manage");
  const p = await cashPosition(ctx, est.id, today, horizon);
  const alerts = cashAlertsOf(p, est.id);

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Trésorerie"
        meta={`${p.establishment} · ${p.connected ? "lu automatiquement dans Pennylane" : "Pennylane non connecté"}${p.pennylane.lastSyncAt ? ` · dernière lecture le ${fr(todayParis(p.pennylane.lastSyncAt))}` : ""}`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker action="/banque" establishments={establishments} selected={est.id} />
            <Link
              href={`/banque/pennylane?e=${est.id}`}
              className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm lg:h-10"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              {p.connected ? "Relire Pennylane" : "Connecter Pennylane"}
            </Link>
            {!p.connected && manage && (
              <Link
                href={`/banque/import?e=${est.id}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm lg:h-10"
              >
                <Upload className="h-4 w-4" aria-hidden />
                Importer un relevé
              </Link>
            )}
          </div>
        }
      />

      {p.warnings.map((w) => (
        <div key={w} className="mb-3">
          <Alert tone="warning" title={w} />
        </div>
      ))}
      {alerts
        .filter((a) => a.severity === "danger")
        .map((a) => (
          <div key={a.title} className="mb-3">
            <Alert tone="danger" title={a.title}>
              {a.detail}
            </Alert>
          </div>
        ))}

      {/* Rien de lu ni d'importé : l'encadré du haut dit quoi faire, six cartes vides n'ajoutent rien (C19-229). */}
      {(p.connected || !allMissing(Object.values(p.figures))) && (
        <ChiffresTresorerie p={p} estId={est.id} horizon={horizon} />
      )}

      {p.series.length > 0 && <SoldePrevu p={p} estId={est.id} horizon={horizon} />}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Echeancier p={p} />

        <ComptesEtTva p={p} />

        <TransactionsPennylane p={p} estId={est.id} />

        {manage && <ReglagesTresorerie p={p} estId={est.id} />}
      </div>
    </>
  );
}

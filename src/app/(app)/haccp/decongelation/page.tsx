import type { Metadata } from "next";
import Link from "next/link";
import { Settings2, Snowflake } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { ReprintButton } from "../etiquettes/reprint-button";
import { cancelLabelAction } from "../etiquettes/actions";

export const metadata: Metadata = { title: "Décongélation" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Registre de décongélation (v0.399) : chaque produit mis à décongeler a son étiquette (lot, date limite J+n, préparateur)
 * imprimée depuis l'étiqueteuse ; ce registre la reprend sans autre saisie. Annulation avec motif seulement.
 */
export default async function ThawPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const today = todayParis();
  const rows = est
    ? await listKitchenLabels(s.ctx, est.id, { search: q || null, kind: "decongelation", days: q ? undefined : 90 })
    : [];
  const live = rows.filter((r) => !r.cancelledAt && r.dlc >= today);
  const qs = est ? `?e=${est.id}` : "";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Décongélation"
        description="Au froid (0 à +4 °C). Jamais recongeler. Le registre se remplit tout seul."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {canManage && (
              <Link
                href={`/haccp/etiquettes/conservation${qs}#decongelation`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Settings2 className="h-4 w-4" aria-hidden /> Durées J+n
              </Link>
            )}
            {!s.tablet && (
              <EstablishmentPicker
                action="/haccp/decongelation"
                establishments={scope.establishments}
                selected={est?.id ?? ""}
              />
            )}
          </div>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {canRecord && (
            <Link
              href={`/haccp/etiquettes?type=decongelation&e=${est.id}`}
              data-thaw-start
              className="flex items-center gap-4 rounded-2xl bg-accent px-5 py-4 text-white shadow-sm touch-manipulation hover:bg-accent-strong"
            >
              <Snowflake className="h-8 w-8 shrink-0" aria-hidden />
              <span>
                <span className="block text-lg font-bold">Mettre un produit à décongeler</span>
                <span className="block text-sm text-white/85">Produit · prénom · imprimer</span>
              </span>
            </Link>
          )}
          <Card className="min-w-0">
            <CardTitle hint={q ? "3 dernières années" : `${live.length} en cours · 90 derniers jours`}>
              {q ? `Recherche « ${q} »` : "Registre de décongélation"}
            </CardTitle>
            <form method="get" action="/haccp/decongelation" className="mb-4 flex gap-2" role="search">
              <input type="hidden" name="e" value={est.id} />
              <input
                name="q"
                defaultValue={q}
                maxLength={60}
                aria-label="Rechercher un produit ou un lot"
                placeholder="Produit, n° de lot…"
                className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-sm text-fg"
              />
              <button
                type="submit"
                className="h-11 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Rechercher
              </button>
            </form>
            {!rows.length ? (
              <EmptyState title={q ? "Aucun résultat" : "Aucune décongélation enregistrée"}>
                {q ? "Autre nom ou n° de lot ?" : null}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-border" data-thaw-list>
                {rows.map((r) => {
                  const state = r.cancelledAt
                    ? null
                    : r.dlc < today
                      ? { t: "Date dépassée : jeter", tone: "danger" as const }
                      : r.dlc === today
                        ? { t: "Dernier jour", tone: "warning" as const }
                        : r.dlc === nextDay(today)
                          ? { t: "Demain dernier jour", tone: "neutral" as const }
                          : { t: "En cours", tone: "success" as const };
                  return (
                    <li
                      key={r.id}
                      className={`flex flex-wrap items-start gap-3 py-3 ${r.cancelledAt ? "opacity-50" : ""}`}
                      data-thaw-row
                    >
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-medium text-fg">
                          {r.productLabel}
                          {r.quantity && <span className="font-normal text-muted"> · {r.quantity}</span>}
                          {state && (
                            <Badge tone={state.tone} className="ml-2">
                              {state.t}
                            </Badge>
                          )}
                        </p>
                        <p className="text-xs text-muted">
                          Mis à décongeler le {fmtDateTime(r.producedAt)} · à consommer jusqu&apos;au{" "}
                          <strong className="text-fg">{frDay(r.dlc)}</strong> (J+{r.shelfLifeDays})
                        </p>
                        <p className="text-xs text-muted">
                          <span className="font-mono">{r.lotNumber}</span> · {r.by}
                          {r.supplierLot && ` · lot fournisseur ${r.supplierLot}`}
                          {r.originalDlc &&
                            ` · ${r.originalDateKind === "ddm" ? "DDM" : "DLC"} d'origine ${frDay(r.originalDlc)}`}
                        </p>
                        {r.cancelledAt && <p className="text-xs text-danger">Annulée : {r.cancelReason}</p>}
                      </div>
                      {!r.cancelledAt && (
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <ReprintButton
                            ids={[r.id]}
                            copies={1}
                            format={r.format === "62x29" || r.format === "102x152" ? r.format : "62x100"}
                            label="Réimprimer"
                            className="inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                          />
                          {canManage && <CancelForm id={r.id} action={cancelLabelAction} />}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

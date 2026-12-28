import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  listRetiredThermometers,
  listThermometerChecks,
  listThermometers,
} from "@/lib/services/haccp/haccp-thermometers";
import { labelPreparers } from "@/lib/services/haccp/kitchen-labels";
import {
  THERMO_EVERY_DAYS,
  THERMO_STATUS_LABEL,
  THERMO_TOLERANCE,
  thermoActionLabel,
  thermometerKindLabel,
  type ThermoStatus,
} from "@/lib/haccp/thermometers";
import { serviceDay } from "@/lib/haccp/service-time";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { AddThermometerForm, CheckButton, RestoreButton, RetireButton } from "./thermo-forms";
import { cancelThermometerCheckAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Thermomètres" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const fmt = (v: string) => `${v.replace(".", ",").replace(/^-/, "−")} °C`;
const TONE: Record<ThermoStatus, "success" | "warning" | "danger"> = {
  a_jour: "success",
  bientot: "warning",
  a_verifier: "danger",
  non_fiable: "danger",
};
const CARD: Record<ThermoStatus, string> = {
  a_jour: "border-success/35 bg-success/5",
  bientot: "border-warning/40 bg-warning/6",
  a_verifier: "border-danger/40 bg-danger/6",
  non_fiable: "border-danger/50 bg-danger/8",
};

/**
 * Vérification mensuelle des thermomètres (v0.399) : chaque thermomètre en grande carte colorée (vert à jour, orange
 * bientôt, rouge à vérifier), un bouton « Vérifier », et le registre des vérifications pour le contrôle d'hygiène.
 */
export default async function ThermometersPage({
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
  const today = todayParis();
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const [list, checks, preparers, retired] = est
    ? await Promise.all([
        listThermometers(s.ctx, est.id),
        listThermometerChecks(s.ctx, [est.id], { from, to: today }, { limit: 2000 }),
        canRecord ? labelPreparers(s.ctx, est.id, serviceDay(new Date())) : [],
        canManage ? listRetiredThermometers(s.ctx, est.id) : [],
      ])
    : [[], [], [], []];
  const me = s.tablet ? null : s.user.displayName;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Thermomètres"
        description={`Une fois par mois : 3 minutes dans l'eau glacée, entre −${THERMO_TOLERANCE} et +${THERMO_TOLERANCE} °C. Rappel automatique.`}
        actions={
          !s.tablet ? (
            <EstablishmentPicker
              action="/haccp/thermometres"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
          ) : undefined
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {!list.length ? (
            <EmptyState title="Aucun thermomètre enregistré">
              {canManage ? "Ajoutez-les ci-dessous." : "Le responsable HACCP les ajoute."}
            </EmptyState>
          ) : (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Thermomètres">
              {list.map((t) => (
                <li
                  key={t.id}
                  className={cn(
                    "flex min-w-0 flex-col justify-between gap-3 rounded-2xl border p-4 shadow-xs",
                    CARD[t.status],
                  )}
                  data-thermo={t.name}
                  data-status={t.status}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 wrap-anywhere text-lg font-semibold leading-tight">{t.name}</p>
                      <Badge tone={TONE[t.status]}>{THERMO_STATUS_LABEL[t.status]}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">{thermometerKindLabel(t.kind)}</p>
                    <p className="mt-2 text-sm">
                      {t.status === "non_fiable" ? (
                        <span className="font-semibold text-danger">Ne pas utiliser&nbsp;: revérifier.</span>
                      ) : t.last ? (
                        <>
                          Vérifié le {fmtDateTime(t.last.at)} · <strong>{fmt(t.last.measured)}</strong>
                          <br />
                          <span className="text-muted">
                            {t.daysLeft !== null && t.daysLeft < 0
                              ? `En retard de ${pluriel(-t.daysLeft, "jour")}`
                              : `Prochaine : ${frDay(t.dueOn!)}`}
                          </span>
                        </>
                      ) : (
                        <span className="font-semibold text-danger">Jamais vérifié</span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {canRecord && (
                      <CheckButton
                        thermometer={{ id: t.id, name: t.name }}
                        preparers={preparers}
                        me={me}
                        primary={t.status !== "a_jour"}
                      />
                    )}
                    {canManage && <RetireButton id={t.id} name={t.name} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <Card>
              <CardTitle hint={undefined}>Ajouter un thermomètre</CardTitle>
              <AddThermometerForm establishmentId={est.id} />
              {retired.length > 0 && (
                <details className="mt-4 border-t border-border pt-2" data-thermo-retires>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted">
                    Thermomètres retirés ({retired.length})
                  </summary>
                  <ul className="divide-y divide-border">
                    {retired.map((t) => (
                      <li key={t.id} className="flex items-center justify-between gap-3 py-1 text-sm">
                        <span className="min-w-0 wrap-anywhere">
                          {t.name}
                          <span className="block text-xs text-muted">Retiré le {fmtDateTime(t.archivedAt!)}</span>
                        </span>
                        <RestoreButton id={t.id} name={t.name} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          )}
          <Card className="min-w-0">
            <CardTitle hint={`12 derniers mois · une vérification tous les ${THERMO_EVERY_DAYS} jours au plus`}>
              Registre des vérifications
            </CardTitle>
            {!checks.length ? (
              <EmptyState title="Aucune vérification ces 12 derniers mois">La prochaine apparaîtra ici.</EmptyState>
            ) : (
              <ul className="divide-y divide-border" data-thermo-register>
                {checks.map((c) => (
                  <li
                    key={c.id}
                    className={`flex flex-wrap items-start gap-3 py-3 ${c.cancelledAt ? "ligne-annulee" : ""}`}
                  >
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-medium">
                        {c.thermometer}{" "}
                        <Badge tone={c.conform ? "success" : "danger"} className="ml-1">
                          {c.conform ? "Fiable" : "Non fiable"}
                        </Badge>
                      </p>
                      <p className="text-xs text-muted">
                        {fmtDateTime(c.checkedAt)} · eau glacée&nbsp;:{" "}
                        <strong className="text-fg">{fmt(c.measured)}</strong> (écart {fmt(c.deviation)}) · {c.by}
                      </p>
                      {c.action && (
                        <p className="text-xs">
                          Action&nbsp;: {thermoActionLabel(c.action)}
                          {c.comment && ` · ${c.comment}`}
                        </p>
                      )}
                      {c.cancelledAt && <p className="text-xs text-danger">Annulée&nbsp;: {c.cancelReason}</p>}
                    </div>
                    {!c.cancelledAt && canManage && (
                      <CancelForm
                        id={c.id}
                        action={cancelThermometerCheckAction}
                        quoi={`${c.thermometer}, ${fmtDateTime(c.checkedAt)}`}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-xs text-muted">
              Contrôle de routine, pas un étalonnage de laboratoire. Écart de plus de {THERMO_TOLERANCE} °C&nbsp;:
              inscrit aux actions correctives.
            </p>
          </Card>
        </div>
      )}
    </>
  );
}

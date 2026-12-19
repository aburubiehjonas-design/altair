import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CONTROL_ORIGIN_LABEL,
  DEFAULT_PRICE_RISE,
  fmtThreshold,
  type PurchaseControl,
  type PurchaseControlRow,
} from "@/lib/finance";
import { getPurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { savePurchaseControlAction } from "../actions";

export const metadata: Metadata = { title: "Réglages Achats" };

function Effective({ c, testId }: { c: PurchaseControl; testId: string }) {
  return (
    <ul className="mb-5 flex flex-col gap-x-8 gap-y-1 text-sm sm:flex-row sm:flex-wrap" data-purchase-control={testId}>
      <li>
        Seuil de hausse : <span className="num font-medium">{fmtThreshold(c.riseThresholdPct)} %</span>{" "}
        <span className="text-xs text-muted" data-origin="riseThresholdPct">
          ({CONTROL_ORIGIN_LABEL[c.origin.riseThresholdPct]})
        </span>
      </li>
      <li>
        Fenêtre : <span className="num font-medium">{c.riseWindowDays} jours</span>{" "}
        <span className="text-xs text-muted">({CONTROL_ORIGIN_LABEL[c.origin.riseWindowDays]})</span>
      </li>
      <li>
        Tolérance de réception :{" "}
        <span className="num font-medium">
          {c.receptionTolerancePct === null ? "0 %" : `${fmtThreshold(c.receptionTolerancePct)} %`}
        </span>{" "}
        <span className="text-xs text-muted">({CONTROL_ORIGIN_LABEL[c.origin.receptionTolerancePct]})</span>
      </li>
    </ul>
  );
}

function Fields({ prefix, own, inherited }: { prefix: string; own: PurchaseControlRow | null; inherited: string }) {
  const v = (x: string | number | null | undefined) =>
    x === null || x === undefined ? "" : String(x).replace(".", ",");
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div>
        <Label htmlFor={`${prefix}-riseThresholdPct`}>Seuil de hausse (%)</Label>
        <Input
          id={`${prefix}-riseThresholdPct`}
          name="riseThresholdPct"
          inputMode="decimal"
          placeholder={inherited}
          defaultValue={v(own?.riseThresholdPct)}
        />
      </div>
      <div>
        <Label htmlFor={`${prefix}-riseWindowDays`}>Fenêtre de mesure (jours)</Label>
        <Input
          id={`${prefix}-riseWindowDays`}
          name="riseWindowDays"
          inputMode="numeric"
          placeholder={inherited}
          defaultValue={v(own?.riseWindowDays)}
        />
      </div>
      <div>
        <Label htmlFor={`${prefix}-receptionTolerancePct`}>Tolérance de réception (%)</Label>
        <Input
          id={`${prefix}-receptionTolerancePct`}
          name="receptionTolerancePct"
          inputMode="decimal"
          placeholder={inherited}
          defaultValue={v(own?.receptionTolerancePct)}
        />
      </div>
    </div>
  );
}

export default async function PurchaseSettingsPage() {
  const s = await requirePage("purchases.view");
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const org = await getPurchaseControl(s.ctx, null);
  const ests = await listEstablishments(s.ctx);
  const perEst = await Promise.all(ests.map(async (r) => ({ e: r.e, c: await getPurchaseControl(s.ctx, r.e.id) })));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Réglages Achats"
        description={`Un seul réglage pour les alertes de hausse, la mercuriale, l'historique des prix et le contrôle des réceptions. Par défaut (cahier des charges) : hausse de plus de ${DEFAULT_PRICE_RISE.pct} % sur ${DEFAULT_PRICE_RISE.windowDays} jours, tolérance de réception nulle (tout écart est signalé). Laissez un champ vide pour hériter.`}
      />
      <div className="space-y-6">
        <Card>
          <CardTitle hint="S'applique à tous les établissements, sauf réglage propre">Organisation</CardTitle>
          <Effective c={org.effective} testId="organisation" />
          {canManage && s.ctx.establishmentIds === null ? (
            <ActionForm
              action={savePurchaseControlAction}
              submit="Enregistrer les seuils"
              hidden={{ establishmentId: "" }}
            >
              <Fields prefix="pc" own={org.own} inherited="défaut du cahier des charges" />
            </ActionForm>
          ) : (
            <p className="text-xs text-muted">
              Réglage de l&apos;organisation modifiable par la direction (accès à tous les établissements).
            </p>
          )}
        </Card>
        {perEst.map(({ e, c }) => (
          <Card key={e.id}>
            <CardTitle hint="Surcharge facultative, champ par champ">{e.name}</CardTitle>
            <Effective c={c.effective} testId={e.id} />
            {canManage && (
              <ActionForm
                action={savePurchaseControlAction}
                submit="Enregistrer pour cet établissement"
                hidden={{ establishmentId: e.id }}
              >
                <Fields prefix={`pc-${e.id}`} own={c.own} inherited="valeur de l'organisation" />
              </ActionForm>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}

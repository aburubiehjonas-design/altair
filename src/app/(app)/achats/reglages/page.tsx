import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CONTROL_ORIGIN_LABEL,
  DEFAULT_PRICE_RISE,
  fmtThreshold,
  resolvePurchaseControl,
  type PurchaseControl,
  type PurchaseControlRow,
} from "@/lib/finance";
import { getPurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { loadScope } from "../../scope-data";
import { LongList } from "@/components/ui/long-list";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ActionForm } from "@/components/ui/action-form";
import { SettingsSummary } from "@/components/ui/settings-list";
import { Card, CardTitle, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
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
        Prix comparés sur : <span className="num font-medium">{c.riseWindowDays} jours</span>{" "}
        <span className="text-xs text-muted">({CONTROL_ORIGIN_LABEL[c.origin.riseWindowDays]})</span>
      </li>
      <li>
        Tolérance de réception :{" "}
        <span className="num font-medium">
          {c.receptionTolerancePct === null ? "0 %" : `${fmtThreshold(c.receptionTolerancePct)} %`}
        </span>{" "}
        <span className="text-xs text-muted">({CONTROL_ORIGIN_LABEL[c.origin.receptionTolerancePct]})</span>
      </li>
      <li>
        Tolérance d&apos;écart de prix :{" "}
        <span className="num font-medium" data-price-tolerance>
          {c.priceTolerancePct === null ? "0 %" : `${fmtThreshold(c.priceTolerancePct)} %`}
        </span>{" "}
        <span className="text-xs text-muted">({CONTROL_ORIGIN_LABEL[c.origin.priceTolerancePct]})</span>
      </li>
      <li>
        Sans numéro client :{" "}
        <span className="font-medium" data-require-customer-ref>
          {c.requireCustomerRef ? "envoi bloqué" : "envoi possible, avec avertissement"}
        </span>{" "}
        <span className="text-xs text-muted">({CONTROL_ORIGIN_LABEL[c.origin.requireCustomerRef]})</span>
      </li>
    </ul>
  );
}

/** `base` : ce qui s'applique si le champ reste vide, écrit dans le champ (C03-161). */
function Fields({ prefix, own, base }: { prefix: string; own: PurchaseControlRow | null; base: PurchaseControl }) {
  const pct = (x: PurchaseControl["receptionTolerancePct"]) => `Si vide : ${x === null ? "0" : fmtThreshold(x)} %`;
  const v = (x: string | number | null | undefined) =>
    x === null || x === undefined ? "" : String(x).replace(".", ",");
  const customerRef = own?.requireCustomerRef === true ? "oui" : own?.requireCustomerRef === false ? "non" : "";
  const lus = champsLus({
    riseThresholdPct: v(own?.riseThresholdPct),
    riseWindowDays: v(own?.riseWindowDays),
    receptionTolerancePct: v(own?.receptionTolerancePct),
    priceTolerancePct: v(own?.priceTolerancePct),
    requireCustomerRef: customerRef,
  });
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <input type="hidden" name={CHAMPS_LUS} value={lus} />
      <div>
        <Label
          htmlFor={`${prefix}-riseThresholdPct`}
          aide="ALTAIR vous prévient quand un prix monte de plus que ce pourcentage. Avec 10, une farine qui passe de 1,00 € à 1,15 € est signalée."
        >
          Seuil de hausse (%)
        </Label>
        <Input
          id={`${prefix}-riseThresholdPct`}
          name="riseThresholdPct"
          inputMode="decimal"
          placeholder={pct(base.riseThresholdPct)}
          defaultValue={v(own?.riseThresholdPct)}
        />
      </div>
      <div>
        <Label
          htmlFor={`${prefix}-riseWindowDays`}
          aide="ALTAIR regarde les prix payés sur ce nombre de jours pour repérer une hausse."
        >
          Prix comparés sur (jours)
        </Label>
        <Input
          id={`${prefix}-riseWindowDays`}
          name="riseWindowDays"
          inputMode="numeric"
          placeholder={`Si vide : ${base.riseWindowDays} jours`}
          defaultValue={v(own?.riseWindowDays)}
        />
      </div>
      <div>
        <Label
          htmlFor={`${prefix}-receptionTolerancePct`}
          aide="L'écart accepté entre la quantité commandée et la quantité reçue, sans alerte. Utile pour la viande ou les légumes au poids. Vide ou 0 : tout écart est signalé."
        >
          Tolérance de réception (%)
        </Label>
        <Input
          id={`${prefix}-receptionTolerancePct`}
          name="receptionTolerancePct"
          inputMode="decimal"
          placeholder={pct(base.receptionTolerancePct)}
          defaultValue={v(own?.receptionTolerancePct)}
        />
      </div>
      <div>
        <Label
          htmlFor={`${prefix}-priceTolerancePct`}
          aide="L'écart accepté entre le prix prévu et le prix facturé, sans alerte. Vide ou 0 : tout écart est signalé."
        >
          Tolérance d&apos;écart de prix (%)
        </Label>
        <Input
          id={`${prefix}-priceTolerancePct`}
          name="priceTolerancePct"
          inputMode="decimal"
          placeholder={pct(base.priceTolerancePct)}
          defaultValue={v(own?.priceTolerancePct)}
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}-requireCustomerRef`}>Commande sans numéro client</Label>
        <Select id={`${prefix}-requireCustomerRef`} name="requireCustomerRef" defaultValue={customerRef}>
          <option value="">
            {base.requireCustomerRef ? "Non choisi : envoi bloqué" : "Non choisi : envoi possible, avec avertissement"}
          </option>
          <option value="non">Envoyer quand même, avec un avertissement</option>
          <option value="oui">Bloquer l&apos;envoi tant que le numéro manque</option>
        </Select>
      </div>
    </div>
  );
}

/** Ce que le restaurant a réglé lui-même, en une ligne (« Réglages propres : hausse 7,5 %, 60 jours »). */
function resumePropre(own: PurchaseControlRow): string {
  const mots = [
    own.riseThresholdPct != null && `hausse ${fmtThreshold(own.riseThresholdPct)} %`,
    own.riseWindowDays != null && `${own.riseWindowDays} jours`,
    own.receptionTolerancePct != null && `réception ${fmtThreshold(own.receptionTolerancePct)} %`,
    own.priceTolerancePct != null && `écart de prix ${fmtThreshold(own.priceTolerancePct)} %`,
    own.requireCustomerRef != null &&
      (own.requireCustomerRef ? "envoi bloqué sans numéro" : "envoi sans numéro permis"),
  ].filter(Boolean);
  return `Réglages propres : ${mots.join(", ")}`;
}

const hasOwn = (own: PurchaseControlRow | null) => !!own && Object.values(own).some((v) => v !== null);

/**
 * Chaque établissement a ses propres réglages (Jonas, 19/12) : la page montre l'établissement choisi (bouton
 * « Restaurant » ou « ?e= »). Le bloc « Tous les établissements » (niveau organisation, hérité par chacun) n'apparaît
 * qu'au gérant du groupe : accès à tous les établissements, au moins deux établissements, vue « tous » choisie.
 * Le service refuse de son côté ce niveau à un compte limité à certains établissements.
 */
export default async function PurchaseSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const scope = await loadScope(s.ctx, await searchParams);
  const groupManager = s.ctx.establishmentIds === null && scope.establishments.length > 1;
  const showGroup = groupManager && scope.selection === "all";
  const shown = scope.establishments.filter((e) => scope.selection === "all" || e.id === scope.selection);
  const org = showGroup ? await getPurchaseControl(s.ctx, null) : null;
  const perEst = await Promise.all(shown.map(async (e) => ({ e, c: await getPurchaseControl(s.ctx, e.id) })));
  const formulaire = ({ e, c }: (typeof perEst)[number]) => (
    <ActionForm
      action={savePurchaseControlAction}
      submit="Enregistrer pour cet établissement"
      hidden={{ establishmentId: e.id }}
    >
      <Fields prefix={`pc-${e.id}`} own={c.own} base={resolvePurchaseControl(c.organization, null)} />
    </ActionForm>
  );
  const bloc = (x: (typeof perEst)[number]) => (
    <>
      <CardTitle hint={hasOwn(x.c.own) ? "Réglages propres à cet établissement" : "Aucun réglage propre"}>
        {x.e.name}
      </CardTitle>
      <Effective c={x.c.effective} testId={x.e.id} />
      {canManage && <PhoneFold label="Modifier ces réglages">{formulaire(x)}</PhoneFold>}
    </>
  );
  // Plusieurs restaurants : les cinq lignes et le formulaire se répétaient pour chacun (C03-261). Une ligne à toucher,
  // tout s'ouvre dessous et reste ouvert après l'enregistrement, avec son message (C07-150).
  const ligne = (x: (typeof perEst)[number]) => {
    const propre = hasOwn(x.c.own);
    return (
      <details className="group -mx-4" data-purchase-control-row={propre ? "propre" : "suit"}>
        <SettingsSummary
          label={x.e.name}
          hint={propre ? resumePropre(x.c.own!) : org ? "Suit « Tous les établissements »" : "Aucun réglage propre"}
        />
        <div className="px-4 pb-4 pt-2">
          <Effective c={x.c.effective} testId={x.e.id} />
          {canManage && formulaire(x)}
        </div>
      </details>
    );
  };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Réglages Achats"
        description={`Alertes de hausse, mercuriale, historique des prix et contrôle des réceptions, réglés pour chaque établissement. Par défaut : hausse de plus de ${DEFAULT_PRICE_RISE.pct} % sur ${DEFAULT_PRICE_RISE.windowDays} jours, tolérance de réception et d'écart de prix nulles (tout écart est signalé), envoi possible sans numéro client. Laissez un champ vide pour garder la valeur par défaut.`}
      />
      <div className="space-y-6">
        {org && (
          <Card>
            <CardTitle hint="Réservé au gérant du groupe : s'applique à chaque établissement, sauf réglage propre">
              Tous les établissements
            </CardTitle>
            <Effective c={org.effective} testId="organisation" />
            {canManage && (
              <PhoneFold label="Modifier ces réglages">
                <ActionForm
                  action={savePurchaseControlAction}
                  submit="Enregistrer les seuils"
                  hidden={{ establishmentId: "" }}
                >
                  <Fields prefix="pc" own={org.own} base={resolvePurchaseControl(null, null)} />
                </ActionForm>
              </PhoneFold>
            )}
          </Card>
        )}
        {perEst.length > 1 ? (
          // Grand groupe : une carte par restaurant, 63 à la suite. Une seule carte, avec recherche (C07-128).
          <Card>
            <LongList
              placeholder="Chercher un restaurant"
              empty="Aucun restaurant ne correspond."
              filterClassName="mb-1"
              rows={perEst.map((x) => ({
                id: x.e.id,
                search: x.e.name,
                node: ligne(x),
              }))}
            />
          </Card>
        ) : (
          perEst.map((x) => <Card key={x.e.id}>{bloc(x)}</Card>)
        )}
      </div>
    </>
  );
}

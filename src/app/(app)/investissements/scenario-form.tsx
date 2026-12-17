"use client";
import { useActionState, useMemo, useState } from "react";
import { SCENARIO_KINDS, VERDICT_LABEL, simulate, type Simulation } from "@/lib/investments/rules";
import { IDLE } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { DATA_STATUS_LABEL, type DataStatus } from "@/lib/finance/data-status";
import type { EstablishmentBaseline } from "@/lib/services/finance/investments";
import { saveScenarioAction } from "./actions";
import { VERDICT_TONE, eur, fr } from "./ui";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export interface ScenarioFormValue {
  name: string;
  kind: string;
  establishmentId: string;
  price: string;
  fees: string;
  works: string;
  workingCapital: string;
  equity: string;
  loanRatePct: string;
  loanYears: string;
  revenueHt: string;
  ebe: string;
  adjustments: string;
  ownerPay: string;
  maintenanceCapex: string;
  notes: string;
}

const frDate = (d: string) => d.split("-").reverse().join("/");
const area = "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm";
const clean = (v: string) => v.replace(/[\s  €%]/g, "").replace(",", ".");
const ok = (v: string, signed = false) =>
  v === "" || new RegExp(`^${signed ? "-?" : ""}\\d{1,10}(\\.\\d{1,3})?$`).test(v);

/** Formulaire de simulation : les résultats se recalculent à chaque saisie, avec le même moteur que le serveur. */
export function ScenarioForm({
  id,
  initial,
  establishments,
  baselines = {},
}: {
  id: string | null;
  initial: ScenarioFormValue;
  establishments: { id: string; name: string }[];
  baselines?: Record<string, EstablishmentBaseline>;
}) {
  const [v, setV] = useState(initial);
  const [state, action, pending] = useActionState(saveScenarioAction, IDLE);
  const actionSubmit = useKeptSubmit(state, action);
  const set = (k: keyof ScenarioFormValue) => (e: { target: { value: string } }) =>
    setV((o) => ({ ...o, [k]: e.target.value }));
  const sim = useMemo<Simulation | null>(() => {
    const c = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) as Record<
      keyof ScenarioFormValue,
      string
    >;
    const money = [
      "price",
      "fees",
      "works",
      "workingCapital",
      "equity",
      "revenueHt",
      "ownerPay",
      "maintenanceCapex",
    ] as const;
    if (money.some((k) => !ok(c[k])) || !ok(c.ebe, true) || !ok(c.adjustments, true) || !ok(c.loanRatePct)) return null;
    const years = Number(c.loanYears);
    if (!Number.isInteger(years) || years < 1 || years > 30) return null;
    try {
      return simulate({
        price: c.price,
        fees: c.fees,
        works: c.works,
        workingCapital: c.workingCapital,
        equity: c.equity,
        loanRatePct: c.loanRatePct || "0",
        loanYears: years,
        revenueHt: c.revenueHt || null,
        ebe: c.ebe || null,
        adjustments: c.adjustments,
        ownerPay: c.ownerPay,
        maintenanceCapex: c.maintenanceCapex,
      });
    } catch {
      return null;
    }
  }, [v]);
  const field = (k: keyof ScenarioFormValue, label: string, hint?: string, mode: "decimal" | "numeric" = "decimal") => (
    <div>
      <Label htmlFor={`s-${k}`}>{label}</Label>
      <Input id={`s-${k}`} inputMode={mode} value={v[k]} onChange={set(k)} />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
  return (
    <form action={action} onSubmit={actionSubmit} className="grid gap-6 xl:grid-cols-[1fr_360px]">
      <input type="hidden" name="payload" value={JSON.stringify(v)} />
      {id && <input type="hidden" name="id" value={id} />}
      <div className="min-w-0 space-y-6">
        <Card className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="s-name" required>
              Nom de la simulation
            </Label>
            <Input
              id="s-name"
              required
              maxLength={120}
              value={v.name}
              onChange={set("name")}
              placeholder="Ex. Rachat de la brasserie du marché"
            />
          </div>
          <div>
            <Label htmlFor="s-kind">Projet</Label>
            <Select id="s-kind" value={v.kind} onChange={set("kind")}>
              {SCENARIO_KINDS.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="s-est">Établissement concerné</Label>
            <Select id="s-est" value={v.establishmentId} onChange={set("establishmentId")}>
              <option value="">Aucun (nouveau lieu, rachat)</option>
              {establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        </Card>
        <Card>
          <h2 className="mb-3 text-body font-semibold text-fg">Besoin de financement</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("price", "Prix d'achat (€)", "Prix du fonds, des parts ou du projet")}
            {field(
              "fees",
              "Frais d'acquisition (€)",
              "Droits d'enregistrement, avocat, expert-comptable, garanties : montant à demander à vos conseils",
            )}
            {field("works", "Travaux et équipement (€)")}
            {field("workingCapital", "Stock et trésorerie de départ (€)")}
            {field("equity", "Apport personnel (€)")}
          </div>
        </Card>
        <Card>
          <h2 className="mb-3 text-body font-semibold text-fg">Emprunt</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("loanRatePct", "Taux annuel (%)", "Taux proposé par la banque, hors assurance")}
            {field("loanYears", "Durée (années)", undefined, "numeric")}
          </div>
        </Card>
        <Card>
          <h2 className="mb-3 text-body font-semibold text-fg">Rentabilité de l&apos;affaire (par an)</h2>
          {(() => {
            const b = v.establishmentId ? baselines[v.establishmentId] : undefined;
            if (!b) return null;
            const plain = (x: string) => x.replace(/\.0+$|(\.\d*?)0+$/, "$1").replace(".", ",");
            return (
              <div className="mb-4 rounded-xl border border-border bg-surface-2/60 p-4 text-sm" data-baseline>
                <p className="font-medium">
                  Dans ALTAIR, du {frDate(b.from)} au {frDate(b.to)}
                </p>
                <p className="mt-1 text-muted">
                  CA HT : {b.revenueHt ? eur(b.revenueHt) : "Donnée manquante"} · Résultat estimé :{" "}
                  {b.result ? eur(b.result) : "Donnée manquante"} (
                  {DATA_STATUS_LABEL[b.status as DataStatus] ?? b.status})
                </p>
                <p className="mt-1 text-xs text-muted">
                  Estimation de gestion (ventes importées moins charges saisies), pas un EBE comptable : vérifiez avec
                  votre bilan.
                </p>
                {(b.revenueHt || b.result) && (
                  <button
                    type="button"
                    className={buttonClass("secondary", "sm") + " mt-2"}
                    onClick={() =>
                      setV((o) => ({
                        ...o,
                        revenueHt: b.revenueHt ? plain(b.revenueHt) : o.revenueHt,
                        ebe: b.result ? plain(b.result) : o.ebe,
                      }))
                    }
                  >
                    Reprendre ces chiffres
                  </button>
                )}
              </div>
            );
          })()}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("revenueHt", "Chiffre d'affaires HT (€)", "Celui du dernier bilan, ou votre prévision")}
            {field("ebe", "EBE (€)", "Excédent brut d'exploitation du bilan ou de la prévision")}
            {field(
              "adjustments",
              "Retraitements (€, + ou −)",
              "Ex. + salaire du cédant non repris, − loyer plus élevé après la cession",
            )}
            {field("ownerPay", "Votre rémunération (€)", "Ce que vous prélèverez, charges comprises")}
            {field(
              "maintenanceCapex",
              "Renouvellement du matériel (€)",
              "Investissements courants à prévoir chaque année",
            )}
          </div>
          <div className="mt-4">
            <Label htmlFor="s-notes">Notes</Label>
            <textarea id="s-notes" className={area} value={v.notes} onChange={set("notes")} />
          </div>
        </Card>
      </div>
      <div className="min-w-0 space-y-4 xl:sticky xl:top-4 xl:self-start">
        <Card aria-live="polite">
          <p className="mb-3 text-body font-semibold text-fg">Simulation (estimation)</p>
          {sim ? (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Besoin total</dt>
                <dd className="num">{eur(sim.needs)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Emprunt</dt>
                <dd className="num" data-sim-loan={sim.loan}>
                  {eur(sim.loan)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Mensualité</dt>
                <dd className="num font-semibold" data-sim-monthly={sim.monthly}>
                  {eur(sim.monthly)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Disponible pour rembourser</dt>
                <dd className="num shrink-0 whitespace-nowrap text-right">{eur(sim.available)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                <dt className="text-muted">Couverture de la dette</dt>
                <dd className="num text-lg font-semibold" data-sim-dscr={sim.dscr ?? ""}>
                  {sim.dscr ? fr(sim.dscr) : "—"}
                </dd>
              </div>
              <div className="flex justify-end">
                <Badge tone={VERDICT_TONE[sim.verdict]}>{VERDICT_LABEL[sim.verdict]}</Badge>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted">
              Vérifiez les montants (chiffres seulement, ex. 250 000 ou 4,2) et la durée (1 à 30 ans).
            </p>
          )}
        </Card>
        <button
          type="submit"
          disabled={pending}
          className="inline-flex h-11 w-full items-center justify-center rounded-btn bg-accent font-semibold text-white shadow-accent hover:bg-accent-strong px-4 text-sm disabled:opacity-50"
        >
          {pending ? "Enregistrement…" : id ? "Enregistrer" : "Enregistrer la simulation"}
        </button>
        {state.message && <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message} />}
      </div>
    </form>
  );
}

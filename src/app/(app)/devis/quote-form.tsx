"use client";
import { useActionState, useMemo, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { Money, formatEUR } from "@/lib/finance";
import { EVENT_KINDS, QUOTE_VAT_RATES, computeQuote, type QuoteTotals } from "@/lib/quotes/rules";
import { IDLE } from "@/components/ui/action-form";
import { Alert, Card, Input, Label, Select } from "@/components/ui/primitives";
import { saveQuoteAction } from "./actions";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export type Line = { label: string; description: string; quantity: string; unitPriceTtc: string; vatRate: string };
export interface QuoteFormValue {
  establishmentId: string;
  title: string;
  eventKind: string;
  eventDate: string;
  eventTime: string;
  guests: string;
  customerId: string;
  clientName: string;
  clientCompany: string;
  clientEmail: string;
  clientPhone: string;
  clientAddress: string;
  validUntil: string;
  depositPercent: string;
  notes: string;
  terms: string;
  lines: Line[];
}

const area =
  "field-sizing-content min-h-24 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm";
const eur = (v: string) => formatEUR(Money.of(v));
const PRESETS: Line[] = [
  { label: "Menu", description: "Entrée, plat, dessert", quantity: "1", unitPriceTtc: "", vatRate: "10" },
  { label: "Forfait boissons sans alcool", description: "", quantity: "1", unitPriceTtc: "", vatRate: "10" },
  { label: "Forfait vins / apéritif", description: "", quantity: "1", unitPriceTtc: "", vatRate: "20" },
  { label: "Privatisation de la salle", description: "", quantity: "1", unitPriceTtc: "", vatRate: "20" },
];

export function QuoteForm({
  id,
  initial,
  establishments,
  leadId,
}: {
  id: string | null;
  initial: QuoteFormValue;
  establishments: { id: string; name: string }[];
  leadId?: string | null;
}) {
  const [v, setV] = useState(initial);
  const [state, action, pending] = useActionState(saveQuoteAction, IDLE);
  const actionSubmit = useKeptSubmit(state, action);
  const set = <K extends keyof QuoteFormValue>(k: K, x: QuoteFormValue[K]) => setV((o) => ({ ...o, [k]: x }));
  const setLine = (i: number, patch: Partial<Line>) =>
    setV((o) => ({ ...o, lines: o.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const guests = Number(v.guests) || 0;
  const totals = useMemo<QuoteTotals | null>(() => {
    try {
      const ok = v.lines.filter((l) => l.label.trim() && l.quantity.trim() && l.unitPriceTtc.trim());
      return ok.length ? computeQuote(ok, v.depositPercent.trim() || null) : null;
    } catch {
      return null;
    }
  }, [v.lines, v.depositPercent]);
  const payload = JSON.stringify({ ...v, lines: v.lines.filter((l) => l.label.trim() || l.unitPriceTtc.trim()) });

  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />
      {id && <input type="hidden" name="id" value={id} />}
      {!id && leadId && <input type="hidden" name="leadId" value={leadId} />}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-4 text-body font-semibold text-fg">Événement</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="q-title" required>
                Objet
              </Label>
              <Input
                id="q-title"
                required
                maxLength={160}
                value={v.title}
                onChange={(e) => set("title", e.target.value)}
                placeholder="Ex. Dîner d'entreprise, anniversaire 40 ans"
              />
            </div>
            <div>
              <Label htmlFor="q-kind">Type</Label>
              <Select id="q-kind" value={v.eventKind} onChange={(e) => set("eventKind", e.target.value)}>
                {EVENT_KINDS.map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </div>
            {establishments.length > 1 && (
              <div>
                <Label htmlFor="q-est">Établissement</Label>
                <Select id="q-est" value={v.establishmentId} onChange={(e) => set("establishmentId", e.target.value)}>
                  {establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="q-date">Date</Label>
              <Input id="q-date" type="date" value={v.eventDate} onChange={(e) => set("eventDate", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="q-time">Heure</Label>
              <Input id="q-time" type="time" value={v.eventTime} onChange={(e) => set("eventTime", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="q-guests">Personnes</Label>
              <Input
                id="q-guests"
                type="number"
                inputMode="numeric"
                min={1}
                value={v.guests}
                onChange={(e) => set("guests", e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="q-valid" required>
                Valable jusqu&apos;au
              </Label>
              <Input
                id="q-valid"
                type="date"
                required
                value={v.validUntil}
                onChange={(e) => set("validUntil", e.target.value)}
              />
            </div>
          </div>
        </Card>
        <Card className="min-w-0">
          <h2 className="mb-4 text-body font-semibold text-fg">Client</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="q-cname" required>
                Nom et prénom
              </Label>
              <Input
                id="q-cname"
                required
                maxLength={120}
                value={v.clientName}
                onChange={(e) => set("clientName", e.target.value)}
                autoComplete="off"
              />
            </div>
            <div>
              <Label htmlFor="q-ccomp">Société</Label>
              <Input
                id="q-ccomp"
                maxLength={120}
                value={v.clientCompany}
                onChange={(e) => set("clientCompany", e.target.value)}
                autoComplete="off"
              />
            </div>
            <div>
              <Label htmlFor="q-cmail">E-mail</Label>
              <Input
                id="q-cmail"
                type="email"
                maxLength={200}
                value={v.clientEmail}
                onChange={(e) => set("clientEmail", e.target.value)}
                autoComplete="off"
              />
            </div>
            <div>
              <Label htmlFor="q-cphone">Téléphone</Label>
              <Input
                id="q-cphone"
                type="tel"
                inputMode="tel"
                maxLength={30}
                value={v.clientPhone}
                onChange={(e) => set("clientPhone", e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="q-caddr">Adresse de facturation</Label>
              <Input
                id="q-caddr"
                maxLength={300}
                value={v.clientAddress}
                onChange={(e) => set("clientAddress", e.target.value)}
                autoComplete="off"
              />
            </div>
          </div>
        </Card>
      </div>

      <Card className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-body font-semibold text-fg">
            Lignes <span className="text-sm font-normal text-muted">(prix TTC)</span>
          </h2>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="h-11 rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs font-semibold lg:h-8"
                onClick={() =>
                  setV((o) => ({
                    ...o,
                    lines: [
                      ...o.lines.filter((l) => l.label.trim() || l.unitPriceTtc.trim()),
                      { ...p, quantity: guests && p.label !== "Privatisation de la salle" ? String(guests) : "1" },
                    ],
                  }))
                }
              >
                + {p.label}
              </button>
            ))}
          </div>
        </div>
        <ul className="space-y-3">
          {v.lines.map((l, i) => {
            const lineTotal = (() => {
              try {
                return l.quantity && l.unitPriceTtc ? computeQuote([l], null).ttc : null;
              } catch {
                return null;
              }
            })();
            return (
              <li key={i} className="rounded-xl border border-border bg-surface-2/60 p-3 sm:p-4" data-quote-line={i}>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_120px_120px_150px_auto]">
                  <div className="col-span-2 sm:col-span-1">
                    <Label htmlFor={`l-${i}-label`}>Désignation</Label>
                    <Input
                      id={`l-${i}-label`}
                      maxLength={160}
                      value={l.label}
                      onChange={(e) => setLine(i, { label: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`l-${i}-qty`}>Quantité</Label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Moins"
                        className="grid h-11 w-9 shrink-0 place-items-center rounded-btn border border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg lg:h-9"
                        onClick={() =>
                          setLine(i, { quantity: String(Math.max(1, (Number(l.quantity.replace(",", ".")) || 1) - 1)) })
                        }
                      >
                        <Minus className="h-4 w-4" aria-hidden />
                      </button>
                      <Input
                        id={`l-${i}-qty`}
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(e) => setLine(i, { quantity: e.target.value })}
                        className="text-center"
                      />
                      <button
                        type="button"
                        aria-label="Plus"
                        className="grid h-11 w-9 shrink-0 place-items-center rounded-btn border border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg lg:h-9"
                        onClick={() =>
                          setLine(i, { quantity: String((Number(l.quantity.replace(",", ".")) || 0) + 1) })
                        }
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                  </div>
                  <div>
                    <Label htmlFor={`l-${i}-price`}>Prix unitaire TTC</Label>
                    <Input
                      id={`l-${i}-price`}
                      inputMode="decimal"
                      value={l.unitPriceTtc}
                      onChange={(e) => setLine(i, { unitPriceTtc: e.target.value })}
                      placeholder="45,00"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`l-${i}-vat`}>TVA</Label>
                    <Select
                      id={`l-${i}-vat`}
                      value={l.vatRate}
                      onChange={(e) => setLine(i, { vatRate: e.target.value })}
                    >
                      {QUOTE_VAT_RATES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.value.replace(".", ",")} %
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex items-end justify-between gap-2 sm:justify-end">
                    <span className="num flex h-11 items-center text-sm font-semibold lg:h-10">
                      {lineTotal ? eur(lineTotal) : "—"}
                    </span>
                    <button
                      type="button"
                      aria-label="Supprimer la ligne"
                      disabled={v.lines.length === 1}
                      className="grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface text-danger shadow-xs hover:border-danger/40 hover:bg-danger/8 disabled:cursor-not-allowed disabled:text-muted disabled:opacity-40 lg:h-10 lg:w-10"
                      onClick={() => setV((o) => ({ ...o, lines: o.lines.filter((_, j) => j !== i) }))}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                  <div className="col-span-2 sm:col-span-5">
                    <Input
                      aria-label="Description de la ligne"
                      maxLength={500}
                      value={l.description}
                      onChange={(e) => setLine(i, { description: e.target.value })}
                      placeholder="Détail (facultatif) : composition du menu, horaires…"
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          className="mt-3 h-11 rounded-btn border border-dashed border-border-strong px-4 text-sm font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-9"
          onClick={() =>
            setV((o) => ({
              ...o,
              lines: [...o.lines, { label: "", description: "", quantity: "1", unitPriceTtc: "", vatRate: "10" }],
            }))
          }
        >
          + Ajouter une ligne
        </button>
        <p className="mt-2 text-xs text-muted">
          TVA : 10 % pour les repas et boissons sans alcool consommés sur place, 20 % pour l&apos;alcool, la location de
          salle et l&apos;animation. À confirmer avec votre comptable.
        </p>
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-4 text-body font-semibold text-fg">Acompte et conditions</h2>
          <div className="grid gap-3">
            <div className="max-w-48">
              <Label htmlFor="q-dep">Acompte (%)</Label>
              <Input
                id="q-dep"
                inputMode="decimal"
                value={v.depositPercent}
                onChange={(e) => set("depositPercent", e.target.value)}
                placeholder="30"
              />
            </div>
            <div>
              <Label htmlFor="q-notes">Précisions pour le client</Label>
              <textarea
                id="q-notes"
                maxLength={2000}
                value={v.notes}
                onChange={(e) => set("notes", e.target.value)}
                className={area}
                placeholder="Déroulé, allergies signalées, mise en place…"
              />
            </div>
            <div>
              <Label htmlFor="q-terms">Conditions</Label>
              <textarea
                id="q-terms"
                maxLength={3000}
                value={v.terms}
                onChange={(e) => set("terms", e.target.value)}
                className={area}
              />
            </div>
          </div>
        </Card>
        <Card className="min-w-0">
          <h2 className="mb-4 text-body font-semibold text-fg">Total</h2>
          {totals ? (
            <dl className="space-y-1 text-sm" data-quote-total={totals.ttc}>
              {totals.byRate.map((r) => (
                <div key={r.rate} className="flex justify-between text-muted">
                  <dt>
                    TVA {r.rate.replace(".", ",")} % sur {eur(r.ht)} HT
                  </dt>
                  <dd className="num">{eur(r.vat)}</dd>
                </div>
              ))}
              <div className="flex justify-between">
                <dt>Total HT</dt>
                <dd className="num">{eur(totals.ht)}</dd>
              </div>
              <div className="flex justify-between text-lg font-semibold">
                <dt>Total TTC</dt>
                <dd className="num">{eur(totals.ttc)}</dd>
              </div>
              {guests > 0 && (
                <div className="flex justify-between text-muted">
                  <dt>Par personne</dt>
                  <dd className="num">{eur(Money.of(totals.ttc).div(guests).round().toFixed())}</dd>
                </div>
              )}
              {!Money.of(totals.deposit).isZero() && (
                <div className="flex justify-between">
                  <dt>Acompte</dt>
                  <dd className="num">{eur(totals.deposit)}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-sm text-muted">Complétez une ligne (désignation, quantité, prix) pour voir le total.</p>
          )}
          <div className="mt-4 space-y-2">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-11 w-full items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? "Enregistrement…" : id ? "Enregistrer le devis" : "Créer le devis"}
            </button>
            <div aria-live="polite">
              {state.status === "error" && state.message && <Alert tone="danger" title={state.message} />}
            </div>
          </div>
        </Card>
      </div>
    </form>
  );
}

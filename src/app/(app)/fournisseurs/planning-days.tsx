"use client";
/**
 * Planning fournisseurs à cocher (v0.351, Jonas 12/12/2026) : les 7 cases d'un fournisseur, cochées = jour de livraison.
 * Chaque clic est enregistré tout de suite (une seule écriture à la fois par fournisseur) ; en cas de refus, la case revient
 * à l'état enregistré et la raison s'affiche. « Cde » marque le jour où il faut commander (délai du fournisseur).
 * v0.369 (Jonas 12/12/2026) : le délai (J+1…), l'heure limite et le franco se changent aussi dans la ligne, enregistrés tout de
 * suite sur la fiche du fournisseur ; les « Cde » suivent le nouveau délai.
 * v0.429 (Jonas 13/12/2026) : le « Cas particulier » s'écrit directement dans la case (Entrée ou clic ailleurs enregistre,
 * Échap annule), sans passer par la fiche. Le franco se choisit en € HT, en bouteilles ou en litres.
 */
import { deNom } from "@/lib/format/lieu";
import { useState, useTransition } from "react";
import { Check, Truck } from "lucide-react";
import { WEEKDAYS, normalizeDays, orderWeekdays } from "@/lib/purchasing/order-day";
import { cn } from "@/components/ui/cn";
import { savePlanningTermsAction, toggleDeliveryDayAction } from "./actions";
import {
  FRANCO_UNITS,
  FRANCO_UNIT_LABELS,
  francoAmount,
  francoOf,
  type Franco,
  type FrancoUnit,
} from "@/lib/purchasing/franco";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";

/** « 200.0000 » → « 200 », « 150.5000 » → « 150,50 » (saisie française, sans flottant). */
const francoText = (v: string | null) => {
  if (!v) return "";
  const [int, dec = ""] = v.split(".");
  const d = dec.replace(/0+$/, "");
  return d ? `${int},${d.padEnd(2, "0").slice(0, 2)}` : int!;
};
const LEADS = [0, 1, 2, 3, 4, 5, 6, 7];
/** Heures limites proposées : toutes les 30 minutes de 5 h à 23 h 30. */
const CUTOFFS = Array.from(
  { length: 38 },
  (_, i) => `${String(5 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);
const hourLabel = (h: string) =>
  h
    .replace(/^0/, "")
    .replace(":", " h ")
    .replace(/ h 00$/, " h");
const leadLabel = (n: number) => (n === 0 ? "Jour même" : `J+${n}`);

export function PlanningRowCells({
  supplierId,
  supplierName,
  initialDays,
  initialLeadTimeDays,
  initialCutoff,
  initialFranco,
  orderNote,
  todayW,
  canEdit,
}: {
  supplierId: string;
  supplierName: string;
  initialDays: number[];
  initialLeadTimeDays: number | null;
  initialCutoff: string | null;
  initialFranco: Franco | null;
  orderNote: string | null;
  todayW: number;
  canEdit: boolean;
}) {
  const [days, setDays] = useState<number[]>(normalizeDays(initialDays));
  const [leadTimeDays, setLead] = useState<number | null>(initialLeadTimeDays);
  const [cutoff, setCutoff] = useState<string | null>(initialCutoff);
  const [savedCutoff, setSavedCutoff] = useState<string | null>(initialCutoff);
  const [franco, setFranco] = useState<string>(francoText(initialFranco?.min ?? null));
  const [savedFranco, setSavedFranco] = useState<string>(francoText(initialFranco?.min ?? null));
  const [unit, setUnit] = useState<FrancoUnit>(initialFranco?.unit ?? "eur");
  const [savedUnit, setSavedUnit] = useState<FrancoUnit>(initialFranco?.unit ?? "eur");
  const [note, setNote] = useState<string>(orderNote ?? "");
  const [savedNote, setSavedNote] = useState<string>(orderNote ?? "");
  const [error, setError] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [termsPending, startTerms] = useTransition();
  const lead = Math.max(0, leadTimeDays ?? 1);

  const saveTerm = (
    field: "minOrderHt" | "leadTimeDays" | "orderCutoff" | "orderNote",
    value: string,
    rollback: () => void,
    francoUnit?: FrancoUnit,
  ) => {
    setTermsError(null);
    setSaved(null);
    startTerms(async () => {
      const r = await envoiSansCoupure(savePlanningTermsAction(supplierId, field, value, francoUnit), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (!r.ok) {
        rollback();
        setTermsError(r.error);
        return;
      }
      setLead(r.leadTimeDays);
      setCutoff(r.orderCutoff);
      setSavedCutoff(r.orderCutoff);
      const fr = francoOf(r),
        f = francoText(fr?.min ?? null);
      setFranco(f);
      setSavedFranco(f);
      if (fr) {
        setUnit(fr.unit);
        setSavedUnit(fr.unit);
      } else if (field === "minOrderHt" && francoUnit) setSavedUnit(francoUnit);
      setNote(r.orderNote ?? "");
      setSavedNote(r.orderNote ?? "");
      setSaved(field);
    });
  };
  const all = !days.length;
  const orders = new Set(orderWeekdays({ deliveryDays: days, cutoff, leadTimeDays }));

  const toggle = (day: number, on: boolean) => {
    const saved = days;
    setError(null);
    setDays(
      on
        ? normalizeDays([...(all ? [1, 2, 3, 4, 5, 6, 7] : days), day])
        : (all ? [1, 2, 3, 4, 5, 6, 7] : days).filter((d) => d !== day),
    );
    start(async () => {
      const r = await envoiSansCoupure(toggleDeliveryDayAction(supplierId, day, on), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (r.ok) setDays(r.days);
      else {
        setDays(saved);
        setError(r.error);
      }
    });
  };

  const prevLead = leadTimeDays,
    prevFranco = savedFranco,
    prevNote = savedNote,
    prevUnit = savedUnit;
  const field =
    "h-9 rounded-lg border border-border bg-surface px-2 text-sm font-medium shadow-xs focus:border-accent focus:outline-none disabled:opacity-60";
  return (
    <>
      <td className="num whitespace-nowrap px-3 py-2 font-medium">
        {canEdit ? (
          <span className="flex items-center gap-1.5">
            <select
              className={cn(field, "w-26")}
              value={lead}
              disabled={termsPending}
              aria-label={`Délai de livraison ${deNom(supplierName)}`}
              data-planning-lead
              title="Délai entre la commande et la livraison"
              onChange={(e) => {
                const v = e.target.value;
                setLead(Number(v));
                saveTerm("leadTimeDays", v, () => setLead(prevLead));
              }}
            >
              {(LEADS.includes(lead) ? LEADS : [...LEADS, lead]).map((n) => (
                <option key={n} value={n}>
                  {leadLabel(n)}
                </option>
              ))}
            </select>
            <select
              className={cn(field, "w-26")}
              value={cutoff ?? ""}
              disabled={termsPending}
              aria-label={`Heure limite de commande chez ${supplierName}`}
              data-planning-cutoff
              title="Heure limite de commande (commander avant)"
              onChange={(e) => {
                const v = e.target.value;
                setCutoff(v || null);
                saveTerm("orderCutoff", v, () => setCutoff(savedCutoff));
              }}
            >
              <option value="">Sans</option>
              {(cutoff && !CUTOFFS.includes(cutoff) ? [...CUTOFFS, cutoff].sort() : CUTOFFS).map((h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </select>
          </span>
        ) : (
          rhythmText(leadTimeDays, cutoff)
        )}
        {termsError ? (
          <span role="alert" className="mt-0.5 block max-w-56 whitespace-normal text-xs font-semibold text-danger">
            {termsError}
          </span>
        ) : saved && saved !== "minOrderHt" && saved !== "orderNote" ? (
          <span role="status" className="mt-0.5 block text-xs text-success" data-planning-saved>
            Enregistré
          </span>
        ) : null}
      </td>
      <td className="num whitespace-nowrap px-3 py-2">
        {canEdit ? (
          <span className="flex items-center gap-1">
            <input
              inputMode="decimal"
              className={cn(field, "w-24 text-right")}
              value={franco}
              placeholder="Sans"
              disabled={termsPending}
              aria-label={`Franco ${deNom(supplierName)} en euros HT`}
              data-planning-franco
              title="Minimum de commande HT (vide : sans franco)"
              onChange={(e) => setFranco(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              onBlur={() => {
                if (franco.trim() !== prevFranco) saveTerm("minOrderHt", franco, () => setFranco(prevFranco), unit);
              }}
            />
            {/* Unité du franco (v0.429) : euros HT, bouteilles ou litres ; vérifiée au panier dans cette unité. */}
            <select
              className={cn(field, "w-34")}
              value={unit}
              disabled={termsPending}
              aria-label={`Unité du franco ${deNom(supplierName)}`}
              data-planning-franco-unit
              title="Franco en euros HT, en bouteilles ou en litres"
              onChange={(e) => {
                const u = e.target.value as FrancoUnit;
                setUnit(u);
                if (franco.trim()) saveTerm("minOrderHt", franco, () => setUnit(prevUnit), u);
              }}
            >
              {FRANCO_UNITS.map((u) => (
                <option key={u} value={u}>
                  {FRANCO_UNIT_LABELS[u]}
                </option>
              ))}
            </select>
          </span>
        ) : franco ? (
          francoAmount(unit, franco.replace(",", "."))
        ) : (
          <span className="text-muted">Sans franco</span>
        )}
        {saved === "minOrderHt" && !termsError && (
          <span role="status" className="mt-0.5 block text-xs text-success">
            Enregistré
          </span>
        )}
      </td>
      <td className="min-w-48 max-w-64 px-3 py-2 text-xs font-medium text-danger">
        {canEdit ? (
          <textarea
            rows={2}
            maxLength={300}
            className="block w-full resize-y rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-xs font-medium leading-snug text-danger placeholder:font-normal placeholder:text-muted hover:border-border focus:border-accent focus:bg-surface focus:outline-none disabled:opacity-60"
            value={note}
            placeholder="Écrire un cas particulier…"
            disabled={termsPending}
            aria-label={`Cas particulier ${deNom(supplierName)}`}
            data-planning-note
            title="Ex. commande le dimanche pour le lundi. Entrée ou clic ailleurs : enregistré. Échap : annuler."
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              } else if (e.key === "Escape") {
                setNote(prevNote);
                requestAnimationFrame(() => (e.target as HTMLTextAreaElement).blur());
              }
            }}
            onBlur={() => {
              if (note.trim() !== prevNote.trim()) saveTerm("orderNote", note, () => setNote(prevNote));
            }}
          />
        ) : (
          savedNote || ""
        )}
        {saved === "orderNote" && !termsError && (
          <span role="status" className="mt-0.5 block px-2 text-xs text-success">
            Enregistré
          </span>
        )}
      </td>
      {WEEKDAYS.map((d, i) => {
        const on = all || days.includes(d.n);
        const last = on && days.length === 1;
        return (
          <td
            key={d.n}
            className={cn(
              "px-1 py-2 text-center align-middle",
              on ? "bg-success/5" : "bg-surface-2/60",
              d.n === todayW && "bg-accent-soft/40",
            )}
          >
            {canEdit ? (
              <label
                className={cn(
                  "inline-flex flex-col",
                  last ? "cursor-not-allowed" : "cursor-pointer",
                  "items-center gap-0.5 touch-manipulation",
                )}
                title={
                  last
                    ? "Dernier jour de livraison : cochez-en un autre avant de le décocher"
                    : on
                      ? `Livré le ${d.label} : toucher pour décocher`
                      : `Pas de livraison le ${d.label} : toucher pour cocher`
                }
              >
                <input
                  type="checkbox"
                  className="peer sr-only"
                  checked={on}
                  disabled={pending || last}
                  onChange={(e) => toggle(d.n, e.target.checked)}
                  aria-label={`${supplierName} livre le ${d.label}`}
                  data-planning-day={d.n}
                />
                <span
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-lg border-2 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
                    on
                      ? "border-success bg-success text-white"
                      : "border-border-strong bg-surface text-transparent hover:border-success/60",
                  )}
                >
                  <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
                </span>
                <span
                  className={cn(
                    "text-xs font-semibold uppercase tracking-wide text-accent",
                    !orders.has(d.n) && "invisible",
                  )}
                  title="Jour de commande pour la livraison suivante"
                >
                  Cde
                </span>
              </label>
            ) : (
              <span className="inline-flex flex-col items-center gap-0.5">
                {on ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                    <Truck className="h-3 w-3" aria-hidden />
                    LIV
                  </span>
                ) : null}
                <span
                  className={cn(
                    "text-xs font-semibold uppercase tracking-wide text-accent",
                    !orders.has(d.n) && "invisible",
                  )}
                >
                  Cde
                </span>
              </span>
            )}
            {error && i === 0 && (
              <span role="alert" className="block text-xs font-semibold text-danger" title={error}>
                Non enregistré
              </span>
            )}
          </td>
        );
      })}
    </>
  );
}

/** « J+1 · avant 14 h » en lecture seule. */
function rhythmText(lead: number | null, cutoff: string | null) {
  const l = Math.max(0, lead ?? 1);
  return `${l === 0 ? "Jour même" : `J+${l}`}${cutoff ? ` · avant ${cutoff.replace(":", " h ")}`.replace(/ h 00$/, " h") : ""}`;
}

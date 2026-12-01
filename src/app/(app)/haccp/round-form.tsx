"use client";
import { useActionState, useEffect, useState } from "react";
import { recordTemperaturesAction } from "./actions";
import { Alert } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export type RoundRow = { id: string; name: string; location: string | null; min: string | null; max: string | null; range: string; todayCount: number; expected: number; last: string | null; lastConform: boolean | null };

export const CORRECTIVE_ACTIONS = [
  "Porte mal fermée : refermée, contrôle refait 30 min après",
  "Produits transférés dans un autre équipement",
  "Thermostat réglé, contrôle refait 30 min après",
  "Dégivrage en cours, contrôle refait après",
  "Produits contrôlés : à cœur conformes, conservés",
  "Produits jetés (température trop élevée trop longtemps)",
  "Technicien appelé",
];

const idle: FormState = { status: "idle", message: null };
/** Valeur affichée seulement (aide à la saisie) : la conformité officielle est recalculée par le serveur en Decimal. */
const num = (v: string) => Number(v.replace(",", ".").replace("−", "-"));

/** Tournée des températures sur téléphone : un champ par équipement, signe − prérempli pour le froid négatif, action corrective demandée si hors plage. */
export function RoundForm({ establishmentId, rows }: { establishmentId: string; rows: RoundRow[] }) {
  const [s, action, pending] = useActionState(recordTemperaturesAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [round, setRound] = useState(0);
  useEffect(() => { if (s.status === "success") setRound((r) => r + 1); }, [s]);
  // Filtre par zone (emplacement de l'équipement) : les lignes masquées gardent leur saisie et partent avec le formulaire.
  const zones = [...new Set(rows.map((r) => r.location?.trim()).filter((z): z is string => !!z))].sort((a, b) => a.localeCompare(b, "fr"));
  const [zone, setZone] = useState<string | null>(null);
  const visible = (r: RoundRow) => zone === null || (zone === "" ? !r.location?.trim() : r.location?.trim() === zone);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-3" key={round}>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <datalist id="haccp-actions">{CORRECTIVE_ACTIONS.map((a) => <option key={a} value={a} />)}</datalist>
      {zones.length > 0 && (
        <div role="group" aria-label="Zone" className="flex flex-wrap gap-2">
          {[{ k: null, l: "Toutes les zones" }, ...zones.map((z) => ({ k: z, l: z })), ...(rows.some((r) => !r.location?.trim()) ? [{ k: "", l: "Sans zone" }] : [])].map((z) => {
            const n = z.k === null ? rows.length : rows.filter((r) => (z.k === "" ? !r.location?.trim() : r.location?.trim() === z.k)).length;
            return <button key={z.k ?? "*"} type="button" aria-pressed={zone === z.k} onClick={() => setZone(z.k)}
              className={`min-h-11 rounded-full border px-4 text-sm font-medium ${zone === z.k ? "border-accent bg-accent-soft text-fg" : "border-border text-muted"}`}>{z.l} ({n})</button>;
          })}
        </div>
      )}
      <ul className="space-y-3">{rows.map((r) => <Row key={r.id} r={r} hidden={!visible(r)} />)}</ul>
      <div className="sticky bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 space-y-2 lg:bottom-4">
        <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
        <button type="submit" disabled={pending} className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-lg hover:bg-accent-strong disabled:opacity-50">
          {pending ? "Enregistrement…" : "Enregistrer les relevés"}
        </button>
      </div>
    </form>
  );
}

function Row({ r, hidden }: { r: RoundRow; hidden?: boolean }) {
  const negative = r.max !== null && num(r.max) <= 0;
  const [neg, setNeg] = useState(negative);
  const [digits, setDigits] = useState("");
  const clean = digits.replace(/^[-−+]/, "").trim();
  const value = clean ? `${neg ? "-" : ""}${clean}` : "";
  const t = value ? num(value) : NaN;
  const out = !Number.isNaN(t) && ((r.min !== null && t < num(r.min)) || (r.max !== null && t > num(r.max)));
  const done = r.todayCount >= r.expected;
  return (
    <li hidden={hidden && !out} className={`rounded-xl border bg-surface p-4 ${out ? "border-danger" : "border-border"}`}>
      <input type="hidden" name="equipmentId" value={r.id} />
      <input type="hidden" name={`t:${r.id}`} value={value} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-fg">{r.name}</p>
          <p className="text-xs text-muted">{r.location ? `${r.location} · ` : ""}Plage {r.range}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${done ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}>Aujourd&apos;hui {r.todayCount}/{r.expected}</span>
      </div>
      <p className="mt-1 text-[11px] text-muted">{r.last ? <>Dernier relevé : {r.last}{r.lastConform === false && <span className="text-danger"> (hors plage)</span>}</> : "Aucun relevé : donnée manquante"}</p>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={() => setNeg((v) => !v)} aria-label={neg ? "Température négative (appuyer pour passer en positif)" : "Température positive (appuyer pour passer en négatif)"}
          className="h-14 w-14 shrink-0 rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg touch-manipulation">{neg ? "−" : "+"}</button>
        <input aria-label={`Température ${r.name}`} inputMode="decimal" autoComplete="off" enterKeyHint="next" value={digits}
          onChange={(e) => { const v = e.target.value; if (/^[-−]/.test(v)) setNeg(true); setDigits(v.replace(/[^\d,.]/g, "")); }}
          placeholder={negative ? "18" : "3,5"}
          className={`h-14 min-w-0 flex-1 rounded-xl border bg-surface-2 px-4 text-right text-2xl font-semibold tabular-nums text-fg focus:outline-none ${out ? "border-danger" : "border-border focus:border-accent"}`} />
        <span className="w-8 text-lg text-muted">°C</span>
      </div>
      {out && (
        <div className="mt-3 space-y-1">
          <p className="text-sm font-medium text-danger">Hors plage : que faites-vous ?</p>
          <input name={`a:${r.id}`} list="haccp-actions" required aria-label={`Action corrective ${r.name}`} placeholder="Action corrective (obligatoire)"
            className="h-12 w-full rounded-xl border border-danger bg-surface-2 px-3 text-sm text-fg" />
        </div>
      )}
      <details className="mt-2"><summary className="cursor-pointer text-xs text-muted">Ajouter un commentaire</summary>
        <input name={`c:${r.id}`} aria-label={`Commentaire ${r.name}`} maxLength={500} className="mt-2 h-10 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm" />
      </details>
    </li>
  );
}

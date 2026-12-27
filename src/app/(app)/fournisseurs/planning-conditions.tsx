"use client";
/** Planning fournisseurs : délai, heure limite, franco et cas particulier. */
import { deNom } from "@/lib/format/lieu";
import { cn } from "@/components/ui/cn";
import { FRANCO_UNITS, FRANCO_UNIT_LABELS, francoAmount, type FrancoUnit } from "@/lib/purchasing/franco";
import { field, type Ligne } from "./planning-etat";

/** Unité lue par un lecteur d'écran : « en euros HT » était dit même pour un franco en bouteilles (C12-161). */
const FRANCO_NOMS: Record<FrancoUnit, string> = {
  eur: "en euros HT",
  bouteille: "en bouteilles",
  L: "en litres",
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
export function CaseRythme({ l }: { l: Ligne }) {
  const {
    supplierName,
    canEdit,
    termsPending,
    lead,
    setLead,
    prevLead,
    leadTimeDays,
    cutoff,
    setCutoff,
    savedCutoff,
    saveTerm,
    termsError,
    error,
    saved,
  } = l;
  // La raison d'un jour refusé n'était que dans une bulle au survol, invisible sur tablette et téléphone (C12-162).
  const refus = termsError ?? error;
  return (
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
      {refus ? (
        <span role="alert" className="mt-0.5 block max-w-56 whitespace-normal text-xs font-semibold text-danger">
          {refus}
        </span>
      ) : saved && saved !== "minOrderHt" && saved !== "orderNote" ? (
        <span role="status" className="mt-0.5 block text-xs text-success" data-planning-saved>
          Enregistré
        </span>
      ) : null}
    </td>
  );
}

export function CaseFranco({ l }: { l: Ligne }) {
  const {
    supplierName,
    canEdit,
    termsPending,
    franco,
    setFranco,
    prevFranco,
    unit,
    setUnit,
    prevUnit,
    saveTerm,
    termsError,
    saved,
  } = l;
  return (
    <td className="num whitespace-nowrap px-3 py-2">
      {canEdit ? (
        <span className="flex items-center gap-1">
          <input
            inputMode="decimal"
            className={cn(field, "w-24 text-right")}
            value={franco}
            placeholder="Sans"
            disabled={termsPending}
            aria-label={`Franco ${deNom(supplierName)} ${FRANCO_NOMS[unit]}`}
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
  );
}

export function CaseNote({ l }: { l: Ligne }) {
  const { supplierName, canEdit, termsPending, note, setNote, prevNote, savedNote, saveTerm, termsError, saved } = l;
  return (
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
  );
}

/** « J+1 · avant 14 h » en lecture seule. */
function rhythmText(lead: number | null, cutoff: string | null) {
  const l = Math.max(0, lead ?? 1);
  return `${l === 0 ? "Jour même" : `J+${l}`}${cutoff ? ` · avant ${cutoff.replace(":", " h ")}`.replace(/ h 00$/, " h") : ""}`;
}

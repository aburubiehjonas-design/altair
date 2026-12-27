"use client";
import { compareNoms } from "@/lib/format/ordre";
import { type RoundDraft } from "@/lib/haccp/round-draft";
import { heureParis } from "@/lib/format/heure-paris";
import { Alert } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { useOfflineRounds } from "./use-offline-rounds";
import type { RoundRow } from "./round-row";
import { tonReponse } from "@/lib/haccp/ton-reponse";

type Offline = ReturnType<typeof useOfflineRounds>;

export function ResumeNote({ kept, onRestart }: { kept: { at: number; draft: RoundDraft }; onRestart: () => void }) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
      role="status"
      data-round-reprise
    >
      <p className="min-w-0 flex-1 basis-56">
        Tournée commencée à {heureParis(kept.at)} :{" "}
        {pluriel(
          Object.keys(kept.draft).length,
          "température reprise, pas encore enregistrée",
          "températures reprises, pas encore enregistrées",
        )}
        .
      </p>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRestart();
        }}
        className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold shadow-xs"
      >
        Recommencer à vide
      </button>
    </div>
  );
}

export const zonesOf = (rows: readonly RoundRow[]) =>
  [...new Set(rows.map((r) => r.location?.trim()).filter((z): z is string => !!z))].sort(compareNoms);

export function ZoneFilter({
  zones,
  rows,
  zone,
  setZone,
}: {
  zones: string[];
  rows: RoundRow[];
  zone: string | null;
  setZone: (z: string | null) => void;
}) {
  return (
    <div role="group" aria-label="Zone" className="flex flex-wrap gap-2">
      {[
        { k: null, l: "Toutes les zones" },
        ...zones.map((z) => ({ k: z, l: z })),
        ...(rows.some((r) => !r.location?.trim()) ? [{ k: "", l: "Sans zone" }] : []),
      ].map((z) => {
        const n =
          z.k === null
            ? rows.length
            : rows.filter((r) => (z.k === "" ? !r.location?.trim() : r.location?.trim() === z.k)).length;
        return (
          <button
            key={z.k ?? "*"}
            type="button"
            aria-pressed={zone === z.k}
            onClick={() => setZone(z.k)}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium ${zone === z.k ? "border-accent bg-accent-soft text-fg" : "border-border-strong bg-surface text-fg shadow-xs hover:bg-surface-2"}`}
          >
            {z.l} ({n})
          </button>
        );
      })}
    </div>
  );
}

/**
 * Audit applis AP2-06 (v0.741) : les messages collés en bas reposent sur un fond plein ; le texte des cartes ne passe
 * plus au travers (les fonds teintés d'Alert sont transparents à 92 %).
 * Tour 17 : téléphone couché ou clavier ouvert, la barre reste au bout de la liste ; collée, elle cachait les champs.
 */
export function RoundBar({
  offline,
  rows,
  status,
  message,
  pending,
  ready,
}: {
  offline: Offline;
  rows: RoundRow[];
  status: "idle" | "success" | "error";
  message: string | null;
  pending: boolean;
  ready: boolean;
}) {
  return (
    <div
      className="sticky [@media(max-height:520px)]:static bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 space-y-2 lg:bottom-[calc(var(--tabbar-h)+1rem)]"
      data-round-sticky
    >
      <div aria-live="polite" className="rounded-tile bg-surface empty:hidden">
        {/* Un refus se lit une seule fois : l'encadré du dessous donne le motif et les relevés concernés. */}
        {offline.notice && !(offline.refused.length && offline.notice.tone === "danger") && (
          <Alert tone={offline.notice.tone} title={offline.notice.text} />
        )}
        {message && (status === "error" || !offline.notice) && (
          <Alert tone={tonReponse(status, message)} title={message} />
        )}
      </div>
      {offline.pending > 0 && <Waiting offline={offline} rows={rows} />}
      <button
        type="submit"
        disabled={pending || !ready}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Enregistrement…" : "Enregistrer les relevés"}
      </button>
    </div>
  );
}

function Waiting({ offline, rows }: { offline: Offline; rows: RoundRow[] }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-warning/25 bg-[color-mix(in_srgb,var(--warning)_8%,var(--surface))] px-4 py-3 text-sm text-fg shadow-card">
      <span>
        {offline.waiting > 0 && `${pluriel(offline.waiting, "relevé gardé")} sur cet appareil, en attente de réseau. `}
        {offline.failed}
      </span>
      {offline.refused.length > 0 && (
        <ul className="max-h-32 w-full list-disc overflow-y-auto pl-5" data-releves-refuses>
          {offline.refused.flatMap((b) =>
            b.entries.map((x) => (
              <li key={x.clientRef}>
                {rows.find((r) => r.id === x.equipmentId)?.name ?? "Équipement retiré"} :{" "}
                {x.temperature.replace("-", "−").replace(".", ",")} °C à {heureParis(Date.parse(b.readAt))}
              </li>
            )),
          )}
        </ul>
      )}
      <span className="flex gap-2">
        <button
          type="button"
          onClick={offline.failed ? offline.retryFailed : offline.flush}
          className="min-h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          {offline.failed ? "Réessayer" : "Envoyer maintenant"}
        </button>
        {offline.failed && (
          <button
            type="button"
            onClick={offline.dropFailed}
            className="min-h-11 rounded-btn border border-danger/25 bg-danger/8 px-3 text-sm font-semibold text-danger hover:border-danger"
          >
            Supprimer
          </button>
        )}
      </span>
    </div>
  );
}

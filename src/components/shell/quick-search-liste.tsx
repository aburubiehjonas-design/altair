"use client";
/** Recherche rapide : message, nouvel essai et liste des lignes. */
import { ArrowRight, Clock3, FileText } from "lucide-react";
import { loginUrlFor } from "@/lib/auth/return-path";
import { EmergencyNotice } from "@/components/emergency-notice";
import type { RechercheRapide } from "./quick-search-etat";
import type { Row } from "./quick-search-lignes";

const retry = "inline-flex min-h-11 items-center text-sm font-semibold text-accent";

/** Panne, session terminée ou rien trouvé : la raison, et comment repartir. */
export function AvisRecherche({ r }: { r: RechercheRapide }) {
  const { path, found, pending, answered, notice, retenter } = r;
  return (
    <>
      {answered && found.emergency && (
        <div className="max-h-[45dvh] overflow-y-auto px-3 pt-3">
          <EmergencyNotice e={found.emergency} />
        </div>
      )}
      <p
        role="status"
        data-quick-notice
        className={
          notice
            ? `px-5 pt-3 text-sm ${found.failed || found.expired ? "font-medium text-danger" : "text-muted"}`
            : "sr-only"
        }
      >
        {notice}
      </p>
      {answered && (found.failed || found.expired) && (
        <p className="px-5 pt-1">
          {found.expired ? (
            // Vraie navigation : la connexion ramène ensuite à la page où l'on était.
            <a href={loginUrlFor(path)} data-quick-retry className={retry}>
              Se reconnecter
            </a>
          ) : (
            <button type="button" data-quick-retry disabled={pending} className={retry} onClick={retenter}>
              Réessayer
            </button>
          )}
        </p>
      )}
    </>
  );
}

export function ListeRecherche({ r }: { r: RechercheRapide }) {
  const { query, pending, listId, rows, answered, found } = r;
  // La consigne d'urgence suffit : « Aucun résultat » à côté ferait douter.
  if (!rows.length && answered && found.emergency) return null;
  return (
    <ul
      id={listId}
      // Sans résultat, il n'y a qu'une phrase : une liste de choix vide serait annoncée à tort.
      role={rows.length ? "listbox" : undefined}
      aria-label={rows.length ? "Résultats" : undefined}
      className="max-h-[min(60vh,calc(100dvh-10rem))] overflow-y-auto p-2"
      data-quick-results
    >
      {rows.length === 0 && (
        <li className="px-3 py-6 text-center text-sm text-muted">
          {query.trim()
            ? pending
              ? "Recherche…"
              : "Aucun résultat."
            : "Tapez le nom d'une page, d'un salarié, d'un fournisseur, d'un produit ou d'une fiche."}
        </li>
      )}
      {rows.map((row, i) => (
        <LigneRecherche key={row.id} r={r} row={row} i={i} />
      ))}
    </ul>
  );
}

function LigneRecherche({ r, row, i }: { r: RechercheRapide; row: Row; i: number }) {
  const { listId, rows, current, setActive, go } = r;
  const head = row.section && row.section !== rows[i - 1]?.section ? row.section : null;
  const Icon = row.kind === "recent" ? Clock3 : row.kind === "all" ? ArrowRight : FileText;
  return (
    <li role="presentation">
      {head && (
        <p className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-[0.08em] text-muted" role="presentation">
          {head}
        </p>
      )}
      <a
        id={`${listId}-${row.id}`}
        role="option"
        aria-selected={i === current}
        href={row.href}
        data-quick-row={row.kind}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          go(row.href);
        }}
        onMouseMove={() => {
          if (i !== current) setActive(row.id);
        }}
        className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 ${i === current ? "bg-surface-2" : ""}`}
      >
        <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-sm ${row.kind === "all" ? "font-semibold text-accent" : "font-medium"}`}
          >
            {row.label}
          </span>
          {row.detail && <span className="block truncate text-xs text-muted">{row.detail}</span>}
        </span>
      </a>
    </li>
  );
}

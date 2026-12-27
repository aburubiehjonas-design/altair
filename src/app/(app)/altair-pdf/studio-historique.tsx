"use client";
/** Fichiers produits encore disponibles et derniers traitements d'AltairPDF. */
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { ToolDef } from "@/lib/pdf-engine/catalog";
import { frBytes } from "@/lib/pdf-engine/limits";
import type { RecentResult } from "@/lib/pdf-engine/results";

export type HistoryLine = { at: string; tool: string; verdict: string | null; produced: number };

/** Fichiers montrés d'emblée ; les suivants se déplient, aucun n'est caché sans le dire (C12-299). */
const MONTRES = 6;

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));

/** Fichiers produits encore sur le serveur : à retélécharger si l'écran a été quitté trop vite. */
export function RecentFiles({ recent, tools }: { recent: RecentResult[]; tools: ToolDef[] }) {
  // Heure lue après l'affichage seulement : le serveur et le navigateur n'ont pas la même horloge.
  const [now, setNow] = useState<number | null>(null);
  const [tous, setTous] = useState(false);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  const live = recent.filter((r) => now === null || r.until > now);
  if (!live.length) return null;
  return (
    <section aria-label="Vos derniers fichiers" data-pdf-recent>
      <h2 className="mb-3 text-lg font-semibold">Vos derniers fichiers</h2>
      <ul className="divide-y divide-border rounded-card border border-border bg-surface">
        {(tous ? live : live.slice(0, MONTRES)).map((r) => {
          // Une archive est toujours le dernier fichier : elle contient les autres.
          const i = r.files.length - 1;
          const f = r.files[i];
          if (!f) return null;
          return (
            <li key={r.token} className="flex items-center gap-3 py-2 pl-3 pr-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{f.name}</span>
                <span className="block text-xs text-muted">
                  {tools.find((t) => t.id === r.tool)?.label ?? "Document"} · {frBytes(f.size)}
                  {now !== null && ` · encore ${minutesLeft(r.until, now)} min`}
                </span>
              </span>
              <a
                href={`/altair-pdf/resultat?t=${r.token}&i=${i}`}
                aria-label={`Télécharger ${f.name}`}
                className={buttonClass("secondary", "sm")}
              >
                <Download className="h-4 w-4" aria-hidden /> <span className="max-sm:hidden">Télécharger</span>
              </a>
            </li>
          );
        })}
      </ul>
      {!tous && live.length > MONTRES && (
        <Button type="button" variant="secondary" className="mt-2" onClick={() => setTous(true)} data-pdf-recent-suite>
          {live.length === MONTRES + 1
            ? "Voir le fichier suivant"
            : `Voir les ${live.length - MONTRES} fichiers suivants`}
        </Button>
      )}
    </section>
  );
}

const HISTORY_VERDICT: Record<string, string> = { ok: "réussi", attention: "à vérifier", echec: "refusé au contrôle" };

/** Derniers traitements, lus dans le journal (sans nom de fichier : il n'y est jamais écrit). */
export function History({ lines, tools }: { lines: HistoryLine[]; tools: ToolDef[] }) {
  if (!lines.length) return null;
  return (
    <details className="rounded-card border border-border bg-surface" data-pdf-history>
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold">
        Vos derniers traitements
      </summary>
      <ul className="divide-y divide-border border-t border-border text-sm">
        {lines.map((l, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-3 px-4 py-2">
            <span className="flex-1 font-medium">{tools.find((t) => t.id === l.tool)?.label ?? l.tool}</span>
            <span className="text-muted">
              {pluriel(l.produced, "fichier")}
              {l.verdict ? `, ${HISTORY_VERDICT[l.verdict] ?? l.verdict}` : ""}
            </span>
            <span className="num text-xs text-muted">{l.at}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

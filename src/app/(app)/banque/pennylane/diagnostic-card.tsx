import { CHECKS, summarize, type CheckStatus, type Diagnostic } from "@/lib/pennylane/diagnostic";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/primitives";
import { diagnoseAction } from "./actions";

/** Pastille et mot court par état (vert reçu, orange incomplet, rouge refusé, gris rien à lire). */
const TONE: Record<CheckStatus, { dot: string; word: string }> = {
  ok: { dot: "bg-success", word: "Reçu" },
  partial: { dot: "bg-warning", word: "Incomplet" },
  denied: { dot: "bg-danger", word: "Droit manquant" },
  error: { dot: "bg-danger", word: "Erreur" },
  empty: { dot: "bg-border-strong", word: "Rien à lire" },
};
const when = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * « Ce que Pennylane envoie » (Finance lot 0) : une ligne par donnée, une pastille de couleur, une phrase seulement quand
 * quelque chose manque. Les noms techniques des champs restent repliés (utile pour corriger la lecture).
 */
export function DiagnosticCard({
  diagnostic,
  establishmentId,
  canRun,
}: {
  diagnostic: Diagnostic | null;
  establishmentId: string;
  canRun: boolean;
}) {
  const sum = diagnostic ? summarize(diagnostic) : null;
  const pct = sum ? Math.round((sum.ok / sum.total) * 100) : 0;
  const byCode = new Map(diagnostic?.checks.map((c) => [c.code, c]) ?? []);
  return (
    <Card className="min-w-0" data-pennylane-diagnostic>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Ce que Pennylane envoie</h2>
          <p className="text-sm text-muted">
            {diagnostic ? `Vérifié le ${when(diagnostic.at)}` : "Pas encore vérifié"}
          </p>
        </div>
        {canRun && (
          <ActionForm
            action={diagnoseAction}
            hidden={{ establishmentId }}
            submit={diagnostic ? "Vérifier à nouveau" : "Vérifier"}
            pending="Vérification…"
            className="space-y-1"
            buttonClass="h-11 rounded-btn border border-border bg-surface px-4 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-10"
          />
        )}
      </div>
      {sum && (
        <div className="mb-4">
          <p className="mb-1.5 text-sm">
            <span className="num text-2xl font-bold text-fg">{sum.ok}</span>
            <span className="text-muted"> / {sum.total} données reçues</span>
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
            <div
              className={`h-full rounded-full ${sum.blocking ? "bg-danger" : "bg-success"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}
      <ul className="divide-y divide-border/70 text-sm">
        {CHECKS.map((def) => {
          const r = byCode.get(def.code);
          const t = r ? TONE[r.status] : null;
          return (
            <li
              key={def.code}
              className="flex items-start gap-3 py-2.5"
              data-check={def.code}
              data-status={r?.status ?? "none"}
            >
              <span
                aria-hidden
                className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${t?.dot ?? "bg-surface-2 ring-1 ring-border"}`}
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-fg">{def.label}</span>
                <span className="text-muted"> · {def.use}</span>
                {r && r.status !== "ok" && <span className="block text-xs text-muted">{r.detail}</span>}
              </span>
              <span className="shrink-0 text-xs font-semibold text-muted">{t?.word ?? "—"}</span>
            </li>
          );
        })}
      </ul>
      {diagnostic && (
        <details className="mt-3 text-xs text-muted">
          <summary className="cursor-pointer select-none">Détails techniques</summary>
          <ul className="mt-2 space-y-1 break-words">
            {diagnostic.checks
              .filter((c) => c.fields.length)
              .map((c) => (
                <li key={c.code}>
                  <strong>{c.code}</strong> : {c.fields.join(", ")}
                </li>
              ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

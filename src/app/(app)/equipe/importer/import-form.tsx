"use client";
import { PhoneTable } from "@/components/ui/phone-table";
import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Badge, Input, Label, fileInputClass, tableClass } from "@/components/ui/primitives";
import type { ImportReport } from "@/lib/services/account/setup-autofill";
import { pluriel } from "@/lib/format/pluriel";
import { sansCoupure } from "@/lib/web/coupure-reseau";

export type ImportState = {
  status: "idle" | "success" | "error" | "preview";
  message: string | null;
  report?: ImportReport | null;
};
const IDLE: ImportState = { status: "idle", message: null };
const TONE = { new: "success", duplicate: "neutral", error: "danger" } as const;
const LABEL = { new: "à créer", duplicate: "déjà présent", error: "erreur" } as const;

/** Import d'un fichier en deux temps : « Voir l'aperçu » (rien n'est créé), puis « Importer » (tout ou rien). Le fichier reste choisi entre les deux. */
export function SetupImportForm({
  action,
  children,
  hint,
}: {
  action: (s: ImportState, f: FormData) => Promise<ImportState>;
  children?: ReactNode;
  hint: ReactNode;
}) {
  const [s, dispatch, pending] = useActionState(sansCoupure(action), IDLE);
  // Fichier ou établissement changé après l'aperçu : l'aperçu montré n'est plus celui de ce qui serait importé (C02-137).
  // On retient la réponse devenue périmée : la suivante, arrivée avec le nouvel aperçu, s'affiche normalement.
  const [staleOf, setStaleOf] = useState<ImportState | null>(null);
  const stale = staleOf === s;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const fd = submitter ? new FormData(e.currentTarget, submitter) : new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  const r = stale ? null : s.report;
  const counts = r
    ? {
        new: r.lines.filter((l) => l.status === "new").length,
        duplicate: r.lines.filter((l) => l.status === "duplicate").length,
        error: r.lines.filter((l) => l.status === "error").length,
      }
    : null;
  return (
    <form onSubmit={submit} onChange={() => setStaleOf(s)} className="space-y-3" data-setup-import>
      {children}
      <div>
        <Label htmlFor="setup-file" required>
          Fichier CSV ou Excel (.xlsx)
        </Label>
        <Input
          id="setup-file"
          name="file"
          type="file"
          required
          accept=".csv,.txt,.xlsx,text/csv"
          disabled={pending}
          className={fileInputClass}
        />
        <p className="mt-1 text-xs text-muted">{hint}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          name="mode"
          value="preview"
          disabled={pending}
          className="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending ? "Lecture…" : "Voir l'aperçu"}
        </button>
        <button
          type="submit"
          name="mode"
          value="import"
          disabled={pending || !r || !r.dryRun || (counts?.error ?? 0) > 0 || (counts?.new ?? 0) === 0}
          className="inline-flex h-10 items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending ? "Import…" : `Importer${counts?.new && r?.dryRun ? ` ${pluriel(counts.new, "ligne")}` : ""}`}
        </button>
      </div>
      <div aria-live="polite" className="space-y-3">
        {stale && s.report?.dryRun && (
          <Alert tone="info" title="Votre choix a changé : regardez de nouveau l'aperçu avant d'importer." />
        )}
        {!stale && s.message && (
          <Alert
            tone={s.status === "success" ? "success" : s.status === "error" ? "danger" : "info"}
            title={s.message}
          />
        )}
        {r && r.lines.length > 0 && (
          <>
            <p className="text-xs text-muted">
              Colonnes reconnues :{" "}
              {Object.values(r.columns)
                .map((c) => `« ${c} »`)
                .join(", ")}
              .
            </p>
            <div className="max-h-96 overflow-auto rounded-xl border border-border px-3">
              <PhoneTable className={tableClass}>
                <thead>
                  <tr>
                    <th>Ligne</th>
                    <th>Nom</th>
                    <th>État</th>
                    <th>Détail</th>
                  </tr>
                </thead>
                <tbody>
                  {r.lines.map((l) => (
                    <tr key={l.line} data-import-line={l.status}>
                      <td className="num">
                        <span className="sm:hidden">Ligne </span>
                        {l.line}
                      </td>
                      <td>{l.label}</td>
                      <td>
                        <Badge tone={TONE[l.status]}>
                          {l.status === "new" && !r.dryRun ? "créé" : LABEL[l.status]}
                        </Badge>
                      </td>
                      <td className="col-span-full text-xs text-muted">{l.message ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </>
        )}
      </div>
    </form>
  );
}

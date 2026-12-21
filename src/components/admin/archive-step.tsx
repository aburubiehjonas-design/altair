"use client";
import { useRouter } from "next/navigation";
import { Download, CheckCircle2 } from "lucide-react";

/**
 * Archive complète avant un effacement (REG-013, v0.416) : un bouton, puis la date de l'archive prise.
 * Après le clic, la page se recharge seule pour débloquer la confirmation (l'export est tracé dès son début).
 */
export function ArchiveStep({ archivedAt }: { archivedAt: string | null }) {
  const router = useRouter();
  return (
    <div className="space-y-2" data-archive-step={archivedAt ? "ok" : "todo"}>
      {archivedAt ? (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          Archive téléchargée le {archivedAt}.
        </p>
      ) : (
        <p className="text-sm text-muted">
          Gardez une copie : registre du personnel, paie et HACCP se conservent plusieurs années.
        </p>
      )}
      <a
        href="/administration/donnees/export"
        download
        onClick={() => setTimeout(() => router.refresh(), 2500)}
        className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg no-underline shadow-xs hover:border-border-strong hover:bg-surface-2"
        data-archive-download
      >
        <Download className="h-4 w-4" aria-hidden />
        {archivedAt ? "Télécharger à nouveau" : "Télécharger toutes mes données (ZIP)"}
      </a>
    </div>
  );
}

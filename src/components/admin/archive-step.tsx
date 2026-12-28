"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, CheckCircle2 } from "lucide-react";

/**
 * Archive complète avant un effacement (REG-013, v0.416) : un bouton, puis la date de l'archive prise.
 * L'archive ne compte qu'une fois téléchargée jusqu'au bout (C07-029) : après le clic, la page se relit seule jusque-là,
 * pour débloquer la confirmation.
 */
const EVERY_MS = 4000;
const FOR_MS = 15 * 60_000;

export function ArchiveStep({
  archivedAt,
  ancienne = false,
  assistance = false,
}: {
  archivedAt: string | null;
  ancienne?: boolean;
  /** Assistance ALTAIR : l'archive ne sort que chez le restaurant, le bouton menait à un refus (C07-192). */
  assistance?: boolean;
}) {
  const router = useRouter();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const waiting = startedAt !== null && !archivedAt;
  useEffect(() => {
    if (!waiting || startedAt === null) return;
    const t = setInterval(() => {
      if (Date.now() - startedAt > FOR_MS) setStartedAt(null);
      else if (navigator.onLine) router.refresh();
    }, EVERY_MS);
    return () => clearInterval(t);
  }, [waiting, startedAt, router]);
  return (
    <div className="space-y-2" data-archive-step={archivedAt ? "ok" : "todo"}>
      {archivedAt ? (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          Archive téléchargée le {archivedAt}.
        </p>
      ) : (
        <p className="text-sm text-muted" role="status">
          {waiting
            ? "Téléchargement en cours : la suite s'ouvre quand il est terminé."
            : "Gardez une copie : registre du personnel, paie et HACCP se conservent plusieurs années."}
        </p>
      )}
      {ancienne && !assistance && (
        <p className="text-sm text-warning" data-archive-ancienne>
          Ce qui a été saisi depuis n&apos;est pas dedans : téléchargez-la à nouveau pour tout garder.
        </p>
      )}
      {assistance ? (
        <p className="text-sm text-muted" data-archive-reservee>
          Seul le restaurant peut télécharger son archive.
        </p>
      ) : (
        <a
          href="/administration/donnees/export"
          download
          onClick={() => setStartedAt(Date.now())}
          className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-btn border border-border bg-surface px-4 py-2 text-sm font-semibold text-fg no-underline shadow-xs hover:border-border-strong hover:bg-surface-2"
          data-archive-download
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden />
          {archivedAt ? "Télécharger à nouveau" : "Télécharger toutes mes données (ZIP)"}
        </a>
      )}
    </div>
  );
}

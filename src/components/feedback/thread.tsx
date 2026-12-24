import type { ReactNode } from "react";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { frDateTime } from "@/lib/format/date-heure";
import { isSilentClose, kindDef, statusDef } from "@/lib/feedback/rules";

export function StatusBadge({ status }: { status: string }) {
  const d = statusDef(status);
  return <Badge tone={d.tone}>{d.label}</Badge>;
}
export function KindBadge({ kind }: { kind: string }) {
  return <Badge tone={kind === "probleme" ? "danger" : "neutral"}>{kindDef(kind).label}</Badge>;
}

type Message = {
  id: string;
  kind: string;
  body: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: Date;
  name: string | null;
};

/** Fil des échanges, commun au restaurant et à Admin ALTAIR. Les réponses d'ALTAIR sont signées « ALTAIR ». */
export function Thread({ messages, empty }: { messages: Message[]; empty: ReactNode }) {
  if (!messages.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ol className="space-y-3" data-thread>
      {messages.map((m) => {
        if (isSilentClose(m))
          return (
            <li key={m.id} className="text-xs text-muted" data-silent-close>
              Classé sans réponse le {frDateTime(m.createdAt)} : le restaurant n&apos;a rien reçu.
            </li>
          );
        const altair = m.kind !== "commentaire";
        return (
          <li
            key={m.id}
            className={cn(
              "max-w-[92%] rounded-tile border px-4 py-3 text-sm",
              altair ? "border-accent/20 bg-accent-soft" : "ml-auto border-border bg-surface-2",
            )}
          >
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              <span className="font-semibold text-fg">{altair ? "ALTAIR" : (m.name ?? "Ancien membre")}</span>
              <span>{frDateTime(m.createdAt)}</span>
              {m.kind === "statut" && m.toStatus && <StatusBadge status={m.toStatus} />}
            </p>
            {m.body ? (
              <p className="mt-1.5 whitespace-pre-line break-words text-fg">{m.body}</p>
            ) : m.toStatus ? (
              <p className="mt-1.5 text-fg">{statusDef(m.toStatus).promise}</p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

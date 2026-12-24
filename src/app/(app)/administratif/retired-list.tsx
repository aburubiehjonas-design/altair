import type { ComponentProps } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";

const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Ce qui a été retiré par erreur se remet d'un toucher. Replié : la page garde sa longueur. */
export function RetiredList({
  label,
  rows,
  establishmentId,
  action,
}: {
  label: string;
  rows: { id: string; name: string; detail: string | null; archivedAt: Date }[];
  establishmentId: string;
  action: ComponentProps<typeof ActionForm>["action"];
}) {
  if (!rows.length) return null;
  return (
    <details className="mt-5 rounded-[var(--radius-card)] border border-border bg-surface" data-retired>
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold text-muted">
        {label} ({rows.length})
      </summary>
      <ul className="divide-y divide-border border-t border-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <p className="min-w-0 flex-1 basis-48 text-sm">
              <span className="block break-words font-medium">{r.name}</span>
              <span className="block text-xs text-muted">
                {[r.detail, `retiré le ${fr(todayParis(r.archivedAt))}`].filter(Boolean).join(" · ")}
              </span>
            </p>
            <ActionForm
              action={action}
              hidden={{ id: r.id, establishmentId }}
              submit="Remettre"
              pending="…"
              buttonClass={`${buttonClass("secondary", "sm")} max-lg:min-h-11`}
            />
          </li>
        ))}
      </ul>
    </details>
  );
}

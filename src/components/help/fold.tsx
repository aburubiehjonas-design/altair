import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Ligne qui s'ouvre d'un toucher (question fréquente, guides d'un module, mot du lexique). */
export function Fold({
  title,
  hint,
  open = false,
  id,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  open?: boolean;
  id?: string;
  children: ReactNode;
}) {
  return (
    <details className="group py-1" open={open} id={id}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 text-body font-medium text-fg [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{title}</span>
        {hint && <span className="shrink-0 text-meta text-muted">{hint}</span>}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="pb-3">{children}</div>
    </details>
  );
}

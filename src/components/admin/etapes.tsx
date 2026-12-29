import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";

/** Étapes d'un geste définitif (fermer le compte, supprimer un restaurant ou une société) : une seule présentation (C07-263). */
export function Etapes({ children, ...data }: { children: ReactNode } & Record<`data-${string}`, boolean | undefined>) {
  return (
    <ol
      className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface"
      {...data}
    >
      {children}
    </ol>
  );
}

/** Étape numérotée : cochée une fois faite, en gris tant que la précédente manque. */
export function Etape({
  n,
  title,
  done,
  waiting,
  children,
  ...data
}: { n: number; title: string; done?: boolean; waiting?: boolean; children: ReactNode } & Record<
  `data-${string}`,
  boolean | undefined
>) {
  return (
    <li className={cn("flex gap-4 p-5 max-sm:gap-3 max-sm:p-4", waiting && "bg-surface-2/60")} {...data}>
      <span
        aria-hidden
        className={cn(
          "grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold",
          done ? "bg-success text-white" : waiting ? "bg-surface-2 text-muted" : "bg-accent text-white",
        )}
      >
        {done ? <Check className="h-4 w-4" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className={cn("mb-2 text-lead font-semibold", waiting ? "text-muted" : "text-fg")}>
          <span className="sr-only">Étape {n} : </span>
          {title}
        </h2>
        {children}
      </div>
    </li>
  );
}

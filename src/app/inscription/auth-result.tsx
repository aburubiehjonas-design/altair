import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** Fin d'un parcours de compte (lien parti, lien mort) : ce qui se passe et quoi faire, dans une carte. */
export function AuthResult({
  icon: Icon,
  tone,
  title,
  children,
  actions,
  ...data
}: {
  icon: LucideIcon;
  tone: "accent" | "warning";
  title: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <div
      role={tone === "warning" ? "alert" : "status"}
      className="rounded-[var(--radius-card)] border border-border bg-surface p-5 text-center shadow-xs"
      {...data}
    >
      <span
        aria-hidden
        className={`mx-auto grid h-12 w-12 place-items-center rounded-full ${tone === "warning" ? "bg-warning/10 text-warning" : "bg-accent-soft text-accent"}`}
      >
        <Icon className="h-6 w-6" />
      </span>
      <p className="mt-4 text-body font-semibold text-fg">{title}</p>
      {children && <div className="mt-2 space-y-2 text-sm text-muted">{children}</div>}
      <div className="mt-5 space-y-2 [&>*]:w-full">{actions}</div>
    </div>
  );
}

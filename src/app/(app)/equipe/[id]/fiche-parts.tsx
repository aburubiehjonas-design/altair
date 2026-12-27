/** Éléments de mise en page de la fiche salarié (v0.211) : cartes à pastille, fenêtres, volet latéral, menu « Actions ». Sans JavaScript. */
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { cesure } from "@/lib/format/cesure";
import { cn } from "@/components/ui/cn";

/** Pastille d'icône à la couleur du module RH. */
export function IconChip({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="grid h-10 w-9 shrink-0 place-items-center rounded-btn bg-[var(--mod-rh-soft)] text-[var(--mod-rh)] [&_svg]:h-4 [&_svg]:w-4"
    >
      {children}
    </span>
  );
}

/** Carte de section : pastille, titre en police de titre, action à droite. */
export function Section({
  icon,
  title,
  action,
  children,
  className,
  id,
}: {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={cn(
        "min-w-0 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs sm:p-6",
        className,
      )}
    >
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-3 font-display text-xl font-bold tracking-[-0.02em] text-fg">
          <IconChip>{icon}</IconChip>
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/** Tableau clé / valeur encadré (« Type · CDI »). */
export function KeyValues({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-border rounded-2xl border border-border">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-2 gap-3 px-4 py-3.5 text-sm sm:px-5">
          <dt className="text-fg">{cesure(k)}</dt>
          <dd>{v ?? <span className="text-muted">Non renseigné</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export const pillButton =
  "inline-flex h-10 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

/** Menu déroulant natif (details/summary). */
export function Menu({
  label,
  icon,
  items,
  testId,
}: {
  label: string;
  icon?: ReactNode;
  items: { href: string; label: string; icon?: ReactNode; danger?: boolean }[];
  testId?: string;
}) {
  return (
    <details className="group relative" data-menu={testId}>
      <summary className={cn(pillButton, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
        {icon}
        {label}
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div
        className="absolute right-0 z-20 mt-2 min-w-60 rounded-2xl border border-border bg-surface p-1.5 shadow-float"
        role="menu"
      >
        {items.map((it) => (
          <Link
            key={it.href}
            href={it.href}
            role="menuitem"
            scroll={false}
            className={cn(
              "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm hover:bg-surface-2 [&_svg]:h-4 [&_svg]:w-4",
              it.danger ? "text-danger" : "text-fg",
            )}
          >
            {it.icon}
            {it.label}
          </Link>
        ))}
      </div>
    </details>
  );
}

/** Fenêtre centrée ; « Fermer » ramène à l'adresse donnée (la fenêtre est un état de l'URL). */
export function Modal({
  title,
  closeHref,
  children,
  wide,
}: {
  title: string;
  closeHref: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[rgb(15_23_42/0.45)] p-4 pt-[8vh]"
      data-modal
    >
      <Link
        href={closeHref}
        scroll={false}
        aria-label="Fermer"
        className="fixed inset-0 cursor-default"
        tabIndex={-1}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fiche-modal-title"
        className={cn(
          "relative w-full rounded-3xl bg-surface p-6 shadow-float sm:p-7",
          wide ? "max-w-3xl" : "max-w-xl",
        )}
      >
        <DialogKeyboard />
        <div className="mb-5 flex items-start justify-between gap-4">
          <h2 id="fiche-modal-title" className="font-display text-2xl font-bold tracking-[-0.02em] text-fg">
            {title}
          </h2>
          <Link
            href={closeHref}
            scroll={false}
            aria-label="Fermer"
            className="rounded-full p-1.5 text-fg hover:bg-surface-2"
          >
            <X className="h-5 w-5" />
          </Link>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Volet latéral à droite (détail d'un contrat). */
export function Drawer({ title, closeHref, children }: { title: string; closeHref: string; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[rgb(15_23_42/0.45)]" data-drawer>
      <Link
        href={closeHref}
        scroll={false}
        aria-label="Fermer"
        className="absolute inset-0 cursor-default"
        tabIndex={-1}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fiche-drawer-title"
        className="relative h-full w-full max-w-md overflow-y-auto bg-surface p-6 shadow-float"
      >
        <DialogKeyboard />
        <div className="mb-6 flex items-start justify-between gap-4">
          <h2 id="fiche-drawer-title" className="font-display text-2xl font-bold tracking-[-0.02em] text-fg">
            {title}
          </h2>
          <Link
            href={closeHref}
            scroll={false}
            aria-label="Fermer"
            className="rounded-full p-1.5 text-fg hover:bg-surface-2"
          >
            <X className="h-5 w-5" />
          </Link>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Champ en lecture seule, verrouillé (volet « Afficher le détail »). */
export function LockedField({ label, value, required }: { label: string; value: ReactNode; required?: boolean }) {
  return (
    <div className="mb-4">
      <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-fg">
        {label}
        {required && (
          <span className="text-danger" aria-hidden>
            *
          </span>
        )}
        <svg
          aria-label="Verrouillé"
          viewBox="0 0 24 24"
          className="h-3.5 w-3.5 text-muted"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </p>
      <div className="flex min-h-10 items-center rounded-btn border border-border bg-surface-2 px-3 py-1.5 text-sm text-muted">
        {value || "Non renseigné"}
      </div>
    </div>
  );
}

export function EmptyRows({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center py-10 text-center text-sm">
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="mb-3 h-10 w-10 text-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </svg>
      <p className="text-fg">{title}</p>
      {children && <p className="mt-1 max-w-xs text-xs text-muted">{children}</p>}
    </div>
  );
}

/** En-tête de tableau arrondi (comme les cartes de la fiche). */
export const softTable =
  "w-full border-separate border-spacing-0 text-sm [&_th]:bg-surface-2 [&_th]:px-5 [&_th]:py-3 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-fg [&_th:first-child]:rounded-l-full [&_th:last-child]:rounded-r-full [&_td]:border-b [&_td]:border-border/70 [&_td]:px-5 [&_td]:py-3.5 [&_tbody_tr:last-child_td]:border-b-0";

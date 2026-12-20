import type { ComponentProps, ReactNode } from "react";
import { CircleAlert, CircleCheck, FlaskConical, Inbox, Info, TriangleAlert } from "lucide-react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-white shadow-accent hover:bg-accent-strong",
  secondary: "border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2",
  ghost: "text-muted hover:bg-surface-2 hover:text-fg",
  danger: "bg-danger text-white shadow-xs hover:brightness-110",
};
/** Bouton du design system : 40 px (md) ou 32 px (sm), rayon 10 px, libellé en 14/13 px demi-gras. */
export const buttonClass = (variant: Variant = "primary", size: "sm" | "md" = "md") =>
  cn(
    "inline-flex select-none items-center justify-center gap-2 rounded-btn font-semibold tracking-[-0.005em] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none",
    size === "sm" ? "h-8 px-3 text-meta pointer-coarse:h-11" : "h-10 px-4 text-sm pointer-coarse:h-12",
    variants[variant],
  );

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: "sm" | "md" }) {
  return <button className={cn(buttonClass(variant, size), className)} {...props} />;
}

export function Card({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-5",
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({ children, hint, action }: { children: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-body font-semibold leading-snug tracking-[-0.01em] text-fg">{children}</h2>
        {hint && <p className="mt-1 text-meta leading-snug text-muted">{hint}</p>}
      </div>
      {action}
    </header>
  );
}

type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info" | "demo";
const tones: Record<Tone, string> = {
  neutral: "bg-surface-3 text-muted",
  accent: "bg-accent-soft text-accent",
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-danger/12 text-danger",
  info: "bg-info/12 text-info",
  demo: "bg-demo/12 text-demo",
};
export function Badge({
  tone = "neutral",
  children,
  className,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-transparent px-2 py-0.5 text-xs font-semibold leading-4",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Label({ children, htmlFor, required }: { children: ReactNode; htmlFor: string; required?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-meta font-medium text-fg/90">
      {children}
      {required && (
        <span className="text-danger" aria-hidden>
          {" "}
          *
        </span>
      )}
    </label>
  );
}
const field =
  "h-10 pointer-coarse:h-12 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted aria-[invalid=true]:border-danger";
/** Pleine largeur par défaut, sauf si l'appelant fixe une largeur (w-…) : pas de conflit de classes. */
const width = (className?: string) => (className && /(^|\s)w-/.test(className) ? null : "w-full");
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(field, width(className), className)} {...props} />;
}
export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(field, width(className), "pr-8", className)} {...props} />;
}
export function FieldError({ id, message }: { id: string; message?: string | undefined }) {
  return message ? (
    <p id={id} className="mt-1 text-xs text-danger" role="alert">
      {message}
    </p>
  ) : null;
}

/**
 * En-tête de page (refonte du 20/12/2026, « moins de texte, moins de défilement ») : un titre court et ses actions sur la
 * même ligne. Plus de surtitre (la catégorie active le dit déjà). `meta` : courte ligne de contexte toujours visible
 * (restaurant, date, compteur). `description` texte : aide contextuelle derrière le bouton « i » à côté du titre ;
 * une description composée (liens, valeurs) reste affichée comme `meta`.
 */
export function PageHeader({
  title,
  description,
  meta,
  actions,
}: {
  title: string;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Ancien surtitre, plus affiché (gardé pour ne pas casser les appels). */
  eyebrow?: string;
}) {
  const help = typeof description === "string" ? description : null;
  const line = meta ?? (help ? null : description);
  return (
    <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">{title}</h1>
          {help && <PageHelp text={help} />}
        </div>
        {line && (
          <p data-page-desc className="mt-1 line-clamp-2 max-w-3xl text-sm leading-snug text-muted">
            {line}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Aide contextuelle d'une page : la phrase d'explication, ouverte à la demande (élément `details`, sans JavaScript). */
export function PageHelp({ text }: { text: string }) {
  return (
    <details data-page-help className="relative print:hidden">
      <summary
        aria-label="À propos de cette page"
        title="À propos de cette page"
        data-touch-halo
        className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
      >
        <Info className="h-4 w-4" aria-hidden />
      </summary>
      <p
        data-page-desc
        className="absolute left-0 top-8 z-30 w-[min(22rem,80vw)] rounded-xl border border-border bg-surface p-3 text-sm leading-relaxed text-fg shadow-pop"
      >
        {text}
      </p>
    </details>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-[var(--radius-card)] border border-dashed border-border-strong px-6 py-8 text-center">
      <Inbox aria-hidden className="mb-3 h-5 w-5 text-muted" />
      <p className="text-body font-semibold text-fg">{title}</p>
      {children && <div className="mt-1.5 max-w-md text-sm leading-relaxed text-muted">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

const ALERT_ICON = {
  info: Info,
  warning: TriangleAlert,
  danger: CircleAlert,
  success: CircleCheck,
  demo: FlaskConical,
} as const;
export function Alert({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warning" | "danger" | "success" | "demo";
  title: string;
  children?: ReactNode;
}) {
  const c = {
    info: "border-info/25 bg-info/8",
    warning: "border-warning/25 bg-warning/8",
    danger: "border-danger/25 bg-danger/8",
    success: "border-success/25 bg-success/8",
    demo: "border-demo/30 bg-demo/8",
  }[tone];
  const t = {
    info: "text-info",
    warning: "text-warning",
    danger: "text-danger",
    success: "text-success",
    demo: "text-demo",
  }[tone];
  const I = ALERT_ICON[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-tile border px-4 py-3 text-sm", c)}
    >
      <I aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", t)} />
      <div className="min-w-0">
        <p className={cn("font-semibold", t)}>{title}</p>
        {children && <div className="mt-1 leading-relaxed text-muted">{children}</div>}
      </div>
    </div>
  );
}

/** Tableau du design system : en-têtes discrets sur fond teinté, lignes aérées, survol de ligne, dernière ligne sans filet. */
export const tableClass =
  "w-full max-sm:block max-sm:max-w-full max-sm:overflow-x-auto border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th:not(.text-right,.text-center)]:text-left max-sm:[&_th]:whitespace-nowrap max-sm:[&_td]:min-w-[6.5rem] [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover_td]:bg-surface-2/50";

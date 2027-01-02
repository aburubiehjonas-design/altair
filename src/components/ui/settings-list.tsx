import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, Download, type LucideIcon } from "lucide-react";
import { ponctuation } from "@/lib/format/ponctuation";
import { cn } from "./cn";

/**
 * Listes de réglages sobres (Mon compte et Réglages des modules, demande de Jonas du 19/12/2026 : « propre, simple,
 * minimaliste », sans cartes à moitié vides) : une seule colonne, des groupes titrés, une ligne par réglage avec son
 * icône dans une pastille de couleur, sa valeur à droite et une flèche. Une ligne « dépliable » ouvre son formulaire
 * sur place (élément `details`, sans JavaScript).
 */

export type SettingsTone = "haccp" | "achats" | "rh" | "marketing" | "reglages" | "pilotage" | "finance" | "clients";

/** Fond et couleur d'une pastille d'icône, par module. */
export const SETTINGS_TONE: Record<SettingsTone, string> = {
  haccp: "bg-[var(--mod-haccp-soft)] text-[var(--mod-haccp)]",
  achats: "bg-[var(--mod-achats-soft)] text-[var(--mod-achats)]",
  rh: "bg-[var(--mod-rh-soft)] text-[var(--mod-rh)]",
  marketing: "bg-[var(--mod-marketing-soft)] text-[var(--mod-marketing)]",
  reglages: "bg-[var(--mod-reglages-soft)] text-[var(--mod-reglages)]",
  pilotage: "bg-[var(--mod-pilotage-soft)] text-[var(--mod-pilotage)]",
  finance: "bg-[var(--mod-finance-soft)] text-[var(--mod-finance)]",
  clients: "bg-[var(--mod-clients-soft)] text-[var(--mod-clients)]",
};

/** Colonne centrée des pages de réglages. */
export function SettingsPage({
  children,
  className,
  ...data
}: { children: ReactNode; className?: string } & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <div className={cn("w-full max-w-2xl space-y-6", className)} {...data}>
      {children}
    </div>
  );
}

export function SettingsGroup({
  title,
  icon: Icon,
  tone,
  hint,
  children,
  ...data
}: {
  title: string;
  icon?: LucideIcon;
  tone?: SettingsTone;
  hint?: ReactNode;
  children: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <section {...data}>
      <h2 className="mb-2 flex items-center gap-2 px-1 text-lead font-semibold text-fg">
        {Icon && tone && (
          <span aria-hidden className={cn("grid h-5 w-5 place-items-center rounded-md", SETTINGS_TONE[tone])}>
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
        {title}
      </h2>
      <div className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
        {children}
      </div>
      {hint && <p className="mt-2 px-1 text-xs text-muted">{hint}</p>}
    </section>
  );
}

function RowBody({
  icon: Icon,
  tone = "reglages",
  label,
  hint,
  value,
}: {
  icon?: LucideIcon | undefined;
  tone?: SettingsTone | undefined;
  label: ReactNode;
  hint?: ReactNode | undefined;
  value?: ReactNode | undefined;
}) {
  return (
    <>
      {Icon && (
        <span
          aria-hidden
          className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg @max-[15rem]:hidden", SETTINGS_TONE[tone])}
        >
          <Icon className="h-4 w-4" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-fg">{label}</span>
        {/* Audit 360° C07-010 : une explication passe à la ligne au lieu d'être coupée (à l'ordinateur aussi depuis C18-053). Une explication
            composée (adresse, SIRET…) garde sa propre mise en page. */}
        {hint && (
          <span
            data-setting-hint
            className={cn(
              "text-meta text-muted [overflow-wrap:anywhere]",
              typeof hint === "string" ? "line-clamp-4" : "block sm:truncate",
            )}
          >
            {typeof hint === "string" ? ponctuation(hint) : hint}
          </span>
        )}
      </span>
      {value && <span className="hidden max-w-[45%] truncate text-right text-meta text-muted sm:block">{value}</span>}
    </>
  );
}

// Très grande police (tour 262) : l'icône s'efface et la marge ne grandit plus, « notifications » se coupait en deux.
const rowClass =
  "@container flex min-h-[52px] items-center gap-3 px-[min(1rem,16px)] py-2 no-underline transition-colors hover:bg-surface-2/70";

/** Ligne qui mène à une autre page. */
export function SettingsLink({
  href,
  icon,
  tone,
  label,
  hint,
  value,
  download,
  ...data
}: {
  href: string;
  /** Fichier à télécharger : lien ordinaire, sans navigation interne ni préchargement. */
  download?: boolean;
  icon?: LucideIcon;
  tone?: SettingsTone;
  label: ReactNode;
  hint?: ReactNode;
  value?: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>) {
  if (download)
    return (
      <a href={href} download className={rowClass} {...data}>
        <RowBody icon={icon} tone={tone} label={label} hint={hint} value={value} />
        <Download aria-hidden className="h-4 w-4 shrink-0 text-muted" />
      </a>
    );
  return (
    <Link href={href} className={rowClass} {...data}>
      <RowBody icon={icon} tone={tone} label={label} hint={hint} value={value} />
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted" />
    </Link>
  );
}

/** Ligne qui s'ouvre sur place (formulaire, QR code). */
export function SettingsDisclosure({
  icon,
  tone,
  label,
  hint,
  value,
  open,
  id,
  children,
  ...data
}: {
  icon?: LucideIcon;
  tone?: SettingsTone;
  label: ReactNode;
  hint?: ReactNode;
  value?: ReactNode;
  open?: boolean;
  /** Repère d'un lien direct (« page#regle »). */
  id?: string;
  children: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <details id={id} className="group scroll-mt-24" open={open} {...data}>
      <SettingsSummary icon={icon} tone={tone} label={label} hint={hint} value={value} />
      <div className={settingsOpenClass}>{children}</div>
    </details>
  );
}

/** Contenu ouvert d'une ligne dépliable. */
export const settingsOpenClass = "border-t border-border bg-surface-2/40 px-4 py-4";

/** Ligne à toucher d'un `details` (classe `group`) : seule, pour un `details` ouvert ou fermé par du code. */
export function SettingsSummary(props: Parameters<typeof RowBody>[0]) {
  return (
    <summary className={cn(rowClass, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
      <RowBody {...props} />
      <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
    </summary>
  );
}

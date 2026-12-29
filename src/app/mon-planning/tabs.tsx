"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Clock3, FileText, LayoutGrid, Sun, Timer, UserRound } from "lucide-react";
import { cn } from "@/components/ui/cn";

/** Onglets de « Mon espace » (v0.276) : Espace salarié et Mon planning réunis en une seule application. */
const TABS = [
  { href: "/mon-planning", label: "Planning", icon: CalendarDays, match: ["/mon-planning", "/mon-planning/equipe"] },
  // RHP-07 (v0.598) : le pointage au téléphone et le QR code de la borne sont dans Mon espace (plus d'espace /moi à part).
  { href: "/mon-planning/pointer", label: "Pointer", icon: Timer, match: ["/mon-planning/pointer"] },
  // v0.395 : heures du mois, bande d'heures et congés en direct.
  { href: "/mon-planning/heures", label: "Heures", icon: Clock3, match: ["/mon-planning/heures"] },
  {
    href: "/mon-planning/absences",
    label: "Absences",
    icon: Sun,
    match: ["/mon-planning/absences", "/mon-planning/acompte"],
  },
  {
    href: "/mon-planning/documents",
    label: "Documents",
    icon: FileText,
    match: ["/mon-planning/documents", "/mon-planning/transport"],
  },
  {
    href: "/mon-planning/moi",
    label: "Moi",
    icon: UserRound,
    match: [
      "/mon-planning/moi",
      "/mon-planning/compte",
      "/mon-planning/compte/appareils",
      "/mon-planning/signature",
      "/mon-planning/disponibilites",
      "/mon-planning/notifications",
      "/mon-planning/aide",
    ],
  },
] as const;

function isActive(path: string, t: (typeof TABS)[number]) {
  return t.href === "/mon-planning"
    ? path === t.href ||
        path.startsWith("/mon-planning/signer") ||
        path.startsWith("/mon-planning/equipe") ||
        path.startsWith("/mon-planning/qcm")
    : t.match.some((m) => path === m || path.startsWith(`${m}/`));
}

/** Barre du bas sur téléphone (v0.236), menu à gauche sur tablette et ordinateur (v0.276). */
export function MyAppTabs({
  variant,
  toSign,
  otherTools,
  showPointer = true,
}: {
  variant: "bar" | "rail";
  toSign: number;
  otherTools: string | null;
  /** Audit RH v0.632 : faux quand ni le téléphone ni le QR code de la borne ne servent à pointer. */
  showPointer?: boolean;
}) {
  const path = usePathname();
  const tabs = TABS.filter((t) => showPointer || t.href !== "/mon-planning/pointer");
  const badge = (t: (typeof TABS)[number], cls: string) =>
    t.href === "/mon-planning/documents" && toSign > 0 ? (
      <span
        className={cn("rounded-full bg-ko-vivid px-1.5 text-xs font-bold leading-4 text-white", cls)}
        aria-label={`${toSign} à signer`}
      >
        {toSign}
      </span>
    ) : null;
  if (variant === "bar")
    return (
      <nav
        aria-label="Application salarié"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="mx-auto flex max-w-xl">
          {tabs.map((t) => {
            const active = isActive(path, t);
            const I = t.icon;
            return (
              // En pixels : en rem, un texte agrandi de moitié poussait « Moi » hors de l'écran, sans moyen d'y aller (tour 185).
              <li key={t.href} className="min-w-[44px] flex-auto">
                <Link
                  href={t.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    // Audit RH v0.632 : 6 libellés sur 390 px se touchaient (« AbsencesDocuments ») : une ligne, serrés à 320 px.
                    "relative flex h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-tab font-semibold leading-tight max-[359px]:tracking-[-0.06em]",
                    active ? "text-accent" : "text-muted hover:text-fg",
                  )}
                >
                  <I className="h-5 w-5" aria-hidden />
                  <span className="max-w-full truncate">{t.label}</span>
                  {badge(t, "absolute right-[calc(50%-1.4rem)] top-1.5")}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  return (
    <nav aria-label="Mon espace">
      <ul className="space-y-1">
        {tabs.map((t) => {
          const active = isActive(path, t);
          const I = t.icon;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold",
                  active ? "bg-accent-soft text-fg" : "text-muted hover:bg-surface hover:text-fg",
                )}
              >
                <I className="h-[18px] w-[18px]" aria-hidden />
                <span className="flex-1">{t.label}</span>
                {badge(t, "")}
              </Link>
            </li>
          );
        })}
        {otherTools && (
          <li className="pt-3">
            <Link
              href={otherTools}
              className="flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold text-muted hover:bg-surface hover:text-fg"
            >
              <LayoutGrid className="h-[18px] w-[18px]" aria-hidden />
              Mes autres outils
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}

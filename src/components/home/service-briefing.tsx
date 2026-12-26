import { insecable } from "@/lib/format/espaces";
import Link from "next/link";
import { CalendarRange, CalendarCheck, ShieldCheck, Truck, type LucideIcon } from "lucide-react";
import type { ServiceBriefing } from "@/lib/services/steering/service-briefing";
import type { HomeTodo } from "@/lib/services/steering/home-todo";
import { pageAt } from "@/lib/home/briefing";
import { MISSING } from "@/lib/home/figures";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";

type Tile = {
  key: string;
  label: string;
  href: string | null;
  icon: LucideIcon;
  tone: string;
  value: string;
  detail: string | null;
  warn?: boolean;
};

/** « 1 absent à remplacer · 2 à pourvoir ». */
const missingStaff = (t: { open: number; away: number }) =>
  [t.away ? `${t.away} ${t.away > 1 ? "absents" : "absent"} à remplacer` : "", t.open ? `${t.open} à pourvoir` : ""]
    .filter(Boolean)
    .join(" · ");

/** Les tuiles « Aujourd'hui » : équipe, HACCP, livraisons, réservations, selon les modules et les droits. */
export function dayTiles(b: ServiceBriefing, haccp: HomeTodo["haccp"], bookingsHref: string | null): Tile[] {
  const out: Tile[] = [];
  if (b.team !== undefined) {
    const t = b.team;
    const none = t !== null && t.midi + t.soir + t.open + t.away === 0;
    out.push({
      key: "team",
      label: t?.eve ? "Équipe, service d'hier" : "Équipe",
      href: pageAt("/planning", t?.openAt ?? t?.awayAt),
      icon: CalendarRange,
      tone: "rh",
      value: t === null ? MISSING : none ? "Personne" : `${t.midi} midi · ${t.soir} soir`,
      detail: t === null ? null : none ? "aucun shift prévu" : t.open + t.away ? missingStaff(t) : "au complet",
      warn: !!t && t.open + t.away > 0,
    });
  }
  if (haccp !== undefined)
    out.push({
      key: "haccp",
      label: haccp?.eve ? "HACCP, service d'hier" : "HACCP",
      href: pageAt("/haccp", haccp?.at),
      icon: ShieldCheck,
      tone: "haccp",
      value:
        haccp === null
          ? MISSING
          : haccp.done + haccp.left === 0
            ? "Rien de prévu"
            : `${haccp.done}/${haccp.done + haccp.left} faits`,
      detail:
        haccp === null
          ? null
          : haccp.late
            ? `${haccp.late} en retard`
            : haccp.left
              ? `${pluriel(haccp.left, "contrôle")} à faire`
              : haccp.done
                ? "tout est fait"
                : "aucun contrôle ce jour",
      warn: !!haccp?.late,
    });
  if (b.deliveries !== undefined) {
    const d = b.deliveries;
    out.push({
      key: "deliveries",
      label: "Livraisons",
      href: "/achats/receptions",
      icon: Truck,
      tone: "achats",
      value:
        d === null ? MISSING : d.today.length > 1 ? `${d.today.length} attendues` : (d.today[0] ?? "Aucune ce jour"),
      detail:
        d === null
          ? null
          : d.late + d.unsent
            ? [d.unsent ? `${pluriel(d.unsent, "commande")} à transmettre` : "", d.late ? `${d.late} en retard` : ""]
                .filter(Boolean)
                .join(" · ")
            : d.today.length > 1
              ? d.today.join(", ")
              : d.today.length
                ? "attendue ce jour"
                : "rien d'attendu",
      warn: !!d && d.late + d.unsent > 0,
    });
  }
  if (b.bookings !== undefined)
    out.push({
      key: "bookings",
      label: "Réservations",
      href: bookingsHref,
      icon: CalendarCheck,
      tone: "clients",
      // « 0 couvert, 0 réservation » se lisait comme une erreur : même tournure que les livraisons (C08-159).
      value:
        b.bookings === null ? MISSING : b.bookings.count ? pluriel(b.bookings.covers, "couvert") : "Aucune ce jour",
      detail:
        b.bookings === null ? null : b.bookings.count ? pluriel(b.bookings.count, "réservation") : "rien de réservé",
    });
  return out;
}

/**
 * « Aujourd'hui » (audit UX du 19/12/2026, F1 ; audit 360° du 23/12, chantier 08) : la journée en quatre tuiles au plus,
 * toujours visible, même pendant la mise en place du compte. Chaque tuile mène à la page qui détaille.
 */
export function ServiceBriefingCard({
  b,
  haccp,
  bookingsHref,
}: {
  b: ServiceBriefing;
  haccp?: HomeTodo["haccp"];
  bookingsHref: string | null;
}) {
  const tiles = dayTiles(b, haccp, bookingsHref);
  if (!tiles.length) return null;
  return (
    <section aria-labelledby="accueil-jour" className="mb-6" data-briefing>
      <h2 id="accueil-jour" className="mb-2 text-lead font-semibold text-fg">
        Aujourd&apos;hui
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(max(8rem,40%),1fr))] gap-2.5 lg:grid-cols-[repeat(auto-fit,minmax(min(12rem,100%),1fr))]">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="flex items-center gap-1.5 text-meta text-muted">
                <t.icon className="h-4 w-4 shrink-0 text-[var(--tone)]" aria-hidden />
                {t.label}
              </span>
              <span className="mt-0.5 line-clamp-2 break-words text-body font-semibold leading-snug text-fg">
                {t.value}
              </span>
              {t.detail && (
                <span
                  className={cn(
                    "line-clamp-2 text-meta leading-snug",
                    t.warn ? "font-semibold text-danger" : "text-muted",
                  )}
                >
                  {insecable(t.detail)}
                </span>
              )}
            </>
          );
          const box = "block h-full min-h-20 rounded-xl border border-border bg-surface px-3 py-2.5";
          return (
            <li
              key={t.key}
              className="max-lg:last:odd:col-span-full"
              style={{ "--tone": `var(--mod-${t.tone})` } as React.CSSProperties}
              data-briefing-line={t.key}
            >
              {t.href ? (
                <Link href={t.href} className={`${box} touch-manipulation hover:border-[var(--tone)]`}>
                  {body}
                </Link>
              ) : (
                <div className={box}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

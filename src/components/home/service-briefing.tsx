import Link from "next/link";
import { CalendarRange, Truck } from "lucide-react";
import type { ServiceBriefing } from "@/lib/services/steering/service-briefing";

const MISSING = "Donnée manquante";
const n = (k: number, one: string, many: string) => `${k} ${k > 1 ? many : one}`;

/**
 * Briefing du service (audit UX du 19/12/2026, lot 5, F1) : une ligne par sujet, en tête de l'accueil. Rien à dire : pas de
 * bandeau. Chaque ligne mène à la page qui détaille.
 */
export function ServiceBriefingCard({ b }: { b: ServiceBriefing }) {
  const lines: { key: string; href: string; icon: typeof Truck; text: string; warn?: boolean }[] = [];
  if (b.team !== undefined)
    lines.push({
      key: "team",
      href: "/planning",
      icon: CalendarRange,
      text:
        b.team === null
          ? `Équipe : ${MISSING}`
          : b.team.midi + b.team.soir + b.team.open === 0
            ? "Équipe : aucun shift prévu aujourd'hui"
            : `Équipe : ${n(b.team.midi, "shift", "shifts")} le midi, ${n(b.team.soir, "shift", "shifts")} le soir${b.team.open ? ` · ${b.team.open} à pourvoir` : ""}`,
      warn: !!b.team?.open,
    });
  if (b.deliveries !== undefined)
    lines.push({
      key: "deliveries",
      href: "/achats/receptions",
      icon: Truck,
      text:
        b.deliveries === null
          ? `Livraisons : ${MISSING}`
          : `Livraisons : ${b.deliveries.today.length ? b.deliveries.today.join(", ") : "aucune attendue aujourd'hui"}${b.deliveries.late ? ` · ${n(b.deliveries.late, "en retard", "en retard")}` : ""}`,
      warn: !!b.deliveries?.late,
    });
  if (!lines.length) return null;
  return (
    <section
      aria-label="Aujourd'hui"
      className="mb-5 rounded-panel border border-border bg-surface p-3 sm:p-4"
      data-briefing
    >
      <p className="mb-1.5 text-meta font-semibold text-muted">Aujourd&apos;hui</p>
      <ul className="space-y-1">
        {lines.map((l) => (
          <li key={l.key}>
            <Link
              href={l.href}
              className="flex min-h-11 items-center gap-2.5 rounded-btn px-1 text-sm text-fg hover:bg-surface-2"
              data-briefing-line={l.key}
            >
              <l.icon className={`h-4 w-4 shrink-0 ${l.warn ? "text-warning" : "text-muted"}`} aria-hidden />
              <span className="min-w-0">{l.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

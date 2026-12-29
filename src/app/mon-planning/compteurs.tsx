/** Mon planning : heures du mois, bande d'heures et congés en un coup d'œil. */
import Link from "next/link";
import { fmtHours, shortDate } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import type { myCounters } from "@/lib/services/team/my-counters";
import { fmtDays, isNegative } from "@/lib/team/leave";
import { signedHours } from "./heures/format";

type Tuile = { label: string; value: string; sub: string; tone?: "danger" };

/** Tuiles à montrer, selon ce que le salarié a (v0.395) ; le détail est dans l'onglet Heures. */
export function tuiles(counters: Awaited<ReturnType<typeof myCounters>>): Tuile[] {
  const tiles: Tuile[] = [];
  if (counters?.month) {
    const m = counters.month;
    // Audit RH R-15 : rien de publié ce mois → heures du contrat plutôt que « 0 h ».
    const pending = m.total === 0 && m.unpublished > 0 && m.contractMonth !== null;
    tiles.push({
      // v0.679 : le mois en titre (« Heures décembre » était coupé sur iPhone), « heures » passe dessous.
      label: (() => {
        const mo = m.label.split(" ")[0] ?? "";
        return mo.charAt(0).toUpperCase() + mo.slice(1);
      })(),
      value: fmtHours(pending ? m.contractMonth! : m.total),
      sub: pending
        ? "heures au contrat"
        : m.validated
          ? `${fmtHours(m.validated)} validées`
          : m.clocked && !m.planned
            ? "heures pointées"
            : "heures prévues",
    });
  }
  if (counters?.bank)
    tiles.push({
      label: "Bande d'heures",
      value: signedHours(counters.bank.balance),
      sub: `au ${shortDate(counters.bank.until)}`,
    });
  if (counters?.leave?.cp.eligible)
    tiles.push({
      label: "Congés",
      value: fmtDays(counters.leave.cp.total),
      sub: "disponibles",
      tone: isNegative(counters.leave.cp.total) ? "danger" : undefined,
    });
  return tiles;
}

/** Une à trois tuiles, vers le détail des heures. */
export function Compteurs({ tiles }: { tiles: Tuile[] }) {
  return (
    <div className="@container mb-3">
      <Link
        href="/mon-planning/heures"
        className={cn(
          "grid gap-2 @max-[15rem]:grid-cols-1",
          tiles.length === 3 ? "grid-cols-3" : tiles.length === 2 ? "grid-cols-2" : "grid-cols-1",
        )}
        data-my-counters
        aria-label="Voir mes heures et compteurs"
      >
        {/* 320 px : « 195h55 » passait à la ligne au milieu du nombre. */}
        {tiles.map((t) => (
          <span
            key={t.label}
            className="min-w-0 rounded-2xl border border-border bg-surface px-2.5 py-2 @max-[20rem]:px-2 shadow-xs hover:border-border-strong"
          >
            <span className="block truncate text-xs font-medium tracking-[-0.02em] text-muted">{t.label}</span>
            <span
              className={cn(
                "num block whitespace-nowrap text-lg font-bold leading-tight tracking-[-0.02em] @max-[20rem]:text-base",
                t.tone === "danger" ? "text-danger" : "text-fg",
              )}
            >
              {t.value}
            </span>
            <span className="block truncate text-xs text-muted">{t.sub}</span>
          </span>
        ))}
      </Link>
    </div>
  );
}

import type { ReactNode } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { founderSummary } from "@/lib/platform/founder-summary";
import type { CheckStatus } from "@/lib/services/platform/supervision";
import { num } from "./tabs";

const HEALTH: Record<CheckStatus, { tone: "success" | "warning" | "danger" | "neutral"; label: string }> = {
  ok: { tone: "success", label: "Tout va bien" },
  attention: { tone: "warning", label: "À surveiller" },
  panne: { tone: "danger", label: "En panne" },
  inconnu: { tone: "neutral", label: "Non mesuré" },
};

/** Chiffres du fondateur (AD-16) : vrais restaurants seulement, santé du site, inscriptions et modules choisis. */
export function FounderNumbers({
  sum,
  health,
  signupOpen,
  newHref,
}: {
  sum: ReturnType<typeof founderSummary>;
  health: CheckStatus;
  signupOpen: boolean;
  newHref: string;
}) {
  const stats: { label: string; value: ReactNode; hint?: string; href?: string }[] = [
    {
      label: "Restaurants inscrits",
      value: num(sum.restaurants),
      hint: [
        pluriel(num(sum.establishments), "établissement"),
        sum.suspended ? pluriel(num(sum.suspended), "suspendu") : "",
        sum.closing ? pluriel(num(sum.closing), "suppression prévue", "suppressions prévues") : "",
      ]
        .filter(Boolean)
        // Le nombre reste avec son mot quand la ligne passe à la suivante.
        .map((x) => x.replace(" ", "\u00a0"))
        .join(" · "),
    },
    { label: "Nouveaux cette semaine", value: num(sum.newThisWeek), href: newHref },
    {
      label: "Santé du site",
      value: <Badge tone={HEALTH[health].tone}>{HEALTH[health].label}</Badge>,
      href: "/plateforme/site",
    },
    {
      label: "Inscriptions",
      value: signupOpen ? <Badge tone="success">Ouvertes</Badge> : <Badge tone="warning">Fermées</Badge>,
      href: "/plateforme/site",
    },
  ];
  return (
    <section aria-label="ALTAIR en chiffres" className="mb-6" data-founder-summary>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((x) => {
          const body = (
            <>
              <p className="text-xs text-muted">{x.label}</p>
              <div className="num mt-0.5 text-2xl font-semibold text-fg">{x.value}</div>
              {x.hint && <p className="mt-0.5 text-xs text-muted">{x.hint}</p>}
            </>
          );
          const cls = "block rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3";
          return x.href ? (
            <Link key={x.label} href={x.href} className={`${cls} hover:border-accent`}>
              {body}
            </Link>
          ) : (
            <div key={x.label} className={cls}>
              {body}
            </div>
          );
        })}
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-1.5 text-sm text-muted" data-founder-modules>
        <span className="font-medium text-fg">Modules choisis :</span>
        {sum.modules.length
          ? sum.modules.map((m) => (
              <span key={m.code} className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs">
                {m.label} <span className="num font-semibold text-fg">{m.count}</span>
              </span>
            ))
          : "aucun pour l'instant"}
      </p>
    </section>
  );
}

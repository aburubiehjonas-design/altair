import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import {
  isModuleStarted,
  visibleModules,
  MODULE_STATUSES,
  MODULE_STATUS_HELP,
  MODULE_STATUS_LABEL,
  type ModuleStatus,
} from "@/lib/modules/registry";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { moduleVisible, viewOf } from "@/lib/modules/packs";

export const metadata: Metadata = { title: "État des modules" };

const TONE: Record<ModuleStatus, "neutral" | "accent" | "success" | "warning" | "info"> = {
  not_developed: "neutral",
  in_development: "info",
  developed: "info",
  awaiting_api: "warning",
  awaiting_regulatory: "warning",
  tested: "accent",
  production: "success",
};

/** État de chaque module, lu dans le registre (src/lib/modules/registry.ts) : les 7 statuts du cahier des charges. */
export default async function ModulesPage() {
  const s0 = await requirePage();
  // Seuls les modules proposés à ce compte (packs choisis, Finance et Pilotage masqués pour l'instant).
  const view = viewOf(s0.org);
  const list = visibleModules().filter((m) => moduleVisible(m.slug, view));
  const counts = MODULE_STATUSES.map((s) => ({ s, n: list.filter((m) => m.status === s).length })).filter(
    (c) => c.n > 0,
  );
  // Audit total v0.700 AX-02 (v0.702) : les statuts de développement (« Développée », « Testée », phases, §) sont
  // internes ; un restaurant voit seulement ses modules, ouverts ou pas encore disponibles. L'admin ALTAIR garde tout.
  if (!s0.user.platformAdmin)
    return (
      <>
        <PageHeader title="Mes modules" meta="Les modules de votre abonnement. Touchez un module pour l'ouvrir." />
        <Card>
          <ul className="divide-y divide-border" data-modules-client>
            {list.map((m) => (
              <li key={m.slug} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3">
                <Link href={m.href} className="font-medium text-fg hover:text-accent">
                  {m.label}
                </Link>
                <Badge tone={isModuleStarted(m) ? "success" : "neutral"}>
                  {isModuleStarted(m) ? "Ouvert" : "Pas encore disponible"}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      </>
    );
  return (
    <>
      <PageHeader
        eyebrow="Suivi du développement"
        title="État des modules"
        description="Chaque module affiche son statut réel, issu du registre d'ALTAIR. Un module « Non développée » n'a qu'une page d'information."
      />
      <Card className="mb-6">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {MODULE_STATUSES.map((s) => (
            <li key={s} className="flex flex-col items-start gap-1 sm:flex-row sm:gap-2">
              <Badge tone={TONE[s]}>{MODULE_STATUS_LABEL[s]}</Badge>
              <span className="text-muted">{MODULE_STATUS_HELP[s]}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">
          {counts.map((c) => `${MODULE_STATUS_LABEL[c.s]} : ${c.n}`).join(" · ")}
        </p>
      </Card>
      <Card>
        <ul className="divide-y divide-border">
          {list.map((m) => (
            <li key={m.slug} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <Link href={m.href} className="font-medium text-fg hover:text-accent max-sm:w-full sm:w-64 sm:shrink-0">
                {m.label}
              </Link>
              <Badge tone={TONE[m.status]} title={MODULE_STATUS_HELP[m.status]}>
                {MODULE_STATUS_LABEL[m.status]}
              </Badge>
              <span className="text-xs text-muted">
                {m.group} · phase {m.phase} · §{m.specSection}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

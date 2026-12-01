import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { visibleModules, MODULE_STATUSES, MODULE_STATUS_HELP, MODULE_STATUS_LABEL, type ModuleStatus } from "@/lib/modules/registry";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "État des modules" };

const TONE: Record<ModuleStatus, "neutral" | "accent" | "success" | "warning" | "info"> = {
  not_developed: "neutral", in_development: "info", developed: "info", awaiting_api: "warning",
  awaiting_regulatory: "warning", tested: "accent", production: "success",
};

/** État de chaque module, lu dans le registre (src/lib/modules/registry.ts) : les 7 statuts du cahier des charges. */
export default async function ModulesPage() {
  await requirePage();
  const counts = MODULE_STATUSES.map((s) => ({ s, n: visibleModules().filter((m) => m.status === s).length })).filter((c) => c.n > 0);
  return (
    <>
      <PageHeader eyebrow="Suivi du développement" title="État des modules" description="Chaque module affiche son statut réel, issu du registre d'ALTAIR. Un module « Non développée » n'a qu'une page d'information." />
      <Card className="mb-4">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {MODULE_STATUSES.map((s) => (
            <li key={s} className="flex items-start gap-2"><Badge tone={TONE[s]}>{MODULE_STATUS_LABEL[s]}</Badge><span className="text-muted">{MODULE_STATUS_HELP[s]}</span></li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">{counts.map((c) => `${MODULE_STATUS_LABEL[c.s]} : ${c.n}`).join(" · ")}</p>
      </Card>
      <Card>
        <ul className="divide-y divide-border">
          {visibleModules().map((m) => (
            <li key={m.slug} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <Link href={m.href} className="min-w-40 font-medium text-fg hover:text-accent">{m.label}</Link>
              <Badge tone={TONE[m.status]} title={MODULE_STATUS_HELP[m.status]}>{MODULE_STATUS_LABEL[m.status]}</Badge>
              <span className="text-xs text-muted">{m.group} · phase {m.phase} · §{m.specSection}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

/** Plan de nettoyage : les zones et leurs postes. */
import { heure } from "@/lib/haccp/now";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { cleaningFrequencyLabel } from "@/lib/haccp/rules";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { Controls } from "./boutons";

type Plan = Awaited<ReturnType<typeof cleaningPlan>>;

export function Zone({ zone, tasks, active, base }: Plan[number] & { active: Plan; base: string }) {
  const zi = active.findIndex((z) => z.zone.id === zone.id);
  const live = tasks.filter((t) => !t.archivedAt);
  return (
    <Card className={zone.archivedAt ? "ligne-annulee" : undefined}>
      <CardTitle
        wrap
        action={
          <Controls
            kind="zone"
            id={zone.id}
            name={zone.name}
            archived={!!zone.archivedAt}
            first={zi <= 0}
            last={zi === active.length - 1}
            editHref={`${base}&zone=${zone.id}`}
          />
        }
      >
        {zone.name}
        {zone.archivedAt && <Badge className="ml-2">Retirée</Badge>}
      </CardTitle>
      <ul className="divide-y divide-border/60">
        {tasks.map((t) => (
          <Poste key={t.id} t={t} zone={zone} live={live} base={base} />
        ))}
        {!tasks.length && <li className="py-2 text-sm text-muted">Aucun poste.</li>}
      </ul>
    </Card>
  );
}

function Poste({
  t,
  zone,
  live,
  base,
}: {
  t: Plan[number]["tasks"][number];
  zone: Plan[number]["zone"];
  live: Plan[number]["tasks"];
  base: string;
}) {
  const ti = live.findIndex((x) => x.id === t.id);
  return (
    <li
      // Tour 3 (HACCP 100/100) : au téléphone, les boutons passent sous le nom au lieu de le serrer
      // sur un tiers de la largeur (page de 3 800 px).
      className={`flex flex-col py-2.5 first:pt-0 last:pb-0 max-sm:pb-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${t.archivedAt ? "ligne-annulee" : ""}`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {t.name}
          {t.archivedAt && <Badge className="ml-2">Retiré</Badge>}
        </p>
        <p className="text-xs text-muted">
          {cleaningFrequencyLabel(t.frequency)}
          {t.method ? ` · ${t.method}` : ""}
          {t.dueBy ? ` · avant ${heure(t.dueBy)}` : ""}
        </p>
      </div>
      {!zone.archivedAt && (
        <Controls
          kind="task"
          id={t.id}
          name={t.name}
          archived={!!t.archivedAt}
          first={ti <= 0}
          last={ti === live.length - 1}
          editHref={`${base}&poste=${t.id}`}
        />
      )}
    </li>
  );
}

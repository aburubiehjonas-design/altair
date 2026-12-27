import Link from "next/link";
import { describeAction, entityLabel } from "@/lib/compliance/journal-labels";
import { SAFE_TABLE } from "@/lib/platform/db-catalog";
import { dateFr } from "../tabs";
import { CHANNEL_SHORT, shortId } from "./format";

export type DbEvent = {
  id?: string;
  action: string;
  entityType?: string;
  entityId: string | null;
  at: Date;
  who: string | null;
  org: string | null;
  orgId?: string | null;
  source: string | null;
  changed?: string[] | null;
};

const FIELDS_SHOWN = 6;
const hour = (d: Date) => d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", timeStyle: "short" });

/** Le même geste répété à la suite tient sur une ligne, avec toutes ses heures. */
type Repeated = DbEvent & { times: string[] };
const signature = (e: DbEvent) =>
  JSON.stringify([e.action, e.entityType, e.entityId, e.who, e.org, e.source, e.changed]);
export const sameEvent = (a: DbEvent, b: DbEvent) => signature(a) === signature(b);

/** Événements du journal regroupés par jour : ce qui s'est passé en clair, puis qui, chez quel client et par quel canal. */
export function DbEventList({ events }: { events: DbEvent[] }) {
  const days: { day: string; list: Repeated[] }[] = [];
  for (const e of events) {
    const day = dateFr(new Date(e.at));
    const last = days.at(-1);
    const times = [hour(new Date(e.at))];
    if (last?.day !== day) days.push({ day, list: [{ ...e, times }] });
    else if (sameEvent(last.list.at(-1)!, e)) last.list.at(-1)!.times.push(...times);
    else last.list.push({ ...e, times });
  }
  return (
    <div className="grid gap-5" data-db-events>
      {days.map(({ day, list }) => (
        <section key={day}>
          <h3 className="mb-1 text-sm font-semibold text-fg">{day}</h3>
          <ul className="divide-y divide-border">
            {list.map((e, i) => (
              <li key={e.id ?? i} className="flex gap-3 py-2.5">
                <span className="w-12 shrink-0 text-sm tabular-nums text-muted">{e.times[0]}</span>
                <div className="grid min-w-0 flex-1 gap-1 lg:grid-cols-3">
                  <div className="min-w-0 lg:col-span-2">
                    <p className="text-sm font-medium text-fg">
                      {describeAction(e.action).label}
                      {e.times.length > 1 ? <span className="tabular-nums"> × {e.times.length}</span> : null}
                      {e.entityType ? (
                        <span className="font-normal text-muted">
                          {" "}
                          · {entityLabel(e.entityType)}
                          {e.entityId ? (
                            <>
                              {" "}
                              {e.entityType === "db_table" && SAFE_TABLE.test(e.entityId) ? (
                                <Link
                                  href={`/plateforme/base-de-donnees/${e.entityId}`}
                                  className="underline underline-offset-2 hover:text-accent pointer-coarse:inline-block pointer-coarse:py-1"
                                >
                                  {e.entityId}
                                </Link>
                              ) : (
                                shortId(e.entityId)
                              )}
                            </>
                          ) : null}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted wrap-anywhere">
                      <span className="font-mono">{e.action}</span>
                      {e.changed?.length ? (
                        <>
                          {" · champs : "}
                          {e.changed.slice(0, FIELDS_SHOWN).join(", ")}
                          {e.changed.length > FIELDS_SHOWN ? "…" : ""}
                        </>
                      ) : null}
                      {e.times.length > 1 ? ` · à ${[...new Set(e.times)].join(", ")}` : ""}
                    </p>
                  </div>
                  <p className="text-sm text-muted lg:text-right">
                    <span className="text-fg">{e.who ?? "Système"}</span> ·{" "}
                    {e.org && e.orgId ? (
                      <Link
                        href={`/plateforme/${e.orgId}`}
                        className="underline underline-offset-2 hover:text-accent pointer-coarse:inline-block pointer-coarse:py-1"
                      >
                        {e.org}
                      </Link>
                    ) : (
                      (e.org ?? "Plateforme")
                    )}{" "}
                    · {e.source ? (CHANNEL_SHORT[e.source] ?? e.source) : "Canal non précisé"}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

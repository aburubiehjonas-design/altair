import { Card } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { when, type FinDeMois } from "./fin-donnees";

/** Jusqu'à ce nombre de salariés, les corrections sont déjà dépliées. */
const OUVERTS = 3;

/** Variables changées depuis le dernier envoi, rangées par salarié. */
export function ModifieDepuis({ m }: { m: FinDeMois }) {
  const { v } = m;
  const groupes = new Map<string, typeof v.changes>();
  for (const c of v.changes) groupes.set(c.employeeId, [...(groupes.get(c.employeeId) ?? []), c]);
  const parSalarie = [...groupes];
  return (
    <section className="mb-6" aria-labelledby="fm-changes">
      <h2 id="fm-changes" className="mb-2 text-lead font-semibold">
        4. Modifié depuis l&apos;envoi
      </h2>
      {!v.changes.length ? (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted" data-changes-empty>
          Rien.
        </p>
      ) : (
        <Card className="!p-0">
          {/* Une ligne par salarié, à ouvrir : au téléphone, une carte par variable faisait défiler une trentaine d'écrans. */}
          <ul className="divide-y divide-border" data-changes>
            {parSalarie.map(([id, l]) => (
              <li key={id}>
                <details open={parSalarie.length <= OUVERTS}>
                  <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2 text-sm">
                    <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{l[0]!.name}</span>
                    <span className="shrink-0 text-xs text-muted">{pluriel(l.length, "correction")}</span>
                  </summary>
                  <dl className="space-y-2 px-4 pb-3 text-xs">
                    {l.map((c) => (
                      <div
                        key={c.field}
                        className="sm:grid sm:grid-cols-[12rem_1fr] sm:gap-3"
                        data-change={`${c.name}:${c.field}`}
                      >
                        <dt className="text-muted">{c.label}</dt>
                        <dd className="[overflow-wrap:anywhere]">
                          <span className="sr-only">Envoyé : </span>
                          <span className={c.before ? "text-muted line-through" : "text-muted"}>
                            {c.before || "Vide"}
                          </span>
                          <span aria-hidden> → </span>
                          <span className="sr-only">, aujourd&apos;hui : </span>
                          <span className="font-semibold">{c.after || "Vide"}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

/** Chaque envoi, avec le fichier tel qu'il est parti. */
export function Envois({ m }: { m: FinDeMois }) {
  const { v, q } = m;
  return (
    <section aria-labelledby="fm-history">
      <h2 id="fm-history" className="mb-2 text-lead font-semibold">
        Envois
      </h2>
      <Card>
        <ul className="divide-y divide-border text-sm" data-versions>
          {v.versions.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-version={x.version}>
              <span>
                <b>Version {x.version}</b> · {when(x.sentAt)} par {x.by}
                {x.note ? ` · ${x.note}` : ""}
                {x.openChecks.length ? (
                  <span className="text-warning"> · envoyé avec : {x.openChecks.join(", ")}</span>
                ) : null}
              </span>
              {v.sensitive && (
                <a
                  href={`/rh/fin-de-mois/variables?${q}&version=${x.version}`}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Excel envoyé
                </a>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

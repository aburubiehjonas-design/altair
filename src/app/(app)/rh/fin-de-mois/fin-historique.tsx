import { cn } from "@/components/ui/cn";
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, tableClass } from "@/components/ui/primitives";
import { when, type FinDeMois } from "./fin-donnees";

/** Variables changées depuis le dernier envoi. */
export function ModifieDepuis({ m }: { m: FinDeMois }) {
  const { v } = m;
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
          <div className="overflow-x-auto">
            <PhoneTable className={cn(tableClass, "text-xs")} data-changes>
              <thead>
                <tr>
                  <th>Salarié</th>
                  <th>Variable</th>
                  <th>Envoyé</th>
                  <th>Aujourd&apos;hui</th>
                </tr>
              </thead>
              <tbody>
                {v.changes.map((c) => (
                  <tr key={`${c.employeeId}-${c.field}`} data-change={`${c.name}:${c.field}`}>
                    <td className="whitespace-nowrap font-medium">{c.name}</td>
                    <td>{c.label}</td>
                    <td className="text-muted line-through">{c.before || "—"}</td>
                    <td className="font-semibold">{c.after || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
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

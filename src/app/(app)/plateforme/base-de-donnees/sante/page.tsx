import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2, CircleAlert, Info, XCircle } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform";
import { RLS_EXEMPT, dbHealth, dbViews } from "@/lib/services/db-explorer";
import { Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../../tabs";
import { READ_ONLY_NOTE, num } from "../format";

export const metadata: Metadata = { title: "Administration ALTAIR · Santé de la base" };
export const dynamic = "force-dynamic";

const ICON = { ok: [CheckCircle2, "text-success", "Respecté"], warning: [CircleAlert, "text-warning", "À regarder"], danger: [XCircle, "text-danger", "À corriger"], info: [Info, "text-info", "Pas encore mesuré"] } as const;

/** Santé et homogénéité de la base en ligne (lot 4 Base de données, v0.491) : règles du test db-regles mesurées en direct. */
export default async function DatabaseHealthPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [h, views] = await Promise.all([dbHealth(s.user.id), dbViews(s.user.id)]);
  const ok = h.rules.filter((r) => r.tone === "ok").length;
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="bdd-sante" />
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <div className="grid gap-6" data-db-health>
        <Card>
          <CardTitle hint="Mesurées maintenant sur la base en ligne. Les mêmes règles sont vérifiées par un test avant chaque mise à jour : une nouvelle table qui ne les respecte pas est refusée.">
            {`Santé et homogénéité · ${ok}/${h.rules.length} règles respectées`}
          </CardTitle>
          <ul className="grid gap-3" data-db-rules>
            {h.rules.map((r) => {
              const [Icon, color, label] = ICON[r.tone];
              return (
                <li key={r.key} className="flex gap-3 rounded-xl border border-border p-4" data-rule={r.key} data-tone={r.tone}>
                  <Icon className={`mt-0.5 size-5 shrink-0 ${color}`} aria-hidden />
                  <div className="min-w-0">
                    <p className="font-semibold text-fg">{r.label} <span className={`text-meta font-medium ${color}`}>· {label}{r.count && r.tone !== "ok" ? ` (${num(r.count)})` : ""}</span></p>
                    <p className="text-sm text-muted">{r.why}</p>
                    {r.examples.length && r.tone !== "ok" ? <p className="mt-1 break-all font-mono text-xs text-muted">{r.examples.join(", ")}</p> : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-sm text-muted">{num(h.personal)} colonnes personnelles et {num(h.secret)} colonnes secrètes repérées par leur nom. Tables partagées hors cloisonnement, toujours filtrées par les services : {Object.entries(RLS_EXEMPT).map(([t, why]) => `${t} (${why})`).join(" ; ")}.</p>
        </Card>
        <Card>
          <CardTitle hint="Chaque ouverture d'une fiche de table est inscrite au journal de la plateforme (une fois par heure et par table).">Consultations de la base</CardTitle>
          {views.length ? (
            <table className={tableClass}>
              <caption className="sr-only">Dernières fiches de table ouvertes</caption>
              <thead><tr><th scope="col">Quand</th><th scope="col">Qui</th><th scope="col">Table</th></tr></thead>
              <tbody>{views.map((v, i) => <tr key={i}><td>{dateTimeFr(v.at)}</td><td>{v.who ?? "Compte supprimé"}</td><td className="font-mono text-xs">{v.table}</td></tr>)}</tbody>
            </table>
          ) : <p className="text-sm text-muted">Aucune fiche ouverte pour l&apos;instant.</p>}
        </Card>
      </div>
    </>
  );
}

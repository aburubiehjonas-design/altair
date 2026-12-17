import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { dbActivity } from "@/lib/services/platform/db-explorer";
import {
  CUBE_MAX_COLUMNS,
  CUBE_MAX_ROWS,
  CUBE_PERIODS,
  cubeCatalog,
  formatMeasure,
  runCube,
} from "@/lib/services/platform/db-cube";
import { Card, CardTitle, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { PlatformTabs } from "../../tabs";
import { READ_ONLY_NOTE } from "../format";

export const metadata: Metadata = { title: "Administration ALTAIR · Cube de données" };
export const dynamic = "force-dynamic";

type Sp = { sujet?: string; lignes?: string; colonnes?: string; mesure?: string; mois?: string; org?: string };

/**
 * Cube de données (lot 5 Base de données, v0.493) : deux dimensions au choix sur l'activité, les achats, les relevés HACCP
 * ou les heures planifiées, toutes organisations, lecture seule, export Excel.
 */
export default async function DatabaseCubePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const catalog = cubeCatalog();
  const [c, act] = await Promise.all([
    runCube(s.user.id, { ...sp, mois: Number(sp.mois) || undefined }),
    dbActivity(s.user.id, { limit: 1 }),
  ]);
  const subject = catalog.find((x) => x.key === c.subject.key)!;
  const shownCols = c.cols.slice(0, CUBE_MAX_COLUMNS);
  const shownRows = c.rows.slice(0, CUBE_MAX_ROWS);
  const fmt = (v: string | null) => formatMeasure(c.measure.kind, v);
  const params = new URLSearchParams({
    sujet: c.subject.key,
    lignes: c.rowDim.key,
    colonnes: c.colDim.key,
    mesure: c.measure.key,
    mois: String(c.months),
    ...(sp.org ? { org: sp.org } : {}),
  });

  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="bdd-cube" />
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <div className="grid gap-6" data-db-cube>
        <Card>
          <CardTitle
            hint={`${subject.hint} Choisissez ce qui va en lignes et en colonnes. Les totaux sont calculés par la base, au centime près.`}
            action={
              <a className={buttonClass("secondary", "sm")} href={`/plateforme/base-de-donnees/cube/export?${params}`}>
                <Download className="size-4" aria-hidden />
                Excel
              </a>
            }
          >
            Cube de données
          </CardTitle>
          <form className="flex flex-wrap items-end gap-2" method="get">
            <label className="grid gap-1 text-meta text-muted">
              Sujet
              <Select name="sujet" defaultValue={c.subject.key}>
                {catalog.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid gap-1 text-meta text-muted">
              En lignes
              <Select name="lignes" defaultValue={c.rowDim.key}>
                {subject.dims.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid gap-1 text-meta text-muted">
              En colonnes
              <Select name="colonnes" defaultValue={c.colDim.key}>
                {subject.dims.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid gap-1 text-meta text-muted">
              Mesure
              <Select name="mesure" defaultValue={c.measure.key}>
                {subject.measures.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid gap-1 text-meta text-muted">
              Période
              <Select name="mois" defaultValue={String(c.months)}>
                {CUBE_PERIODS.map((m) => (
                  <option key={m} value={m}>
                    {m === 1 ? "Ce mois-ci" : `${m} derniers mois`}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid gap-1 text-meta text-muted">
              Client
              <Select name="org" defaultValue={sp.org ?? ""}>
                <option value="">Tous les clients</option>
                {act.orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </label>
            <button className={buttonClass("primary", "sm")} type="submit">
              Calculer
            </button>
          </form>
          <p className="mt-2 text-meta text-muted">
            Changer de sujet remet les lignes et colonnes par défaut si elles n&apos;existent pas pour ce sujet.
          </p>
        </Card>

        <Card>
          <CardTitle
            hint={`${c.measure.label} · ${c.rowDim.label} en lignes, ${c.colDim.label} en colonnes · depuis le ${c.since.toLocaleDateString("fr-FR")}`}
          >
            {`Total : ${c.total === null ? "0" : fmt(c.total)}`}
          </CardTitle>
          {c.rows.length ? (
            <>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <caption className="sr-only">
                    {c.measure.label} par {c.rowDim.label} et {c.colDim.label}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{c.rowDim.label}</th>
                      {shownCols.map((x) => (
                        <th key={x.key} scope="col" className="text-right whitespace-nowrap">
                          {x.label}
                        </th>
                      ))}
                      <th scope="col" className="text-right">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.map((r) => (
                      <tr key={r.key}>
                        <th scope="row" className="text-left font-medium">
                          {r.label}
                        </th>
                        {shownCols.map((x) => (
                          <td key={x.key} className="text-right tabular-nums whitespace-nowrap">
                            {fmt(c.cell(r.key, x.key))}
                          </td>
                        ))}
                        <td className="text-right font-semibold tabular-nums whitespace-nowrap">{fmt(r.total)}</td>
                      </tr>
                    ))}
                    <tr>
                      <th scope="row" className="text-left font-semibold">
                        Total
                      </th>
                      {shownCols.map((x) => (
                        <td key={x.key} className="text-right font-semibold tabular-nums whitespace-nowrap">
                          {fmt(x.total)}
                        </td>
                      ))}
                      <td className="text-right font-semibold tabular-nums whitespace-nowrap">{fmt(c.total)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {c.cols.length > shownCols.length || c.rows.length > shownRows.length ? (
                <p className="mt-2 text-meta text-muted">
                  Écran limité à {CUBE_MAX_ROWS} lignes et {CUBE_MAX_COLUMNS} colonnes ({c.rows.length} ×{" "}
                  {c.cols.length} au total) : l&apos;export Excel contient tout, et les totaux couvrent tout.
                </p>
              ) : null}
            </>
          ) : (
            <EmptyState title="Rien sur cette période">Aucune donnée pour ce sujet et ces filtres.</EmptyState>
          )}
        </Card>
      </div>
    </>
  );
}

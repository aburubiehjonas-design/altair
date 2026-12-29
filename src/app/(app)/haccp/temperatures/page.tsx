import { Ensuite } from "@/components/ui/ensuite";
import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { Download } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listReadings, readingCounts } from "@/lib/services/haccp/haccp-temperatures";
import { Alert, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { ScopeFilter } from "@/components/shell/period-filter";
import { serviceDay } from "@/lib/haccp/service-time";
import { loadScope } from "../../scope-data";
import { nombre } from "@/lib/format/nombre";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";
import { fiche, ligne } from "./releves";

/** VIS-06 : 100 relevés par page. */
const PAGE_SIZE = 100;

export const metadata: Metadata = { title: "Historique des températures" };

export default async function TemperaturesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";
  const scope = await loadScope(s.ctx, sp, { today: serviceDay(new Date()), trenteJours: true });
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const equipmentId = one("eq") || null;
  const nc = one("nc") === "1";
  const filter = { equipmentId, nonConformOnly: nc };
  const [n, eqs] = await Promise.all([
    readingCounts(s.ctx, scope.establishmentIds, scope.period, filter),
    listEquipment(s.ctx, scope.establishmentIds, { includeArchived: true }),
  ]);
  const { page, pages, debut } = pageDemandee(one("p"), n.total, PAGE_SIZE);
  const shown = await listReadings(s.ctx, scope.establishmentIds, scope.period, {
    ...filter,
    limit: PAGE_SIZE,
    offset: debut,
  });
  const duree = { e: scope.selection, from: scope.period.from, to: scope.period.to };
  const periode = new URLSearchParams(duree).toString();
  const qs = new URLSearchParams({
    ...duree,
    ...(equipmentId ? { eq: equipmentId } : {}),
    ...(nc ? { nc: "1" } : {}),
  }).toString();
  const vue = { several: scope.establishmentIds.length > 1, canManage };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Historique des températures"
        description="Historique complet des relevés. Un relevé ne se modifie pas : en cas d'erreur, il est annulé avec un motif et reste visible."
        actions={
          <ScopeFilter
            today={serviceDay(new Date())}
            action="/haccp/temperatures"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <form method="get" action="/haccp/temperatures" className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="e" value={scope.selection} />
        <input type="hidden" name="from" value={scope.period.from} />
        <input type="hidden" name="to" value={scope.period.to} />
        <div>
          <label htmlFor="t-eq" className="mb-1 block text-xs text-muted">
            Équipement
          </label>
          <select
            id="t-eq"
            name="eq"
            defaultValue={equipmentId ?? ""}
            className="h-10 min-w-48 rounded-btn border border-border px-3 pr-8 text-meta text-fg shadow-xs"
          >
            <option value="">Tous</option>
            {eqs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
                {e.archivedAt ? " (archivé)" : ""}
              </option>
            ))}
          </select>
        </div>
        <label className="flex min-h-11 items-center gap-2 px-1 text-meta font-medium text-fg">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]"
            name="nc"
            value="1"
            defaultChecked={nc}
          />
          Hors plage seulement
        </label>
        <button
          type="submit"
          className="h-10 rounded-btn border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
        >
          Filtrer
        </button>
        <a
          href={`/haccp/temperatures/export?${qs}`}
          className="ml-auto inline-flex h-10 items-center gap-2 rounded-btn border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
        >
          <Download className="h-4 w-4" aria-hidden />
          Export Excel
        </a>
      </form>
      <Card id="registre" className="scroll-mt-20">
        <p className="mb-3 text-xs text-muted">
          {pluriel(nombre(n.total - n.cancelled), "relevé")} · {nombre(n.nonConform)} hors plage
          {n.ecarts < n.nonConform
            ? ` (${pluriel(n.ecarts, "écart")}, une panne suivie par une sonde compte pour un)`
            : ""}
          {n.cancelled ? ` · ${pluriel(n.cancelled, "annulé")}` : ""}
        </p>
        {!n.total && (equipmentId || nc) ? (
          // C12-231 : un filtre qui ne trouve rien ne dit pas que les relevés n'ont pas été faits.
          <EmptyState title={nc ? "Aucun relevé hors plage" : "Aucun relevé pour cet équipement"}>
            Rien ne correspond au filtre sur ces dates.{" "}
            <LienIci href={`/haccp/temperatures?${periode}`} className="text-accent underline underline-offset-2">
              Voir tous les relevés
            </LienIci>
          </EmptyState>
        ) : !n.total ? (
          <EmptyState title="Aucun relevé sur la période">
            Rien pour l&apos;instant&nbsp;: aucun relevé n&apos;a été enregistré sur ces dates.{" "}
            {hasPermission(s.ctx, "haccp.record") && (
              <LienIci href="/haccp/releves" className="text-accent underline underline-offset-2">
                Faire les relevés
              </LienIci>
            )}
          </EmptyState>
        ) : (
          <>
            {/* Appli HACCP, tour 2 : au téléphone, la température et la conformité étaient hors de l'écran, à droite. */}
            <PhoneMore count={shown.length} tablet partout>
              <ul className="divide-y divide-border sm:hidden" data-readings-list>
                <StagedRows first={20} rows={shown.map((x) => fiche(x, vue))} />
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <Ensuite telephone>
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Date et heure</th>
                        <th>Équipement</th>
                        <th className="text-right">Température</th>
                        <th>Plage</th>
                        <th>Conformité</th>
                        <th>Fait par</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <StagedRows first={20} rows={shown.map((x) => ligne(x, vue))} />
                    </tbody>
                  </table>
                </Ensuite>
              </div>
            </PhoneMore>
          </>
        )}
        <Pager
          className="mt-4"
          page={page}
          pages={pages}
          label="Pages des relevés"
          href={(n) => `/haccp/temperatures?${qs}${n === 1 ? "" : `&p=${n}`}#registre`}
        />
      </Card>
    </>
  );
}

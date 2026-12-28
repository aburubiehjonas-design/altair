import { bonLivraison } from "@/lib/haccp/bon-livraison";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { decisionLabel } from "@/lib/services/haccp/haccp-livraisons";
import { countReceptionControls, listReceptionControls } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { receptionGoodsLabel } from "@/lib/haccp/rules";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { PhoneMore } from "@/components/ui/phone-more";
import { ScopeFilter } from "@/components/shell/period-filter";
import { serviceDay } from "@/lib/haccp/service-time";
import { loadScope } from "../../scope-data";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pageDemandee } from "@/lib/format/pagination";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Contrôles à réception" };

/** Une année de livraisons tenait sur une page de 2,3 Mo, et s'arrêtait à 2 000 lignes (C10-138). */
const PAGE_SIZE = 50;

export default async function ReceptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { today: serviceDay(new Date()), trenteJours: true });
  const total = await countReceptionControls(s.ctx, scope.establishmentIds, scope.period);
  const { page, pages, debut } = pageDemandee(sp.p, total, PAGE_SIZE);
  const rows = total
    ? await listReceptionControls(s.ctx, scope.establishmentIds, scope.period, undefined, PAGE_SIZE, debut)
    : [];
  const qs = new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to }).toString();
  const newHref = `/haccp/receptions/nouvelle${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Contrôles à réception"
        description="Chaque livraison réceptionnée : fournisseur, bon de livraison, catégories, températures, conformité, action corrective. Une correction garde la version d'origine."
        actions={
          <>
            <ScopeFilter
              today={serviceDay(new Date())}
              action="/haccp/receptions"
              establishments={scope.establishments}
              selected={scope.selection}
              from={scope.period.from}
              to={scope.period.to}
            />
            <div className="flex flex-wrap gap-2 self-end">
              <a href={`/haccp/receptions/export?${qs}`} className={buttonClass("secondary")}>
                <Download className="h-4 w-4" aria-hidden />
                Export Excel
              </a>
              {hasPermission(s.ctx, "haccp.record") && (
                <Link href={newHref} className={buttonClass()}>
                  <Plus className="h-4 w-4" aria-hidden />
                  Nouvelle réception
                </Link>
              )}
            </div>
          </>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <Card className="has-[>.border-dashed]:border-0 has-[>.border-dashed]:bg-transparent has-[>.border-dashed]:p-0! has-[>.border-dashed]:shadow-none">
        {!rows.length ? (
          <EmptyState title="Aucun contrôle sur la période">
            Rien pour l&apos;instant&nbsp;: aucune livraison contrôlée n&apos;a été enregistrée sur ces dates.
          </EmptyState>
        ) : (
          <PhoneMore count={rows.length} step={10}>
            <div className="overflow-x-auto">
              <table data-cartes className={tableClass}>
                <thead>
                  <tr>
                    <th>Date et heure</th>
                    <th>Fournisseur</th>
                    <th>Livré, contrôles</th>
                    <th>Décision</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ control: c, by, establishmentName, lines, nonConformLines }) => (
                    <tr key={c.id} className={`hover:bg-surface-2 ${c.cancelledAt ? "ligne-annulee" : ""}`}>
                      <td className="num whitespace-nowrap">
                        {/* Tour 11 : lien de 44 px au doigt (17 px avant) ; pas de lien étendu à la ligne, Safari ignore « relative » sur un <tr>. */}
                        <Link
                          href={`/haccp/receptions/${c.id}`}
                          className="hover:text-accent pointer-coarse:-my-3 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                        >
                          {fmtDateTime(c.receivedAt)}
                        </Link>
                        <p className="text-xs font-normal text-muted">
                          {scope.establishmentIds.length > 1 ? `${establishmentName} · ${by}` : `par ${by}`}
                        </p>
                      </td>
                      <td data-label="Fournisseur" data-suite="">
                        <Link
                          href={`/haccp/receptions/${c.id}`}
                          className="hover:text-accent pointer-coarse:-my-3 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                        >
                          {c.supplierName}
                        </Link>
                        {c.deliveryNote && <p className="text-xs text-muted">{bonLivraison(c.deliveryNote)}</p>}
                      </td>
                      <td data-label="Livré, contrôles" data-suite="" className="text-sm">
                        {c.goods.length
                          ? c.goods.map(receptionGoodsLabel).join(", ")
                          : lines
                            ? pluriel(lines, "produit")
                            : "Sans détail des produits"}
                        {c.goods.length > 0 && lines > 0 && <span className="text-muted"> · {lines} T°</span>}
                        {/* C01-331 : camion sale ou problème noté sans produit en cause, la ligne ne disait pas « non conforme ». */}
                        {!c.conform && (
                          <span className="text-danger">
                            {" "}
                            ·{" "}
                            {nonConformLines
                              ? pluriel(nonConformLines, "non conforme", "non conformes")
                              : "non conforme"}
                          </span>
                        )}
                      </td>
                      <td data-label="Décision" data-etat>
                        {c.cancelledAt ? (
                          <Badge>{c.cancelReason?.startsWith("Corrigé") ? "Corrigé" : "Annulé"}</Badge>
                        ) : (
                          <Badge
                            tone={c.decision === "accepte" ? "success" : c.decision === "refuse" ? "danger" : "warning"}
                          >
                            {decisionLabel(c.decision)}
                          </Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PhoneMore>
        )}
      </Card>
      <Pager
        className="mt-4"
        page={page}
        pages={pages}
        label="Pages des contrôles à réception"
        href={(n) => `/haccp/receptions?${qs}${n > 1 ? `&p=${n}` : ""}`}
      />
    </>
  );
}

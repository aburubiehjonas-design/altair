import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { correctiveCounts, listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { gapEquipment } from "@/lib/services/compliance/maintenance-gaps";
import { congesOublies } from "@/lib/services/haccp/haccp-conges-oublies";
import { dureesDesEcarts } from "@/lib/services/haccp/haccp-pannes-sonde";
import { falseReadingGaps } from "@/lib/services/haccp/haccp-false-gaps";
import { Ailleurs } from "@/components/ui/ailleurs";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";
import { FalseGaps, ForgottenLeave, GapCard, ReportCard } from "./parties";

export const metadata: Metadata = { title: "Actions correctives HACCP" };

/** Vingt écarts par page : la liste entière dépassait 130 000 px et s'arrêtait à 500 sans le dire (audit 360° C01-061). */
const PAGE_SIZE = 20;

export default async function CorrectivePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const status = sp.vue === "closes" ? "closes" : "ouvertes";
  const oldest = status === "ouvertes" && sp.tri === "anciens";
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const counts = est ? await correctiveCounts(s.ctx, est.id) : { ouvertes: 0, closes: 0 };
  const { page, pages, debut } = pageDemandee(sp.p, counts[status], PAGE_SIZE);
  const rows = est
    ? await listCorrectiveActions(s.ctx, [est.id], { status, oldest, limit: PAGE_SIZE, offset: debut })
    : [];
  const pannes = await dureesDesEcarts(
    s.ctx,
    rows.map((r) => r.action),
  );
  const falseGaps =
    est && canManage && status === "ouvertes" ? new Set(await falseReadingGaps(s.ctx, est.id)) : new Set<string>();
  const leave = est && canManage && status === "ouvertes" ? await congesOublies(s.ctx, est.id) : [];
  const broken =
    est &&
    status === "ouvertes" &&
    hasPermission(s.ctx, "maintenance.report") &&
    hasPermission(s.ctx, "maintenance.view")
      ? await gapEquipment(
          s.ctx,
          est.id,
          rows.map((r) => r.action),
        )
      : null;
  const tab = (v: string, label: string) => (
    <Link
      href={`/haccp/actions-correctives?e=${est?.id ?? ""}${v === "ouvertes" ? "" : `&vue=${v}`}`}
      aria-current={status === v ? "page" : undefined}
      className={`rounded-btn border px-3 py-1.5 text-sm ${status === v ? "border-accent text-fg" : "border-border text-muted hover:text-fg"}`}
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Actions correctives"
        description="Chaque écart arrive ici tout seul. L'équipe dit ce qui a été fait, un responsable valide. Rien n'est jamais effacé."
        actions={
          <EstablishmentPicker
            action="/haccp/actions-correctives"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div id="registre" className="scroll-mt-20 space-y-4">
            <div className="flex gap-2">
              {tab("ouvertes", counts.ouvertes ? `À traiter (${counts.ouvertes})` : "À traiter")}
              {tab("closes", counts.closes ? `Closes (${counts.closes})` : "Closes")}
            </div>
            <Ailleurs
              here={est.id}
              restaurants={scope.establishments}
              count={async (id) => (await correctiveCounts(s.ctx, id)).ouvertes}
              label={(n) => `${pluriel(n, "écart")} à traiter`}
              href={(id) => `/haccp/actions-correctives?e=${id}`}
            />
            {status === "ouvertes" && pages > 1 && (
              <Link
                href={`/haccp/actions-correctives?e=${est.id}${oldest ? "" : "&tri=anciens"}#registre`}
                className="inline-block text-sm text-accent hover:underline"
              >
                {oldest ? "Voir les plus récents d'abord" : "Voir les plus anciens d'abord"}
              </Link>
            )}
            {falseGaps.size > 0 && <FalseGaps estId={est.id} count={falseGaps.size} />}
            {leave.length > 0 && <ForgottenLeave estId={est.id} periods={leave.slice(0, 3)} />}
            {!rows.length ? (
              <EmptyState title={status === "closes" ? "Aucune action close" : "Aucun écart à traiter"}>
                {status === "closes"
                  ? "Les actions closes apparaîtront ici avec l'action menée."
                  : "Le prochain écart détecté ou signalé arrivera ici."}
              </EmptyState>
            ) : (
              rows.map((row, i) => (
                <GapCard
                  key={row.action.id}
                  row={row}
                  panne={pannes.get(row.action.id)}
                  estId={est.id}
                  gap={broken?.get(row.action.id)}
                  open={i === 0}
                  canRecord={canRecord}
                  canManage={canManage}
                />
              ))
            )}
            <Pager
              page={page}
              pages={pages}
              label="Pages des actions correctives"
              href={(n) =>
                `/haccp/actions-correctives?${new URLSearchParams({
                  e: est.id,
                  ...(status === "closes" ? { vue: "closes" } : {}),
                  ...(oldest ? { tri: "anciens" } : {}),
                  ...(n > 1 ? { p: String(n) } : {}),
                })}#registre`
              }
            />
          </div>
          {canRecord && <ReportCard estId={est.id} />}
        </div>
      )}
    </>
  );
}

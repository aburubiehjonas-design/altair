import type { Metadata } from "next";
import Link from "next/link";
import { CalendarCheck, Camera, ClipboardCheck, Droplets, FileDown, Flame, History, ListChecks, ShieldAlert, Sparkles, Thermometer, Truck, Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { haccpDashboard } from "@/lib/services/haccp";
import { routineStats } from "@/lib/services/haccp-routines";
import { traceStats } from "@/lib/services/haccp-trace";
import { dayTasks } from "@/lib/services/tasks";
import { openCorrectiveCount } from "@/lib/services/haccp-corrective";
import { todayServicePlan } from "@/lib/services/haccp-service-plan";
import { openedProductsWatch } from "@/lib/services/haccp-opened";
import { Alert, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { BigLink, EstablishmentPicker, FreshBadge, fmtDateTime } from "./ui";
import { TabletHome } from "./tablet-home";

export const metadata: Metadata = { title: "HACCP" };

export default async function HaccpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  // Tablette HACCP de l'établissement : accueil en grandes tuiles, rien d'autre.
  if (s.tablet) return <TabletHome ctx={s.ctx} establishmentId={s.tablet.device.establishmentId} establishmentName={s.tablet.device.establishmentName} />;
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const all = scope.establishments.map((e) => e.id);
  const board = await haccpDashboard(s.ctx, all);
  const routines = new Map(await Promise.all(board.map(async (b) => [b.establishmentId, await routineStats(s.ctx, b.establishmentId)] as const)));
  const traces = new Map(await Promise.all(board.map(async (b) => [b.establishmentId, await traceStats(s.ctx, b.establishmentId)] as const)));
  const cur = board.find((b) => b.establishmentId === scope.selection) ?? board[0];
  const q = cur ? `?e=${cur.establishmentId}` : "";
  const rt = cur ? routines.get(cur.establishmentId)! : null;
  const tr = cur ? traces.get(cur.establishmentId)! : null;
  const canTasks = hasPermission(s.ctx, "tasks.view"), canReport = hasPermission(s.ctx, "maintenance.report");
  const tasksToday = cur && canTasks ? await dayTasks(s.ctx, cur.establishmentId) : null;
  const nc = cur ? cur.nonConform7d + rt!.nonConform7d + tr!.nonConform7d : 0;
  const [ca, service, opened] = cur ? await Promise.all([openCorrectiveCount(s.ctx, cur.establishmentId), todayServicePlan(s.ctx, cur.establishmentId), openedProductsWatch(s.ctx, cur.establishmentId)]) : [null, null, []];
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="HACCP du jour"
        description="Températures, réceptions, nettoyage, listes de contrôle, huiles, températures produit et traçabilité, faits sur téléphone par l'équipe. Chaque enregistrement est horodaté, signé par son auteur et ne peut pas être modifié."
        actions={<EstablishmentPicker action="/haccp" establishments={scope.establishments} selected={scope.selection} />} />
      {!cur ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          {canRecord && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <BigLink href={`/haccp/releves${q}`} title="Faire les relevés de température" hint={cur.today.equipment ? `${cur.today.done}/${cur.today.expected} relevés faits aujourd'hui` : "Aucun équipement suivi"} icon={<Thermometer className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/receptions/nouvelle${q}`} title="Contrôler une livraison" hint="Température, DLC, emballage, décision" icon={<Truck className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/nettoyage${q}`} title="Nettoyage" hint={rt!.cleaning.tasks ? `${rt!.cleaning.dueToday} poste(s) à faire` : "Plan de nettoyage à créer"} icon={<Sparkles className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/checklists${q}`} title="Listes de contrôle" hint={rt!.checklists.templates ? (rt!.checklists.notDoneToday.length ? `À faire : ${rt!.checklists.notDoneToday.join(", ")}` : "Toutes faites aujourd'hui") : "Listes de contrôle à créer"} icon={<ListChecks className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/huiles${q}`} title="Huiles de friture" hint={rt!.oils.fryers ? `${rt!.oils.fryers} bac(s)` : "Aucune friteuse"} icon={<Droplets className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/temperatures-produit${q}`} title="Températures produit" hint={tr!.productTemps.inProgress ? `${tr!.productTemps.inProgress} refroidissement(s) ou remise(s) en T° en cours` : "Refroidissement, remise en T°, cœur"} icon={<Flame className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/tracabilite${q}`} title="Traçabilité" hint="Photo de l'étiquette, lot, DLC, allergènes" icon={<Camera className="h-6 w-6" aria-hidden />} />
              {tasksToday && <BigLink href={`/taches${q}`} title="Tâches du jour" hint={tasksToday.tasks.length ? `${tasksToday.done}/${tasksToday.tasks.length} faites${tasksToday.late ? `, ${tasksToday.late} en retard` : ""}` : "Aucune tâche prévue"} icon={<ClipboardCheck className="h-6 w-6" aria-hidden />} />}
              {canReport && <BigLink href={`/maintenance/panne${q}`} title="Signaler une panne" hint="Équipement, gravité, photo" icon={<Wrench className="h-6 w-6" aria-hidden />} />}
              <BigLink href={`/haccp/suivi${q}`} title="Suivi par jour" hint="Fait / prévu, module par module, sur 7 jours" icon={<CalendarCheck className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/historique${q}`} title="Historique" hint="Recherche et export Excel par module" icon={<History className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/actions-correctives${q}`} title="Actions correctives" hint={ca!.open ? `${ca!.open} écart(s) à traiter` : "Aucun écart à traiter"} icon={<ShieldAlert className="h-6 w-6" aria-hidden />} />
            </div>
          )}
          {ca!.open > 0 && (
            <Alert tone="danger" title={`${ca!.open} action(s) corrective(s) à traiter`}>
              Écarts détectés automatiquement ou signalés par l&apos;équipe. <Link href={`/haccp/actions-correctives${q}`} className="underline underline-offset-2">Noter l&apos;action menée</Link>
            </Alert>
          )}
          {opened.length > 0 && (
            <Card id="entames">
              <CardTitle hint="D'après les étiquettes d'ouverture et de production prises en photo : à jeter s'ils sont encore en cuisine.">{`Entamés et préparations à DLC (${opened.length})`}</CardTitle>
              <ul className="divide-y divide-border/60 text-sm">
                {opened.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><span className="font-medium">{o.productionName ?? o.productLabel}</span><span className="ml-2 text-[11px] text-muted">{o.usage === "production" ? "préparation" : "entamé"} · DLC {o.dlc.split("-").reverse().join("/")}</span></span>
                    <span className={`text-xs font-semibold ${o.status === "demain" ? "text-muted" : o.status === "aujourdhui" ? "text-warning" : "text-danger"}`}>{o.status === "depassee" ? "DLC dépassée" : o.status === "aujourdhui" ? "DLC aujourd'hui" : "DLC demain"}</span>
                  </li>
                ))}
              </ul>
              {canRecord && <Link href={`/haccp/tracabilite${q}`} className="mt-3 inline-flex h-11 items-center rounded-[10px] border border-border px-4 text-sm font-semibold bg-surface shadow-xs text-fg hover:border-border-strong hover:bg-surface-2">Voir la traçabilité</Link>}
            </Card>
          )}
          {service && service.cleaning.length > 0 && (
            <Card>
              <CardTitle hint={service.people.length ? `D'après le planning : ${service.people.map((p) => p.name).join(", ")}` : "Personne au planning aujourd'hui : postes à faire par l'équipe"}>
                {service.mine.length ? `Mes postes de nettoyage aujourd'hui (${service.mine.length})` : `Nettoyage du jour réparti (${service.cleaning.length})`}
              </CardTitle>
              <ul className="divide-y divide-border/60 text-sm">
                {[...service.mine, ...service.cleaning.filter((c) => !c.mine)].map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><span className="font-medium">{c.zone} › {c.name}</span>{c.dueBy && <span className={`ml-2 text-[11px] ${c.late ? "text-danger" : "text-muted"}`}>avant {c.dueBy}{c.late ? " (en retard)" : ""}</span>}</span>
                    <span className={`text-xs ${c.mine ? "font-semibold text-accent" : "text-muted"}`}>{c.mine ? "Moi" : c.assignee?.name ?? "Équipe"}</span>
                  </li>
                ))}
              </ul>
              {canRecord && <Link href={`/haccp/nettoyage${q}`} className="mt-3 inline-flex h-11 items-center rounded-[10px] bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white">Cocher les postes faits</Link>}
            </Card>
          )}
          {cur.today.equipment === 0 ? (
            <EmptyState title="Aucun équipement à relever" action={canManage ? <Link href={`/haccp/equipements${q}`} className="text-sm text-accent hover:underline">Ajouter vos frigos et congélateurs</Link> : undefined}>
              Ajoutez d&apos;abord les frigos, chambres froides et congélateurs de {cur.name} avec leur plage de température.
            </EmptyState>
          ) : cur.today.missing.length ? (
            <Alert tone="warning" title={`À faire aujourd'hui : ${cur.today.expected - cur.today.done} relevé(s) sur ${cur.today.expected}`}>{cur.today.missing.join(", ")}</Alert>
          ) : (
            <Alert tone="success" title="Tous les relevés de température du jour sont faits." />
          )}
          {tr!.productTemps.inProgress > 0 && (
            <Alert tone="warning" title={`${tr!.productTemps.inProgress} refroidissement(s) ou remise(s) en température à terminer`}>
              <Link href={`/haccp/temperatures-produit${q}`} className="underline underline-offset-2">Prendre la température de fin</Link>
            </Alert>
          )}
          {nc > 0 && (
            <Alert tone="danger" title={`${nc} non-conformité(s) sur les 7 derniers jours`}>
              <Link href={`/haccp/temperatures${q}&nc=1`} className="underline underline-offset-2">Voir les relevés hors plage</Link> · <Link href={`/haccp/receptions${q}`} className="underline underline-offset-2">Voir les réceptions</Link> · <Link href={`/haccp/checklists${q}`} className="underline underline-offset-2">Listes de contrôle</Link> · <Link href={`/haccp/huiles${q}`} className="underline underline-offset-2">Huiles</Link> · <Link href={`/haccp/temperatures-produit${q}`} className="underline underline-offset-2">Températures produit</Link>
            </Alert>
          )}
          <Card>
            <CardTitle hint="Vert : dernier enregistrement de moins de 2 jours · orange : moins de 4 jours · rouge : plus de 4 jours">État des enregistrements</CardTitle>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="État des enregistrements HACCP (défilement horizontal)">
              <table className={tableClass}>
                <thead><tr><th>Établissement</th><th>Températures</th><th>Réceptions</th><th>Nettoyage</th><th>Listes de contrôle</th><th>Huiles</th><th>T° produit</th><th>Traçabilité</th><th>Relevés du jour</th></tr></thead>
                <tbody>
                  {board.map((b) => (
                    <tr key={b.establishmentId}>
                      <td className="font-medium">{b.name}</td>
                      <td><FreshBadge f={b.temperatures.freshness} />{b.temperatures.last && <p className="mt-1 text-[11px] text-muted">{fmtDateTime(b.temperatures.last)} · total {b.temperatures.total}</p>}</td>
                      <td><FreshBadge f={b.receptions.freshness} />{b.receptions.last && <p className="mt-1 text-[11px] text-muted">{fmtDateTime(b.receptions.last)} · total {b.receptions.total}</p>}</td>
                      {(() => { const r = routines.get(b.establishmentId)!, t = traces.get(b.establishmentId)!; return [r.cleaning, r.checklists, r.oils, t.productTemps, t.traces].map((m, i) => (
                        <td key={i}><FreshBadge f={m.freshness} />{m.last && <p className="mt-1 text-[11px] text-muted">{fmtDateTime(m.last)} · total {m.total}</p>}</td>)); })()}
                      <td className="num">{b.today.equipment ? `${b.today.done}/${b.today.expected}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Link href={`/haccp/dossier${q}`} className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-border px-4 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"><FileDown className="h-4 w-4" aria-hidden />Dossier HACCP en PDF pour un contrôle</Link>
        </div>
      )}
    </>
  );
}

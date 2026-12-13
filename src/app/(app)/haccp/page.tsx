import type { Metadata } from "next";
import Link from "next/link";
import { BellRing, CalendarCheck, ClipboardCheck, FileDown, Flame, History, ShieldAlert, ShieldCheck, Snowflake, TabletSmartphone, Tag, Thermometer, UserCheck, Wheat, Wind, Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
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
import { EstablishmentPicker, FreshBadge, fmtDateTime } from "./ui";
import { DayBanner, ModuleTiles } from "./module-tiles";
import { haccpDailyGrid, taskCounters } from "@/lib/services/haccp-daily";
import { TabletHome, thermoHint } from "./tablet-home";
import { thermometersDue } from "@/lib/services/haccp-thermometers";
import { NowCard } from "./now-card";
import { haccpNow } from "@/lib/services/haccp-now";
import { personnelBoard } from "@/lib/services/haccp-personnel";
import { personnelHint } from "@/lib/haccp/personnel";
import { RecallBanner } from "./recall-banner";
import { openRecallAlerts } from "@/lib/services/product-recalls";
import { haccpStarterFacts } from "@/lib/services/haccp-starter";
import { starterNeeded } from "@/lib/haccp/starter";
import { StarterCard } from "./starter-card";
import { MoreLinks } from "./more-links";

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
  const cur = board.find((b) => b.establishmentId === scope.selection) ?? board[0];
  const canTasks = hasPermission(s.ctx, "tasks.view"), canReport = hasPermission(s.ctx, "maintenance.report") && moduleVisible("maintenance", viewOf(s.org));
  // Toutes les lectures en même temps (v0.232) : la page attendait chaque bloc l'un après l'autre.
  const [routineList, traceList, tasksToday, [ca, service, opened, grid, recalls, now, th], staff] = await Promise.all([
    Promise.all(board.map(async (b) => [b.establishmentId, await routineStats(s.ctx, b.establishmentId)] as const)),
    Promise.all(board.map(async (b) => [b.establishmentId, await traceStats(s.ctx, b.establishmentId)] as const)),
    cur && canTasks ? dayTasks(s.ctx, cur.establishmentId) : null,
    cur ? Promise.all([openCorrectiveCount(s.ctx, cur.establishmentId), todayServicePlan(s.ctx, cur.establishmentId), openedProductsWatch(s.ctx, cur.establishmentId), haccpDailyGrid(s.ctx, cur.establishmentId, { days: 1 }), openRecallAlerts(s.ctx, cur.establishmentId), haccpNow(s.ctx, cur.establishmentId), thermometersDue(s.ctx, cur.establishmentId)]) : [null, null, [], null, [], null, null] as const,
    // Personnel (v0.387) : au moins une personne formée, règles d'hygiène signées.
    cur ? personnelBoard(s.ctx, cur.establishmentId).then((b) => b.status) : null,
  ]);
  // Compte neuf (HACCP-002) : la liste « Pour démarrer » remplace « Tout est à jour » tant que l'essentiel manque.
  const starter = cur ? await haccpStarterFacts(s.ctx, cur.establishmentId) : null;
  const showStarter = starter ? starterNeeded(starter) : false;
  const routines = new Map(routineList), traces = new Map(traceList);
  const q = cur ? `?e=${cur.establishmentId}` : "";
  const rt = cur ? routines.get(cur.establishmentId)! : null;
  const tr = cur ? traces.get(cur.establishmentId)! : null;
  const nc = cur ? cur.nonConform7d + rt!.nonConform7d + tr!.nonConform7d : 0;
  const dayCounter = grid ? taskCounters(grid, grid.days.at(-1)!.day).today : null;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="HACCP du jour"
        description={<span className="hidden sm:inline">Vert : fait. Orange : commencé. Rouge : à faire. Chaque enregistrement est horodaté, signé et ne peut pas être modifié.</span>}
        actions={<EstablishmentPicker action="/haccp" establishments={scope.establishments} selected={scope.selection} />} />
      {!cur ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          <RecallBanner alerts={recalls} query={q} />
          {/* Téléphone (HACCP-001) : la tâche du moment, les modules, et le reste replié. */}
          {showStarter ? <StarterCard facts={starter!} query={q} canManage={canManage} />
            : now && <NowCard now={now} establishmentId={cur.establishmentId} canRecord={canRecord} />}
          {!showStarter && <div className="hidden sm:block"><DayBanner counter={dayCounter!} establishment={cur.name} /></div>}
          <ModuleTiles grid={grid!} query={q} />
          <MoreLinks label="Autres contrôles" items={[
              { href: `/haccp/refroidissement${q}`, title: "Refroidissement rapide", hint: tr!.cooling.late ? `${tr!.cooling.late} hors délai` : tr!.cooling.inProgress ? `${tr!.cooling.inProgress} en cours` : "Courbe mesurée, 63 → 10 °C", icon: Snowflake, alert: tr!.cooling.late > 0 },
              ...(canRecord ? [{ href: `/haccp/etiquettes${q}`, title: "Étiquettes DLC", hint: "Produit, vérifier, imprimer", icon: Tag, alert: false }] : []),
              ...(canRecord ? [{ href: `/haccp/etiquettes${q}&type=decongelation`, title: "Décongélation", hint: "Produit surgelé, étiquette J+n", icon: Wind, alert: false }] : []),
              ...(th ? [{ href: `/haccp/thermometres${q}`, title: "Thermomètres", hint: thermoHint(th), icon: Thermometer, alert: th.due + th.unreliable > 0 }] : []),
              { href: `/haccp/temperatures-produit${q}`, title: "Températures produit", hint: tr!.productTemps.inProgress ? `${tr!.productTemps.inProgress} en cours à terminer` : "Remise en T°, contrôle à cœur", icon: Flame, alert: tr!.productTemps.inProgress > 0 },
              ...(tasksToday ? [{ href: `/taches${q}`, title: "Tâches du jour", hint: tasksToday.tasks.length ? `${tasksToday.done}/${tasksToday.tasks.length} faites${tasksToday.late ? `, ${tasksToday.late} en retard` : ""}` : "Aucune tâche prévue", icon: ClipboardCheck, alert: tasksToday.late > 0 }] : []),
              ...(canReport ? [{ href: `/maintenance/panne${q}`, title: "Signaler une panne", hint: "Équipement, gravité, photo", icon: Wrench, alert: false }] : []),
              { href: `/haccp/rappels${q}`, title: "Rappels produits", hint: recalls.length ? `${recalls.length} à traiter` : "Veille RappelConso chaque matin", icon: BellRing, alert: recalls.length > 0 },
              ...(staff ? [{ href: `/haccp/personnel${q}`, title: "Personnel et hygiène", hint: personnelHint(staff), icon: UserCheck, alert: staff.tone === "danger" }] : []),
              { href: `/haccp/allergenes${q}`, title: "Allergènes", hint: "Réponse au client, plat par plat", icon: Wheat, alert: false },
              { href: `/haccp/suivi${q}`, title: "Suivi par jour", hint: "Fait / prévu sur 7 jours", icon: CalendarCheck, alert: false },
              { href: `/haccp/historique${q}`, title: "Historique", hint: "Recherche et export Excel", icon: History, alert: false },
              ...(canManage ? [{ href: `/haccp/appareils${q}`, title: "Tablettes et téléphones", hint: "Accès HACCP avec un code", icon: TabletSmartphone, alert: false }] : []),
              { href: `/haccp/visite-blanche${q}`, title: "Visite blanche", hint: "Prêt pour un contrôle ?", icon: ShieldCheck, alert: false },
              { href: `/haccp/dossier${q}`, title: "Dossier PDF", hint: "À montrer au contrôleur", icon: FileDown, alert: false },
              { href: "/haccp/registres", title: "Registres et réglages", hint: "Tout le HACCP", icon: ShieldAlert, alert: false },
            ]} />
          {opened.length > 0 && (
            <Card id="entames">
              <CardTitle hint="D'après les étiquettes d'ouverture et de production prises en photo : à jeter s'ils sont encore en cuisine.">{`Entamés et préparations à DLC (${opened.length})`}</CardTitle>
              <ul className="divide-y divide-border/60 text-sm">
                {opened.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><span className="font-medium">{o.productionName ?? o.productLabel}</span><span className="ml-2 text-[11px] text-muted">{o.usage === "production" ? "préparation" : o.usage === "decongelation" ? "décongelé" : "entamé"} · DLC {o.dlc.split("-").reverse().join("/")}</span></span>
                    <span className={`text-xs font-semibold ${o.status === "demain" ? "text-muted" : o.status === "aujourdhui" ? "text-warning" : "text-danger"}`}>{o.status === "depassee" ? "DLC dépassée" : o.status === "aujourdhui" ? "DLC aujourd'hui" : "DLC demain"}</span>
                  </li>
                ))}
              </ul>
              {canRecord && <Link href={`/haccp/tracabilite${q}`} className="mt-3 inline-flex h-11 items-center rounded-[10px] border border-border px-4 text-sm font-semibold bg-surface shadow-xs text-fg hover:border-border-strong hover:bg-surface-2">Voir la traçabilité</Link>}
            </Card>
          )}
          {service && service.cleaning.length > 0 && (
            <Card className="hidden sm:block">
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
          <div className="hidden space-y-6 sm:block">
          {showStarter ? null : cur.today.equipment === 0 ? (
            <EmptyState title="Aucun équipement à relever" action={canManage ? <Link href={`/haccp/equipements${q}`} className="text-sm text-accent hover:underline">Ajouter vos frigos et congélateurs</Link> : undefined}>
              Ajoutez d&apos;abord les frigos, chambres froides et congélateurs de {cur.name} avec leur plage de température.
            </EmptyState>
          ) : cur.today.missing.length ? (
            <Alert tone="warning" title={`À faire aujourd'hui : ${cur.today.expected - cur.today.done} relevé(s) sur ${cur.today.expected}`}>{cur.today.missing.join(", ")}</Alert>
          ) : (
            <Alert tone="success" title="Tous les relevés de température du jour sont faits." />
          )}
          </div>
          {tr!.cooling.inProgress > 0 && (
            <Alert tone={tr!.cooling.late ? "danger" : "warning"} title={`${tr!.cooling.inProgress} refroidissement(s) en cours${tr!.cooling.late ? `, dont ${tr!.cooling.late} au-delà du délai` : ""}`}>
              <Link href={`/haccp/refroidissement${q}`} className="underline underline-offset-2">Ajouter une mesure ou terminer</Link>
            </Alert>
          )}
          {tr!.productTemps.inProgress > 0 && (
            <Alert tone="warning" title={`${tr!.productTemps.inProgress} remise(s) en température à terminer`}>
              <Link href={`/haccp/temperatures-produit${q}`} className="underline underline-offset-2">Prendre la température de fin</Link>
            </Alert>
          )}
          {nc > 0 && (
            <div className="hidden sm:block"><Alert tone="danger" title={`${nc} non-conformité(s) sur les 7 derniers jours`}>
              <Link href={`/haccp/temperatures${q}&nc=1`} className="underline underline-offset-2">Voir les relevés hors plage</Link> · <Link href={`/haccp/receptions${q}`} className="underline underline-offset-2">Voir les réceptions</Link> · <Link href={`/haccp/checklists${q}`} className="underline underline-offset-2">Listes de contrôle</Link> · <Link href={`/haccp/huiles${q}`} className="underline underline-offset-2">Huiles</Link> · <Link href={`/haccp/temperatures-produit${q}`} className="underline underline-offset-2">Températures produit</Link>
            </Alert></div>
          )}
          <Card className="hidden sm:block">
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
          <div className="hidden flex-wrap gap-2 sm:flex">
            <Link href={`/haccp/visite-blanche${q}`} className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-border px-4 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"><ShieldCheck className="h-4 w-4" aria-hidden />Visite blanche : suis-je prêt pour un contrôle ?</Link>
            <Link href={`/haccp/dossier${q}`} className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-border px-4 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"><FileDown className="h-4 w-4" aria-hidden />Dossier HACCP en PDF pour un contrôle</Link>
          </div>
        </div>
      )}
    </>
  );
}

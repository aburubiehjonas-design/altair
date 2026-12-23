import type { Metadata } from "next";
import {
  ClipboardCheck,
  Flame,
  FolderOpen,
  ShieldAlert,
  Snowflake,
  Tag,
  Thermometer,
  UserCheck,
  Landmark,
  Wheat,
  Wind,
  Wrench,
} from "lucide-react";
import { hygieneInspectionsFor } from "@/lib/services/steering/public-data";
import { requirePage } from "@/lib/auth/session";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { listFryers, routineStats } from "@/lib/services/haccp/haccp-routines";
import { traceStats } from "@/lib/services/haccp/haccp-trace";
import { dayTasks } from "@/lib/services/steering/tasks";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ModuleTiles, lateModules, unusedTiles } from "./module-tiles";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { TabletHome, thermoHint } from "./tablet-home";
import { thermometersDue } from "@/lib/services/haccp/haccp-thermometers";
import { NowCard } from "./now-card";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { personnelHint } from "@/lib/haccp/personnel";
import { RecallBanner } from "./recall-banner";
import { openRecallAlerts } from "@/lib/services/haccp/product-recalls";
import { haccpStarterFacts } from "@/lib/services/haccp/haccp-starter";
import { starterNeeded } from "@/lib/haccp/starter";
import { StarterCard } from "./starter-card";
import { MoreLinks } from "./more-links";

export const metadata: Metadata = { title: "HACCP" };

export default async function HaccpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  // Tablette HACCP de l'établissement : accueil en grandes tuiles, rien d'autre.
  if (s.tablet)
    return (
      <TabletHome
        ctx={s.ctx}
        establishmentId={s.tablet.device.establishmentId}
        establishmentName={s.tablet.device.establishmentName}
      />
    );
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const cur = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canTasks = hasPermission(s.ctx, "tasks.view") && moduleVisible("taches", viewOf(s.org)),
    canReport = hasPermission(s.ctx, "maintenance.report") && moduleVisible("maintenance", viewOf(s.org));
  /**
   * Accueil en trois blocs (H-01, audit HACCP v0.429) : la tâche du moment, les tuiles, « Plus ». Le reste n'apparaît que
   * s'il demande une action (rappel, refroidissement en cours, produit entamé à DLC, hors plage). Le tableau d'état de
   * chaque établissement est dans « Suivi par jour ».
   */
  const [board, tr, tasksToday, [opened, grid, recalls, now, th, fryers], staff, starter, official, rt] = cur
    ? await Promise.all([
        haccpDashboard(s.ctx, [cur.id]),
        traceStats(s.ctx, cur.id),
        canTasks ? dayTasks(s.ctx, cur.id) : null,
        Promise.all([
          openedProductsWatch(s.ctx, cur.id),
          haccpDailyGrid(s.ctx, cur.id, { days: 1 }),
          openRecallAlerts(s.ctx, cur.id),
          haccpNow(s.ctx, cur.id),
          thermometersDue(s.ctx, cur.id),
          listFryers(s.ctx, cur.id),
        ]),
        personnelBoard(s.ctx, cur.id).then((b) => b.status),
        haccpStarterFacts(s.ctx, cur.id),
        hygieneInspectionsFor(s.ctx, cur.id)
          .then((h) => h.inspections[0] ?? null)
          .catch(() => null), // repère d'appoint : jamais bloquant
        // Chantier HACCP 23/12 : lu en même temps que le reste (était attendu après, un aller-retour de plus).
        routineStats(s.ctx, cur.id),
      ])
    : ([null, null, null, [[], null, [], null, null, []] as const, null, null, null, null] as const);
  if (!cur || !grid || !tr || !now || !th || !board || !staff || !starter || !rt) {
    return (
      <>
        <PageHeader eyebrow="ALTAIR HACCP" title="HACCP du jour" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  }
  const showStarter = starterNeeded(starter);
  const q = `?e=${cur.id}`;
  const nc = (board[0]?.nonConform7d ?? 0) + rt.nonConform7d + tr.nonConform7d;
  const hide = unusedTiles(grid, fryers.length);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="HACCP du jour"
        actions={<EstablishmentPicker action="/haccp" establishments={scope.establishments} selected={cur.id} />}
      />
      <div className="space-y-5">
        <RecallBanner alerts={recalls} query={q} />
        {showStarter ? (
          <StarterCard facts={starter} query={q} canManage={canManage} />
        ) : (
          <NowCard now={now} establishmentId={cur.id} canRecord={canRecord} />
        )}
        <ModuleTiles grid={grid} query={q} hide={hide} canRecord={canRecord} late={lateModules(now.tasks)} />
        <MoreLinks
          label="Plus"
          items={[
            ...(canRecord
              ? [
                  {
                    href: `/haccp/etiquettes${q}`,
                    title: "Étiquettes DLC",
                    hint: "Toucher le produit, c'est imprimé",
                    icon: Tag,
                    alert: false,
                  },
                ]
              : []),
            {
              href: `/haccp/refroidissement${q}`,
              title: "Refroidir",
              hint: tr.cooling.late
                ? `${tr.cooling.late} hors délai`
                : tr.cooling.endDue
                  ? "Mesure de fin à prendre"
                  : tr.cooling.inProgress
                    ? `${tr.cooling.inProgress} en cours`
                    : "63 → 10 °C",
              icon: Snowflake,
              alert: tr.cooling.late > 0,
            },
            {
              href: `/haccp/temperatures-produit${q}`,
              title: "T° plats",
              hint: tr.productTemps.inProgress ? `${tr.productTemps.inProgress} à terminer` : "Remise en T°, cœur",
              icon: Flame,
              alert: tr.productTemps.inProgress > 0,
            },
            ...(canRecord
              ? [
                  {
                    href: `/haccp/etiquettes${q}&type=decongelation`,
                    title: "Décongélation",
                    hint: "Étiquette J+n",
                    icon: Wind,
                    alert: false,
                  },
                ]
              : []),
            { href: `/haccp/allergenes${q}`, title: "Allergènes", hint: "Réponse par plat", icon: Wheat, alert: false },
            // Visibles seulement quand ils demandent quelque chose (H-02).
            ...(nc > 0
              ? [
                  {
                    href: `/haccp/temperatures${q}&nc=1`,
                    title: "Hors plage",
                    hint: `${nc} sur 7 jours`,
                    icon: ShieldAlert,
                    alert: true,
                  },
                ]
              : []),
            // v0.764 : dernier contrôle officiel publié (Alim'confiance) seulement s'il demande des corrections.
            ...(official && official.level >= 3
              ? [
                  {
                    href: `/haccp/controle-officiel${q}`,
                    title: "Contrôle officiel",
                    hint: `${official.levelLabel} (${official.inspectedOn.split("-").reverse().join("/")})`,
                    icon: Landmark,
                    alert: true,
                  },
                ]
              : []),
            ...(th.due + th.unreliable > 0
              ? [
                  {
                    href: `/haccp/thermometres${q}`,
                    title: "Thermomètres",
                    hint: thermoHint(th),
                    icon: Thermometer,
                    alert: true,
                  },
                ]
              : []),
            ...(staff.tone === "danger"
              ? [
                  {
                    href: `/haccp/personnel${q}`,
                    title: "Personnel",
                    hint: personnelHint(staff),
                    icon: UserCheck,
                    alert: true,
                  },
                ]
              : []),
            ...(tasksToday && tasksToday.tasks.length
              ? [
                  {
                    href: `/taches${q}`,
                    title: "Tâches du jour",
                    hint: `${tasksToday.done}/${tasksToday.tasks.length} faites${tasksToday.late ? `, ${tasksToday.late} en retard` : ""}`,
                    icon: ClipboardCheck,
                    alert: tasksToday.late > 0,
                  },
                ]
              : []),
            ...(canReport
              ? [
                  {
                    href: `/maintenance/panne${q}`,
                    title: "Panne",
                    hint: "Signaler, photo",
                    icon: Wrench,
                    alert: false,
                  },
                ]
              : []),
            {
              href: "/haccp/registres",
              title: "Tout le HACCP",
              hint: "Registres, dossier, réglages",
              icon: FolderOpen,
              alert: false,
            },
          ]}
        />
        {opened.length > 0 && (
          <Card id="entames">
            <CardTitle>{`Entamés et préparations à DLC (${opened.length})`}</CardTitle>
            <PhoneMore count={opened.length} step={10}>
              <ul className="divide-y divide-border/60 text-sm">
                {opened.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{o.productionName ?? o.productLabel}</span>
                      <span className="ml-2 text-xs text-muted">
                        {o.usage === "production"
                          ? "préparation"
                          : o.usage === "decongelation"
                            ? "décongelé"
                            : "entamé"}{" "}
                        · DLC {o.dlc.split("-").reverse().join("/")}
                      </span>
                    </span>
                    <span
                      className={`text-xs font-semibold ${o.status === "demain" ? "text-muted" : o.status === "aujourdhui" ? "text-warning" : "text-danger"}`}
                    >
                      {o.status === "depassee"
                        ? "DLC dépassée"
                        : o.status === "aujourdhui"
                          ? "DLC aujourd'hui"
                          : "DLC demain"}
                    </span>
                  </li>
                ))}
              </ul>
            </PhoneMore>
          </Card>
        )}
      </div>
    </>
  );
}

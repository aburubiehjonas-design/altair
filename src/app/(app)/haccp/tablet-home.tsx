import Link from "next/link";
import { BellRing, ClipboardList, Flame, PenLine, Snowflake, Tag, Thermometer, Wheat, Wind } from "lucide-react";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { haccpNow } from "@/lib/services/haccp-now";
import { haccpDailyGrid, taskCounters, type TaskCounter } from "@/lib/services/haccp-daily";
import { openCorrectiveCount } from "@/lib/services/haccp-corrective";
import { traceStats } from "@/lib/services/haccp-trace";
import { personnelBoard } from "@/lib/services/haccp-personnel";
import { thermometersDue } from "@/lib/services/haccp-thermometers";
import { openRecallAlerts } from "@/lib/services/product-recalls";
import { cn } from "@/components/ui/cn";
import { DayBanner, ModuleTiles } from "./module-tiles";
import { NowCard } from "./now-card";
import { RecallBanner } from "./recall-banner";

/**
 * Accueil de la tablette et du téléphone HACCP (v0.160, couleurs d'état v0.193) : le pourcentage fait aujourd'hui,
 * une grande tuile colorée par module (vert fait, orange commencé, rouge à faire), les autres contrôles et les compteurs.
 * v0.383 : en premier, « À faire maintenant » (la tâche du moment, son heure limite, son pourquoi).
 */
export async function TabletHome({ ctx, establishmentId, establishmentName }: { ctx: AccessContext; establishmentId: string; establishmentName: string }) {
  const [grid, ca, tr, recalls, staff, now, th] = await Promise.all([haccpDailyGrid(ctx, establishmentId, { days: 31 }), openCorrectiveCount(ctx, establishmentId), traceStats(ctx, establishmentId), openRecallAlerts(ctx, establishmentId), personnelBoard(ctx, establishmentId).then((b) => b.status), haccpNow(ctx, establishmentId), thermometersDue(ctx, establishmentId)]);
  const today = grid.days.find((d) => d.today)?.day ?? grid.days[grid.days.length - 1]!.day;
  const c = taskCounters(grid, today);
  const q = `?e=${establishmentId}`;
  const more = [
    { href: `/haccp/etiquettes${q}`, title: "Étiquettes DLC", hint: "Touchez le produit, c'est imprimé", icon: Tag, alert: false },
    { href: `/haccp/refroidissement${q}`, title: "Refroidissement", hint: tr.cooling.late ? `${tr.cooling.late} hors délai` : tr.cooling.inProgress ? `${tr.cooling.inProgress} en cours : mesurer` : "Départ, points, fin", icon: Snowflake, alert: tr.cooling.late > 0 || tr.cooling.inProgress > 0 },
    { href: `/haccp/temperatures-produit${q}`, title: "T° produit", hint: "Remise en T°, cœur", icon: Flame, alert: false },
    { href: `/haccp/etiquettes${q}&type=decongelation`, title: "Décongélation", hint: "Produit surgelé, étiquette J+n", icon: Wind, alert: false },
    { href: `/haccp/thermometres${q}`, title: "Thermomètres", hint: thermoHint(th), icon: Thermometer, alert: th.due + th.unreliable > 0 },
    { href: `/haccp/rappels${q}`, title: "Rappels produits", hint: recalls.length ? `${recalls.length} à traiter` : "Aucun rappel pour vous", icon: BellRing, alert: recalls.length > 0 },
    // Personnel (v0.387) : chacun touche son nom et signe les règles d'hygiène sur la tablette.
    { href: `/haccp/personnel${q}`, title: "Règles d'hygiène", hint: staff.toSign.length ? `${staff.toSign.length} à signer` : "Signées par toute l'équipe", icon: PenLine, alert: staff.toSign.length > 0 },
    { href: `/haccp/allergenes${q}`, title: "Allergènes", hint: "Un client allergique ? Réponse par plat", icon: Wheat, alert: false },
  ];
  return (
    <div className="space-y-5" data-tablet-home>
      <RecallBanner alerts={recalls} query={q} large />
      <NowCard now={now} establishmentId={establishmentId} canRecord={hasPermission(ctx, "haccp.record")} />
      <DayBanner counter={c.today} establishment={establishmentName} />
      <ModuleTiles grid={grid} query={q} large />
      <section aria-label="Autres contrôles" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {more.map((t) => (
          <Link key={t.href} href={t.href} className={cn("flex items-center gap-3 rounded-2xl border px-4 py-3 shadow-xs touch-manipulation hover:bg-surface-2", t.alert ? "border-danger/40 bg-danger/[0.06]" : "border-border bg-surface")}>
            <t.icon className={cn("h-6 w-6 shrink-0", t.alert ? "text-danger" : "text-accent")} aria-hidden />
            <span className="min-w-0"><span className="block text-sm font-semibold">{t.title}</span><span className={cn("block truncate text-xs", t.alert ? "font-semibold text-danger" : "text-muted")}>{t.hint}</span></span>
          </Link>
        ))}
      </section>
      <section aria-label="Tâches">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><ClipboardList className="h-4 w-4" aria-hidden />Tâches faites</div>
        <div className="grid grid-cols-3 gap-3">
          <Counter label="Aujourd'hui" c={c.today} />
          <Counter label="Semaine" c={c.week} />
          <Counter label="Mois" c={c.month} />
        </div>
      </section>
    </div>
  );
}

/** Rappel mensuel des thermomètres, en quelques mots (v0.399). */
export function thermoHint(th: { total: number; due: number; unreliable: number; soon: number }): string {
  if (th.unreliable) return `${th.unreliable} non fiable(s) : revérifier`;
  if (th.due) return `${th.due} à vérifier (eau glacée)`;
  if (!th.total) return "Vérification mensuelle à 0 °C";
  return th.soon ? `${th.soon} à vérifier bientôt` : "Tous vérifiés ce mois-ci";
}

function Counter({ label, c }: { label: string; c: TaskCounter }) {
  const pct = c.expected ? Math.round((c.done / c.expected) * 100) : 0;
  const bar = !c.expected ? "bg-border" : c.done >= c.expected ? "bg-success" : c.done > 0 ? "bg-warning" : "bg-danger";
  return (
    <div className="rounded-2xl border border-border bg-surface p-3 shadow-xs" data-counter={label}>
      <p className="text-xs text-muted">{label}</p>
      <p className="num text-xl font-semibold">{c.expected ? <>{c.done}<span className="text-sm font-normal text-muted">/{c.expected}</span></> : <span className="text-sm font-normal text-muted">Rien de prévu</span>}</p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden><div className={cn("h-full rounded-full", bar)} style={{ width: `${Math.min(pct, 100)}%` }} /></div>
    </div>
  );
}

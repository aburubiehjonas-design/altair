import { BellRing, Flame, PenLine, Siren, Snowflake, Tag, Thermometer, Wheat, Wind } from "lucide-react";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { traceStats } from "@/lib/services/haccp/haccp-trace-lecture";
import { listFryers } from "@/lib/services/haccp/haccp-huiles";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { thermometersDue } from "@/lib/services/haccp/haccp-thermometers";
import { openSanitaryAlerts } from "@/lib/services/haccp/haccp-alerts";
import { openRecallAlerts } from "@/lib/services/haccp/product-recalls";
import { ModuleTiles, lateModules, unusedTiles } from "./module-tiles";
import { NowCard } from "./now-card";
import { OpenedCard } from "./opened-card";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { RecallBanner, SanitaryAlertBanner } from "./recall-banner";
import { MoreLinks } from "./more-links";
import { StarterCard } from "./starter-card";
import { haccpStarterFacts } from "@/lib/services/haccp/haccp-starter";
import { starterNeeded } from "@/lib/haccp/starter";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Accueil de la tablette et du téléphone HACCP (v0.160, couleurs d'état v0.193) : une grande tuile colorée par module
 * (vert fait, orange commencé, rouge à faire) et les autres contrôles.
 * v0.383 : en premier, « À faire maintenant » (la tâche du moment, son heure limite, son pourquoi).
 */
export async function TabletHome({
  ctx,
  establishmentId,
  establishmentName,
}: {
  ctx: AccessContext;
  establishmentId: string;
  establishmentName: string;
}) {
  const [grid, tr, recalls, staff, now, th, starter, fryers, opened, sanitary] = await Promise.all([
    haccpDailyGrid(ctx, establishmentId, { days: 1 }),
    traceStats(ctx, establishmentId),
    openRecallAlerts(ctx, establishmentId),
    personnelBoard(ctx, establishmentId).then((b) => b.status),
    haccpNow(ctx, establishmentId),
    thermometersDue(ctx, establishmentId),
    haccpStarterFacts(ctx, establishmentId),
    listFryers(ctx, establishmentId),
    openedProductsWatch(ctx, establishmentId),
    openSanitaryAlerts(ctx, establishmentId),
  ]);
  const showStarter = starterNeeded(starter);
  const q = `?e=${establishmentId}`;
  const more = [
    {
      href: `/haccp/etiquettes${q}`,
      title: "Étiquettes DLC",
      hint: "Touchez le produit, c'est imprimé",
      icon: Tag,
      alert: false,
    },
    {
      href: `/haccp/refroidissement${q}`,
      title: "Refroidir",
      hint: tr.cooling.late
        ? `${tr.cooling.late} hors délai`
        : tr.cooling.endDue
          ? "Mesure de fin à prendre"
          : tr.cooling.inProgress
            ? `${tr.cooling.inProgress} en cours : mesurer`
            : "Départ, points, fin",
      icon: Snowflake,
      alert: tr.cooling.late > 0 || tr.cooling.inProgress > 0,
    },
    {
      href: `/haccp/temperatures-produit${q}`,
      title: "T° plats",
      hint: tr.productTemps.inProgress ? `${tr.productTemps.inProgress} à terminer` : "Remise en T°, cœur",
      icon: Flame,
      alert: false,
    },
    {
      href: `/haccp/etiquettes${q}&type=decongelation`,
      title: "Décongélation",
      hint: "Produit surgelé, étiquette J+n",
      icon: Wind,
      alert: false,
    },
    {
      href: `/haccp/thermometres${q}`,
      title: "Thermomètres",
      hint: thermoHint(th),
      icon: Thermometer,
      alert: th.due + th.unreliable > 0,
    },
    ...(recalls.length
      ? [
          {
            href: `/haccp/rappels${q}`,
            title: "Rappels produits",
            hint: `${recalls.length} à traiter`,
            icon: BellRing,
            alert: true,
          },
        ]
      : []),
    // Personnel (v0.387) : chacun touche son nom et signe les règles d'hygiène sur la tablette.
    {
      href: `/haccp/personnel${q}`,
      title: "Règles d'hygiène",
      hint: staff.toSign.length ? `${staff.toSign.length} à signer` : "Signées par toute l'équipe",
      icon: PenLine,
      alert: staff.toSign.length > 0,
    },
    {
      href: `/haccp/allergenes${q}`,
      title: "Allergènes",
      hint: "Un client allergique ? Réponse par plat",
      icon: Wheat,
      alert: false,
    },
    // C01-031 : un cuisinier devant sa tablette doit pouvoir signaler des clients malades ou un lot rappelé.
    ...(hasPermission(ctx, "haccp.record")
      ? [
          {
            href: `/haccp/alerte${q}`,
            title: "Alerte sanitaire",
            hint: "Clients malades, lot rappelé",
            icon: Siren,
            alert: false,
          },
        ]
      : []),
  ];
  return (
    <div className="space-y-5" data-tablet-home>
      {/* Tour 5 du chantier HACCP (v0.857) : l'accueil de la tablette n'avait aucun titre principal (lecteur d'écran,
          navigation par titres). Le titre visible reste la tâche du moment. */}
      <h1 className="sr-only">HACCP · {establishmentName}</h1>
      <SanitaryAlertBanner alerts={sanitary} query={q} large />
      <RecallBanner alerts={recalls} query={q} large />
      {/* Compte neuf (HACCP-002) : « Pour démarrer » au lieu de « Tout est à jour ». Téléphone (HACCP-001) : l'essentiel d'abord. */}
      {showStarter ? (
        <StarterCard
          facts={starter}
          query={q}
          canManage={hasPermission(ctx, "haccp.manage")}
          canRecord={hasPermission(ctx, "haccp.record")}
        />
      ) : (
        <NowCard now={now} establishmentId={establishmentId} canRecord={hasPermission(ctx, "haccp.record")} />
      )}
      <ModuleTiles grid={grid} query={q} large hide={unusedTiles(grid, fryers.length)} late={lateModules(now.tasks)} />
      {/* C01-134 : la cuisine jette les produits périmés, et la tablette ne les montrait pas. */}
      <OpenedCard opened={opened} query={q} canRecord={hasPermission(ctx, "haccp.record")} />
      <MoreLinks items={more} large label="Plus" />
    </div>
  );
}

/** Rappel mensuel des thermomètres, en quelques mots (v0.399). */
export function thermoHint(th: { total: number; due: number; unreliable: number; soon: number }): string {
  if (th.unreliable) return `${pluriel(th.unreliable, "non fiable", "non fiables")} : revérifier`;
  if (th.due) return `${th.due} à vérifier (eau glacée)`;
  if (!th.total) return "Vérification mensuelle à 0 °C";
  return th.soon ? `${th.soon} à vérifier bientôt` : "Tous vérifiés ce mois-ci";
}

import type { Metadata } from "next";
import {
  BellRing,
  CalendarClock,
  CalendarDays,
  Camera,
  Clock,
  FileText,
  Megaphone,
  MessageSquareReply,
  Newspaper,
  Percent,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  TabletSmartphone,
  Tags,
  Thermometer,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listEstablishments } from "@/lib/services/account/structure";
import { hasPermission } from "@/lib/auth/permissions";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { moduleSettingsFor } from "@/lib/shell/module-settings";
import { buttonClass, EmptyState, PageHeader } from "@/components/ui/primitives";
import { SettingsGroup, SettingsLink, SettingsPage } from "@/components/ui/settings-list";

export const metadata: Metadata = { title: "Réglages des modules" };

/** Icône de chaque module (titre du groupe). */
const MODULE_ICON: Record<string, LucideIcon> = {
  haccp: ShieldCheck,
  achats: ShoppingCart,
  planning: CalendarDays,
  pointeuse: Clock,
  reputation: Megaphone,
  rh: Users,
  ventes: Receipt,
};

/** Icône de chaque réglage ; les tablettes partagent la même. */
const LINK_ICON: Record<string, LucideIcon> = {
  "/haccp/heures": CalendarClock,
  "/haccp/equipements": Thermometer,
  "/haccp/parametres": SlidersHorizontal,
  "/achats/reglages": Percent,
  "/planning/modeles": CalendarDays,
  "/pointeuse/reglages": Camera,
  "/rh/trames": FileText,
  "/ventes/reglages": Tags,
  "/reputation/reponses": MessageSquareReply,
  "/reputation/actualites/reglages": Newspaper,
};
const iconFor = (href: string): LucideIcon =>
  href.endsWith("/appareils") ? TabletSmartphone : (LINK_ICON[href] ?? BellRing);

/**
 * Réglages des modules (audit Réglages RG-09b, lot 2) : un raccourci vers les réglages de chaque module ouvert.
 * v0.636.1 (demande de Jonas du 19/12/2026, « propre et minimaliste ») : une colonne, un groupe par module avec sa couleur.
 */
export default async function ModuleSettingsPage() {
  const s = await requirePage("structure.view");
  const view = viewOf(s.org);
  // Sans restaurant, chaque ligne ramenait à « Mes restaurants » (C07-165).
  const vide = !(await listEstablishments(s.ctx)).length;
  const cards = moduleSettingsFor(
    (slug) => moduleVisible(slug, view),
    (p) => hasPermission(s.ctx, p),
  );
  return (
    <>
      <PageHeader eyebrow="Réglages" title="Modules" description="Les réglages de chaque module, au même endroit." />
      {vide && hasPermission(s.ctx, "structure.manage") ? (
        <EmptyState
          title="Créez d'abord votre restaurant"
          action={
            <Link href="/administration" className={buttonClass()}>
              Mes restaurants
            </Link>
          }
        >
          Les réglages de chaque module s&apos;ouvrent dès qu&apos;il existe.
        </EmptyState>
      ) : cards.length === 0 ? (
        <EmptyState title="Aucun réglage de module pour votre accès">
          Vos modules n&apos;ont rien à régler ici, ou votre accès ne permet pas de les régler. La direction peut
          l&apos;ouvrir dans Réglages › Équipe et accès.
        </EmptyState>
      ) : (
        <SettingsPage data-module-settings>
          {cards.map((c) => (
            <SettingsGroup
              key={c.module}
              title={c.label}
              icon={MODULE_ICON[c.module] ?? SlidersHorizontal}
              tone={c.tone}
              data-module-settings-card={c.module}
            >
              {c.links.map((l) => (
                <SettingsLink
                  key={l.href}
                  href={l.href}
                  icon={iconFor(l.href)}
                  tone={c.tone}
                  label={l.label}
                  hint={l.hint}
                />
              ))}
            </SettingsGroup>
          ))}
        </SettingsPage>
      )}
    </>
  );
}

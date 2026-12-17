import type { Metadata } from "next";
import Link from "next/link";
import { CalendarHeart, ChefHat, MessageSquareQuote, UtensilsCrossed } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { STUDIO_TEMPLATES, formatOf, templateLabel } from "@/lib/studio/rules";
import { getBrand, listVisuals } from "@/lib/services/marketing/studio";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";

export const metadata: Metadata = { title: "Studio" };
const ICONS = {
  menu_du_jour: UtensilsCrossed,
  plat: ChefHat,
  evenement: CalendarHeart,
  avis: MessageSquareQuote,
} as const;
const frDate = (d: Date) =>
  d.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Paris",
  });

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const rows = await listVisuals(s.ctx, scope.establishmentIds);
  const brand = est ? await getBrand(s.ctx, est.id) : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Croissance"
        title="Studio"
        description="Des visuels prêts à publier sur Instagram et Facebook, aux couleurs de votre établissement : menu du jour, plat à la une, événement, avis client. Tout se dessine dans votre navigateur, sans service payant ; ALTAIR ne publie rien à votre place."
      />
      {manage && est && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {STUDIO_TEMPLATES.map((t) => {
            const Icon = ICONS[t.code];
            return (
              <Link
                key={t.code}
                href={`/studio/nouveau?m=${t.code}&e=${est.id}`}
                data-studio-new={t.code}
                className="group lift flex gap-3 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
                  style={{ background: brand?.primary }}
                >
                  <Icon size={20} aria-hidden />
                </span>
                <span>
                  <span className="block text-body font-semibold text-fg group-hover:text-accent">{t.label}</span>
                  <span className="block text-xs text-muted">{t.hint}</span>
                </span>
              </Link>
            );
          })}
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState title="Aucun visuel enregistré">
          Choisissez un modèle ci-dessus : l&apos;aperçu se met à jour à chaque saisie, puis téléchargez l&apos;image au
          bon format pour Instagram ou Facebook.
        </EmptyState>
      ) : (
        <Card className="p-0">
          <div className="px-4 pt-4">
            <CardTitle>Visuels enregistrés</CardTitle>
          </div>
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/studio/${r.id}`}
                  className="flex flex-wrap items-center gap-2 px-4 py-3 hover:bg-surface-2"
                  data-visual={r.title}
                >
                  <Badge tone="info">{templateLabel(r.template)}</Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
                  <span className="text-xs text-muted">
                    {formatOf(r.format).label}
                    {scope.selection === "all" ? ` · ${r.establishmentName}` : ""} · modifié le {frDate(r.updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

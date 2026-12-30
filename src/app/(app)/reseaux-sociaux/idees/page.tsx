import type { Metadata } from "next";
import Link from "next/link";
import { CalendarHeart, ChefHat, Clock, Image as ImageIcon, MessageSquareQuote, Sparkles } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { socialInsights, type ContentIdea } from "@/lib/services/marketing/social-insights";
import { WEEKDAYS } from "@/lib/social/insights";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Idées et horaires" };
const ICON: Record<ContentIdea["kind"], typeof Sparkles> = {
  plat: ChefHat,
  nouveau: Sparkles,
  moment: CalendarHeart,
  avis: MessageSquareQuote,
  photos: ImageIcon,
  rythme: Clock,
};
const METHOD = {
  statistiques: { label: "statistiques Meta", tone: "success" },
  ventes: { label: "ventes de la caisse", tone: "info" },
  defaut: { label: "repère par défaut", tone: "neutral" },
} as const;
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export default async function SocialIdeasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <PageHeader title="Idées et horaires" description="Aucun établissement accessible." />;
  const { best, ideas, repeatDays } = await socialInsights(s.ctx, est.id);
  // Rien de mesuré encore : une ligne, au lieu de sept fois le même repère et la même phrase (C04-468).
  const sansMesure = ORDER.every((wd) => best[wd]!.method === "defaut");
  // Audit total v0.700 AX-08 (v0.702) : « Préparer » ouvre la programmation, réservée à qui peut publier.
  const canPublish = hasPermission(s.ctx, "marketing.manage");
  return (
    <>
      <PageHeader
        eyebrow="Réseaux sociaux"
        title="Idées et horaires"
        description="Quoi publier et quand, calculé à partir de vos données : statistiques des publications passées, heures de pointe de la caisse, plats les plus vendus et leurs photos, nouveautés de la carte, beaux avis et moments de l'année. Sans clé d'IA payante."
        actions={
          scope.establishments.length > 1 ? (
            <EstablishmentPicker
              action="/reseaux-sociaux/idees"
              establishments={scope.establishments}
              selected={est.id}
            />
          ) : undefined
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.3fr_1fr]">
        <Card data-section="ideas">
          <CardTitle
            hint={`Un sujet publié il y a moins de ${repeatDays} jours n'est pas reproposé (anti-répétition).`}
          >
            Idées de contenu
          </CardTitle>
          {!ideas.length ? (
            <EmptyState title="Rien à proposer pour l'instant">
              Les idées arrivent avec les ventes, les fiches techniques, les avis et les moments de l&apos;année.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {ideas.map((i) => {
                const Icon = ICON[i.kind];
                return (
                  <li key={i.key} className="flex gap-3 py-3" data-idea={i.kind}>
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Icon size={18} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{i.title}</span>
                      <span className="block text-xs text-muted">{i.detail}</span>
                    </span>
                    {i.href && (canPublish || !i.href.startsWith("/instagram/programmer")) && (
                      <Link
                        href={i.href}
                        className="inline-flex min-h-11 items-center self-center text-sm font-medium text-accent hover:underline"
                        aria-label={`Préparer : ${i.title}`}
                      >
                        Préparer
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card data-section="best-times">
          <CardTitle hint="À choisir dans « Programmer » pour vos publications.">Meilleurs horaires</CardTitle>
          <ul className="divide-y divide-border">
            {(sansMesure ? ORDER.slice(0, 1) : ORDER).map((wd) => {
              const b = best[wd]!;
              return (
                <li key={wd} className="py-2.5 text-sm" data-best-time={b.time}>
                  <p className="flex items-center gap-3">
                    <span className="w-28 shrink-0 first-letter:uppercase">
                      {sansMesure ? "Tous les jours" : WEEKDAYS[wd]}
                    </span>
                    <span className="num font-semibold">{b.time.replace(":", " h ")}</span>
                    <Badge tone={METHOD[b.method].tone} className="ml-auto">
                      {METHOD[b.method].label}
                    </Badge>
                  </p>
                  <p className="mt-0.5 text-xs text-muted">{b.reason}</p>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Ordre de priorité : statistiques Meta dès 8 publications mesurées, puis heures de pointe des ventes
            horodatées (2 h avant), sinon 11 h. Recalculé à chaque affichage.
          </p>
        </Card>
      </div>
    </>
  );
}

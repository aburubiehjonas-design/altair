import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { NOTHING_HELP, PREPARER_GONE, nothingToTell } from "@/lib/services/marketing/google-posts-commun";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../../scope-data";
import { DAYS, FormulaireRythme, PublicationAuto } from "./reglages-parties";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";

export const metadata: Metadata = { title: "Rythme des actualités Google" };
export const dynamic = "force-dynamic";
export default async function GooglePostSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const st = await getGooglePostSettings(s.ctx, est.id);
  const manage = hasPermission(s.ctx, "reviews.manage");
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Actualités Google · ${est.name}`}
        title="Rythme et publication"
        description="Choisissez quand publier (jours précis ou un nombre par semaine) et à partir de quoi ALTAIR prépare les actualités. Rien n'est inventé : une source sans donnée est simplement ignorée."
      />
      <ChoixRestaurant page="/reputation/actualites/reglages" establishments={scope.establishments} selected={est.id} />
      <div className="mb-4">
        <Alert
          tone={st.readiness.ready ? "success" : st.readiness.code === "demo" ? "demo" : "warning"}
          title={st.readiness.text}
        >
          {st.readiness.href && (
            <Link href={st.readiness.href} className="underline">
              Voir
            </Link>
          )}
        </Alert>
      </div>
      {st.preparationStopped && (
        <div className="mb-4">
          <Alert tone="warning" title={PREPARER_GONE} />
        </div>
      )}
      {st.nothingFor && (
        <div className="mb-4" data-gpost-nothing>
          <Alert tone="warning" title={nothingToTell(st.nothingFor, todayParis())}>
            {NOTHING_HELP}
          </Alert>
        </div>
      )}
      <p className="mb-4 text-sm text-muted" data-ai-state>
        {st.state.aiReady
          ? "Textes proposés par l'IA (clé Anthropic de l'organisation, plafond mensuel commun à l'assistant). En cas de souci ou de plafond atteint, ALTAIR utilise ses modèles."
          : "Textes préparés par les modèles d'ALTAIR."}
      </p>

      {manage ? (
        <FormulaireRythme st={st} est={est} />
      ) : (
        <Card>
          <p className="text-sm">
            {st.enabled
              ? `Préparation active : ${st.scheduleMode === "per_week" ? `${st.perWeek} par semaine` : st.weekdays.map((d) => DAYS[d - 1]).join(", ")} à ${st.postTime}.`
              : "Préparation automatique non activée."}
          </p>
        </Card>
      )}

      <PublicationAuto st={st} est={est} manage={manage} />
    </Fragment>
  );
}

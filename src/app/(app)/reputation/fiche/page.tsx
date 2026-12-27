import type { Metadata } from "next";
import { Fragment } from "react";
import { requirePage } from "@/lib/auth/session";
import { getGoogleFiche, googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { GoogleReadingAlert } from "@/components/google/reading-alert";
import { loadScope } from "../../scope-data";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { AvisDuMois, RepartitionNotes, VersNoteSuivante } from "./fiche-avis";
import { ChiffresFiche, EtatLecture } from "./fiche-chiffres";
import { FicheACompleter, InfosFiche } from "./fiche-infos";
import { Recherches, VuesParMois } from "./fiche-recherches";

export const metadata: Metadata = { title: "Ma fiche Google" };
export const dynamic = "force-dynamic";

export default async function GoogleFichePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const today = todayParis();
  const [f, problems] = await Promise.all([
    getGoogleFiche(s.ctx, est.id, today),
    googleReadingProblems(s.ctx, [est.id]),
  ]);
  // Fiche non reliée : seules la note et les avis (déjà dans ALTAIR) s'affichent, pas une rangée de « Donnée manquante » (MKA-02).
  const linked = !!f.location;
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Ma fiche Google"
        description="Ce que votre fiche Google donne : vues, appels, itinéraires, recherches, avis du mois et nombre d'avis 5 ★ pour passer à la note suivante."
      />
      <ChoixRestaurant page="/reputation/fiche" establishments={scope.establishments} selected={est.id} />
      <GoogleReadingAlert problems={problems} />
      <EtatLecture f={f} problems={problems} />
      <ChiffresFiche f={f} linked={linked} />
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <AvisDuMois f={f} />
        <VersNoteSuivante f={f} />
      </div>

      {linked && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <VuesParMois f={f} />
          <Recherches f={f} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <RepartitionNotes f={f} />
        {linked && (
          <>
            <InfosFiche f={f} />
            <FicheACompleter f={f} est={est} />
          </>
        )}
      </div>
    </Fragment>
  );
}

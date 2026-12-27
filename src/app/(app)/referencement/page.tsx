import type { Metadata } from "next";
import { Fragment } from "react";
import { requirePage } from "@/lib/auth/session";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { seoPageData } from "./referencement-donnees";
import { SeoChecks } from "./referencement-score";
import { PublicSheet } from "./referencement-fiche";
import { DirectoryList } from "./referencement-sites";
import { PublicPageCard } from "./referencement-page-publique";

export const metadata: Metadata = { title: "Référencement" };

export default async function SeoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const donnees = await seoPageData(s, searchParams);
  if (!donnees)
    return (
      <>
        <PageHeader eyebrow="Marketing · Google" title="Référencement" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const {
    canStructure,
    cat,
    count,
    est,
    fbLinked,
    g,
    ga,
    gf,
    gg,
    href,
    i,
    keywords,
    manage,
    meta,
    p,
    pageSeen,
    pg,
    scope,
    statut,
    todo,
  } = donnees;

  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Référencement"
        description="Une seule fiche, reprise automatiquement de vos données (établissement, horaires de réservation, réservation en ligne, avis), à l'identique sur Google, les annuaires, votre site et pour les assistants IA. Votre fiche Google ne change que quand vous enregistrez ici ; ALTAIR n'invente aucun avis ni aucune position."
      />
      <ChoixRestaurant page="/referencement" establishments={scope.establishments} selected={est.id} />

      <SeoChecks canStructure={canStructure} est={est} g={g} s={s} todo={todo} />

      <PublicSheet
        est={est}
        fbLinked={fbLinked}
        g={g}
        ga={ga}
        gf={gf}
        gg={gg}
        i={i}
        keywords={keywords}
        manage={manage}
        meta={meta}
        p={p}
      />

      <DirectoryList
        cat={cat}
        count={count}
        est={est}
        g={g}
        href={href}
        i={i}
        manage={manage}
        pg={pg}
        statut={statut}
      />

      {p?.publicSlug && (
        <PublicPageCard est={est} manage={manage} slug={p.publicSlug} enabled={p.publicEnabled} pageSeen={pageSeen} />
      )}
    </Fragment>
  );
}

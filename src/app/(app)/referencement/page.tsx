import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import { Fragment, type ComponentProps } from "react";
import { requirePage } from "@/lib/auth/session";
import type { AccessContext } from "@/lib/auth/permissions";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { ficheGoogle, seoPageData } from "./referencement-donnees";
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
  const { canStructure, cat, count, est, g, href, i, keywords, manage, p, pageSeen, pg, scope, statut, todo } = donnees;

  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Référencement"
        description="Une seule fiche, reprise automatiquement de vos données (établissement, horaires de réservation, réservation en ligne, avis), à l'identique sur Google, les annuaires, votre site et pour les assistants IA. Votre fiche Google ne change que quand vous enregistrez ici ; ALTAIR n'invente aucun avis ni aucune position."
      />
      <ChoixRestaurant page="/referencement" establishments={scope.establishments} selected={est.id} />

      <SeoChecks canStructure={canStructure} est={est} g={g} s={s} todo={todo} />

      <LuDehors chez="Google" partie={() => FichePublique({ ctx: s.ctx, est, g, i, keywords, manage, p })} />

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

/** La fiche attend la réponse de Google ; le reste de la page, non. */
async function FichePublique({
  ctx,
  ...reste
}: { ctx: AccessContext } & Omit<ComponentProps<typeof PublicSheet>, "gg" | "gf" | "ga" | "meta" | "fbLinked">) {
  return <PublicSheet {...reste} {...await ficheGoogle(ctx, reste.est.id)} />;
}

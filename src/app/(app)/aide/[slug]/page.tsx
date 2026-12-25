import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { HELP_AREAS, RENAMED, guideBySlug } from "@/lib/help";
import { elsewhere, guidesOf, myOwnGuides } from "@/lib/help/access";
import { GuideList } from "@/components/help/guide-list";
import { Elsewhere } from "@/components/help/elsewhere";
import { GuideSteps } from "@/components/help/steps";
import { Alert, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: guideBySlug((await params).slug)?.title ?? "Aide" };
}

/** Un guide : ses étapes, le bouton qui ouvre la bonne page, et une issue si cela ne marche pas. */
export default async function GuidePage({ params }: Props) {
  const s = await requirePage();
  const { slug } = await params;
  const guide = guideBySlug(slug);
  if (!guide && RENAMED[slug]) redirect(`/aide/${RENAMED[slug]}`);
  if (!guide) notFound();
  // Un responsable ouvre aussi les gestes de son propre espace : la page disait « Votre compte n'ouvre pas cette page ».
  const mine = [...(await guidesOf(s)), ...(guide.area === "salarie" ? await myOwnGuides(s) : [])];
  const allowed = mine.some((g) => g.slug === guide.slug);
  const place = allowed ? null : await elsewhere(s, guide);
  const area = HELP_AREAS.find((a) => a.code === guide.area)!;
  const others = mine.filter((g) => g.area === guide.area && g.slug !== guide.slug);
  // Les guides voisins : ceux qui suivent dans l'ordre du module, puis le début.
  const at = mine.filter((g) => g.area === guide.area).findIndex((g) => g.slug === guide.slug);
  const next = [...others.slice(Math.max(at, 0)), ...others.slice(0, Math.max(at, 0))].slice(0, 4);
  const about = `/idees?${new URLSearchParams({ depuis: `/aide/${guide.slug}`, type: "question", sujet: guide.title })}`;
  return (
    <div className="max-w-3xl">
      <Link
        href="/aide"
        className="-mt-2 mb-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Toute l&apos;aide
      </Link>
      <PageHeader title={guide.title} meta={area.label} />
      <Card data-guide={guide.slug}>
        <GuideSteps guide={guide} />
        <div className="mt-6">
          {allowed ? (
            <Link href={guide.href} className={`${buttonClass("primary")} max-sm:w-full`} data-guide-open>
              Ouvrir « {guide.open} »
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : place ? (
            <Elsewhere place={place} />
          ) : (
            <Alert tone="info" title="Votre compte n'ouvre pas cette page">
              Votre rôle ne l&apos;ouvre pas, ou ce geste n&apos;existe pas pour votre restaurant. Demandez à la
              personne qui gère le restaurant.
            </Alert>
          )}
        </div>
      </Card>
      <p className="mb-4 mt-4 text-sm text-muted">
        Cela ne marche pas ?{" "}
        <Link
          href={about}
          className="inline-flex min-h-6 items-center font-medium text-accent underline underline-offset-2 pointer-coarse:min-h-11"
        >
          Poser une question
        </Link>
      </p>
      {next.length > 0 && (
        <Card>
          <CardTitle>À lire aussi</CardTitle>
          <GuideList guides={next} />
        </Card>
      )}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { GLOSSARY, GLOSSARY_THEMES } from "@/lib/help";
import { Fold } from "@/components/help/fold";
import { TermText } from "@/components/help/steps";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Les mots expliqués" };

/** Lexique : chaque mot difficile d'ALTAIR en une ou deux phrases, avec le calcul exact quand il y en a un. */
export default async function LexiquePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage();
  const { mot } = await searchParams;
  return (
    <>
      <Link
        href="/aide"
        className="-mt-2 mb-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Toute l&apos;aide
      </Link>
      <PageHeader title="Les mots expliqués" meta="Touchez un mot pour lire ce qu'il veut dire." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {GLOSSARY_THEMES.map((th) => (
          <Card key={th.code} data-lexique={th.code}>
            <CardTitle>{th.label}</CardTitle>
            <div className="divide-y divide-border">
              {GLOSSARY.filter((t) => t.theme === th.code).map((t) => (
                <Fold key={t.slug} id={t.slug} title={t.term} open={mot === t.slug}>
                  <TermText term={t} />
                </Fold>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

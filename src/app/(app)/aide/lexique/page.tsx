import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { GLOSSARY, GLOSSARY_THEMES, searchTerms } from "@/lib/help";
import { Fold } from "@/components/help/fold";
import { HelpSearch } from "@/components/help/search-box";
import { TermText } from "@/components/help/steps";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Les mots expliqués" };

/** Lexique : chaque mot difficile d'ALTAIR en une ou deux phrases, avec le calcul exact quand il y en a un. */
export default async function LexiquePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage();
  const { mot, q: raw } = await searchParams;
  const q = (typeof raw === "string" ? raw : "").trim().slice(0, 100);
  const terms = q ? searchTerms(q) : null;
  const found =
    terms &&
    (terms.length > 1 ? `${terms.length} mots trouvés.` : terms.length ? "1 mot trouvé." : "Aucun mot trouvé.");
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
      <HelpSearch
        q={q}
        action="/aide/lexique"
        label="Quel mot cherchez-vous ?"
        placeholder="Ex. food cost"
        hint={`${GLOSSARY.length} mots expliqués simplement.`}
        found={found}
      />
      {terms ? (
        <Card className="max-w-3xl" data-lexique-resultats>
          {terms.length > 0 ? (
            <div className="divide-y divide-border">
              {terms.map((t, i) => (
                <Fold key={`${q}${t.slug}`} id={t.slug} title={t.term} open={i === 0}>
                  <TermText term={t} />
                </Fold>
              ))}
            </div>
          ) : (
            <p className="text-body text-fg">{`Le mot «\u00a0${q}\u00a0» n'est pas encore expliqué ici.`}</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={`/aide?${new URLSearchParams({ q })}`} className={buttonClass("secondary")}>
              Chercher dans toute l&apos;aide
            </Link>
            <Link href="/aide/lexique" className={buttonClass("ghost")}>
              Voir tous les mots
            </Link>
          </div>
        </Card>
      ) : (
        <div className="grid items-start gap-3 sm:gap-6 lg:grid-cols-2">
          {GLOSSARY_THEMES.map((th) => {
            const words = GLOSSARY.filter((t) => t.theme === th.code);
            // Au téléphone, les thèmes sont repliés : 71 lignes prenaient six écrans. Un mot ouvert depuis un lien ouvre le sien.
            return (
              <PhoneFold key={th.code} label={`${th.label} (${words.length})`} open={words.some((t) => t.slug === mot)}>
                <Card data-lexique={th.code}>
                  <CardTitle>{th.label}</CardTitle>
                  <div className="divide-y divide-border">
                    {words.map((t) => (
                      <Fold key={t.slug} id={t.slug} title={t.term} open={mot === t.slug}>
                        <TermText term={t} />
                      </Fold>
                    ))}
                  </div>
                </Card>
              </PhoneFold>
            );
          })}
        </div>
      )}
    </>
  );
}

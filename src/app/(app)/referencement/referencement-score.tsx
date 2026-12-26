import type { requirePage } from "@/lib/auth/session";
import { fr } from "@/lib/site/typo";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import Link from "next/link";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { FigureCard } from "@/components/finance/figure";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import type { SeoPageData } from "./referencement-donnees";

/** Le score et ce qu'il reste à faire. */
export function SeoChecks({
  canStructure,
  est,
  g,
  s,
  todo,
}: {
  canStructure: SeoPageData["canStructure"];
  est: SeoPageData["est"];
  g: SeoPageData["g"];
  s: Awaited<ReturnType<typeof requirePage>>;
  todo: SeoPageData["todo"];
}) {
  return (
    <div className="mb-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[280px_1fr]">
      <div className="space-y-2">
        <div>
          <h2 className="sr-only">Chiffres clés</h2>
          <FigureCard figure={g.score} emphasis />
        </div>
        <p className="px-1 text-sm text-muted">
          Compte pour 40 points de votre{" "}
          <Link href={`/referencement/mots-cles?e=${est.id}`} className="text-accent underline underline-offset-2">
            score SEO local
          </Link>
          .
        </p>
      </div>
      <Card data-seo-checks>
        <CardTitle hint={`${pluriel(g.checks.length - todo.length, "critère rempli")} sur ${g.checks.length}`}>
          À faire pour être mieux trouvé
        </CardTitle>
        {todo.length === 0 ? (
          <p className="text-sm text-success">
            Tout est en ordre. Vérifiez vos annuaires après chaque changement d&apos;horaires ou de téléphone.
          </p>
        ) : (
          <ul className="space-y-2">
            {todo.map((c) => (
              <li key={c.code} className="flex items-start gap-2 text-sm" data-check={c.code}>
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                <span className="min-w-0 flex-1">
                  <b>{c.label}</b> · {fr(c.advice)}
                  {c.href && lienOuvrable(s.ctx, c.href) && (canStructure || !c.href.startsWith("/administration")) && (
                    <>
                      {" "}
                      <Link
                        href={lienEtablissement(c.href, est.id)}
                        className="text-accent underline underline-offset-2"
                      >
                        Ouvrir
                      </Link>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {g.checks.some((c) => c.ok) && (
          <p className="mt-3 flex flex-wrap gap-1.5">
            {g.checks
              .filter((c) => c.ok)
              .map((c) => (
                <Badge key={c.code} tone="success">
                  <CheckCircle2 className="mr-0.5 inline h-3 w-3" aria-hidden />
                  {c.label}
                </Badge>
              ))}
          </p>
        )}
      </Card>
    </div>
  );
}

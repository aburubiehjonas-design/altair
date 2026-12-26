import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle } from "@/components/ui/primitives";
import { setPublicPageAction } from "./actions";
import { publicRestaurantUrl } from "@/lib/services/marketing/visibility";
import { btn } from "./referencement-commun";
import type { SeoPageData } from "./referencement-donnees";

/** La page publique du restaurant. */
export function PublicPageCard({
  est,
  manage,
  slug,
  enabled,
  pageSeen,
}: {
  est: SeoPageData["est"];
  manage: SeoPageData["manage"];
  slug: string;
  enabled: boolean;
  pageSeen: SeoPageData["pageSeen"];
}) {
  return (
    <Card className="mt-6" data-public-page={enabled ? "en-ligne" : "retiree"}>
      <CardTitle>Page publique du restaurant</CardTitle>
      <p className="mb-3 text-sm text-muted">
        {enabled ? (
          <>
            {pageSeen
              ? "En ligne, visible de tous et de Google :"
              : "Mise en ligne, mais cachée : une société de test n'est jamais montrée au public."}{" "}
            <a
              href={publicRestaurantUrl(slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all text-accent underline underline-offset-2"
            >
              {publicRestaurantUrl(slug)}
            </a>
            . Adresse, horaires et contact suivent cette fiche.
          </>
        ) : (
          "Retirée d'internet. Remise en ligne, elle garde la même adresse."
        )}
      </p>
      {manage && (
        <ActionForm
          action={setPublicPageAction}
          hidden={{ establishmentId: est.id, enabled: enabled ? "0" : "1" }}
          submit={enabled ? "Retirer la page" : "Remettre en ligne"}
          confirm={
            enabled
              ? "Retirer la page d'internet ? Les liens déjà partagés ne marcheront plus tant qu'elle est retirée."
              : undefined
          }
          buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
        />
      )}
    </Card>
  );
}

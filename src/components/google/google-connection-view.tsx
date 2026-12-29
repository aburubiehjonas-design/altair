import type { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { GoogleAccountError } from "@/lib/services/account/google-account";
import { getGoogleStatus, listGoogleLocations } from "@/lib/services/marketing/google-business";
import { Alert, Card } from "@/components/ui/primitives";
import { AccesAOuvrir, AccesEnAttente, CompteRelie, FichesGoogle } from "./google-connection-parties";
import { GoogleConnectTutorial } from "@/components/google/google-connect-tutorial";
import { GoogleError } from "@/lib/google/business";
import { raisonLisible } from "@/lib/errors";

type Session = Awaited<ReturnType<typeof requirePage>>;

/**
 * Connexion Google (fiche, avis, réponses) : depuis la v0.569 (demande du porteur, 18/12/2026) dans Réglages › Connexions,
 * plus dans le sous-menu Google du module Marketing. Les messages de retour (`relie`, `erreur`) sont affichés par la page.
 */
export async function GoogleConnectionView({ s, back }: { s: Session; back: string }) {
  const st = await getGoogleStatus(s.ctx);
  // Connexion directe : retour sur la page qui l'affiche, sans passer par la page « Comptes à relier » (masquée).
  const connectHref = `/connect/oauth/google?retour=${back}`;
  // Relier le compte Google : bouton unique « Se connecter avec Google » (Comptes à relier, ADR-142). Ici : fiche par établissement.
  const canConnect = hasPermission(s.ctx, "connect.manage");
  const canSync = hasPermission(s.ctx, "reviews.manage");
  let locations: Awaited<ReturnType<typeof listGoogleLocations>> = [];
  const skipped: string[] = []; // comptes que Google a refusé de lire
  let locError: string | null = null;
  // Compte relié mais Google n'a pas encore ouvert les API Business Profile au projet d'ALTAIR (quota 0 ou API non activées).
  let apiPending = false;
  if (st.connected && canConnect) {
    try {
      locations = await listGoogleLocations(s.ctx, new Date(), undefined, undefined, skipped);
    } catch (e) {
      locError =
        e instanceof GoogleError || e instanceof GoogleAccountError
          ? e.message
          : raisonLisible(e, "Liste des établissements Google indisponible.");
      apiPending = (e instanceof GoogleError && e.detail === "quota") || /quota 0/.test(locError);
    }
  }
  return (
    <>
      {st.isDemo ? (
        <Card>
          <Alert tone="demo" title="Organisation de démonstration : aucune connexion à Google.">
            Rien n&apos;est lu ni publié sur Google depuis une organisation de démonstration.
          </Alert>
        </Card>
      ) : !st.configured ? (
        <div className="space-y-6">
          <GoogleConnectTutorial available={false} canConnect={canConnect} connectHref={connectHref} step="account" />
          {s.user.platformAdmin && <AccesAOuvrir />}
        </div>
      ) : !st.hasToken ? (
        <div data-google-state="ready">
          <GoogleConnectTutorial available canConnect={canConnect} connectHref={connectHref} step="account" />
        </div>
      ) : (
        <div className="space-y-6" data-google-state={st.connected ? "connected" : "error"}>
          {apiPending && <AccesEnAttente platformAdmin={s.user.platformAdmin} />}
          {st.connected && !apiPending && st.establishments.some((e) => !e.location) && (
            <GoogleConnectTutorial available canConnect={canConnect} connectHref={connectHref} step="location" />
          )}
          <CompteRelie
            st={st}
            canConnect={canConnect}
            wholeAccount={s.ctx.establishmentIds === null}
            connectHref={connectHref}
          />
          <FichesGoogle
            st={st}
            lecture={{ locations, skipped, locError, apiPending }}
            canConnect={canConnect}
            canSync={canSync}
          />
        </div>
      )}
    </>
  );
}

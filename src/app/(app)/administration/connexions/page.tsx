import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { GoogleConnectionView } from "@/components/google/google-connection-view";
import { CONNECTIONS_PATH, NetworkConnection } from "@/components/social/network-views";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Connexions" };
export const dynamic = "force-dynamic";

/**
 * Réglages › Connexions (v0.568, demande du porteur du 18/12/2026) : tous les comptes à relier au même endroit (Google,
 * Facebook et Instagram, Pennylane quand la Finance est ouverte). Les onglets « Connexion » des modules sont retirés et
 * leurs anciennes adresses mènent ici.
 */
export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  const sp = await searchParams;
  const view = viewOf(s.org);
  const google = moduleVisible("reputation", view) && hasPermission(s.ctx, "reviews.view");
  const meta = moduleVisible("instagram", view) && hasPermission(s.ctx, "marketing.view");
  const pennylane = moduleVisible("banque", view) && hasPermission(s.ctx, "bank.view");
  const flash = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).slice(0, 300) : null);
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Connexions"
        description="Reliez ici vos comptes une seule fois : ALTAIR lit et publie ensuite tout seul dans chaque module."
      />
      {flash("relie") && (
        <div className="mb-4">
          <Alert tone="success" title={flash("relie")!} />
        </div>
      )}
      {flash("erreur") && (
        <div className="mb-4">
          <Alert tone="danger" title={flash("erreur")!} />
        </div>
      )}
      {!google && !meta && !pennylane ? (
        <EmptyState title="Aucune connexion pour votre accès">
          Les comptes Google, Facebook et Instagram se relient ici quand le module Marketing est ouvert.
        </EmptyState>
      ) : (
        <div className="space-y-10">
          {google && (
            <section aria-labelledby="cx-google" data-connection="google">
              <h2 id="cx-google" className="mb-1 text-h3 font-bold text-fg">
                Google
              </h2>
              <p className="mb-4 text-sm text-muted">Votre fiche : avis, réponses, actualités et bouton Réserver.</p>
              <GoogleConnectionView s={s} back={CONNECTIONS_PATH} />
            </section>
          )}
          {meta && (
            <section aria-labelledby="cx-meta" data-connection="meta">
              <h2 id="cx-meta" className="mb-1 text-h3 font-bold text-fg">
                Facebook et Instagram
              </h2>
              <p className="mb-4 text-sm text-muted">
                Une seule connexion pour publier sur les deux et lire les statistiques.
              </p>
              <NetworkConnection s={s} network="instagram" sp={sp} path={CONNECTIONS_PATH} embedded />
            </section>
          )}
          {pennylane && (
            <section aria-labelledby="cx-pennylane" data-connection="pennylane">
              <h2 id="cx-pennylane" className="mb-3 text-h3 font-bold text-fg">
                Pennylane
              </h2>
              <Card className="max-w-2xl">
                <CardTitle>Comptabilité et banque</CardTitle>
                <Link
                  href="/banque/pennylane"
                  className="flex min-h-12 items-center gap-3 text-sm font-semibold no-underline hover:text-accent"
                >
                  <span className="flex-1">Relier ou gérer Pennylane</span>
                  <ChevronRight aria-hidden className="h-4 w-4 text-muted" />
                </Link>
              </Card>
            </section>
          )}
        </div>
      )}
    </>
  );
}

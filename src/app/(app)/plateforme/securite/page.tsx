import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { securityOverview } from "@/lib/services/platform/security-overview";
import { listPlatformAdministrators } from "@/lib/services/platform/admin-journal";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { dateTimeFr } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Sécurité");
export const dynamic = "force-dynamic";

const nf = new Intl.NumberFormat("fr-FR");

/**
 * Admin ALTAIR › Technique › Sécurité (audit cyber v0.610, CY-16) : échecs de connexion, événements sensibles des
 * 7 derniers jours et dernières assistances. Super-administrateur seulement (404 sinon). Lecture seule.
 */
export default async function PlatformSecurityPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [o, admins] = await Promise.all([securityOverview(s.user.id), listPlatformAdministrators(s.user.id)]);
  const watched = o.events.filter((e) => e.watch).length;

  const tiles: [number, string][] = [
    [o.failedLogins.hour, "connexions refusées sur la dernière heure"],
    [o.failedLogins.day, "connexions refusées sur 24 heures"],
    [o.failedMfa.day, "codes à 6 chiffres refusés sur 24 heures"],
  ];
  return (
    <>
      <div className="grid gap-6" data-securite>
        <section aria-label="Connexions refusées">
          <p className="mb-2 text-xs text-muted">
            Essais refusés sur la page de connexion, toutes adresses confondues.
          </p>
          <ul className="grid gap-3 sm:grid-cols-3">
            {tiles.map(([n, label]) => (
              <li
                key={label}
                className="flex items-baseline gap-3 rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 sm:block"
              >
                <span className="num block text-2xl font-semibold text-fg">{nf.format(n)}</span>
                <span className="block text-xs leading-snug text-muted">{label}</span>
              </li>
            ))}
          </ul>
        </section>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Card>
            <CardTitle
              hint="Événements du journal d'audit de tous les comptes. « À regarder » : plus que d'habitude (moyenne des 4 semaines d'avant). Touchez une ligne pour voir le détail."
              action={
                watched ? (
                  <Badge tone="warning">{watched} à regarder</Badge>
                ) : (
                  <Badge tone="success">Rien d&apos;anormal</Badge>
                )
              }
            >
              7 derniers jours
            </CardTitle>
            <ul className="divide-y divide-border text-sm" data-securite-evenements>
              {[...o.events]
                .sort((x, y) => Number(y.watch) - Number(x.watch))
                .map((e) => (
                  <li key={e.action} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                    {e.count ? (
                      <Link
                        href={`/plateforme/base-de-donnees/qui-a-fait-quoi?q=${e.action}`}
                        className="inline-flex min-h-6 min-w-0 flex-1 items-center text-accent hover:underline pointer-coarse:min-h-11"
                      >
                        {e.label}
                      </Link>
                    ) : (
                      <span className="min-w-0 flex-1">{e.label}</span>
                    )}
                    {e.usual > 0 && (
                      <span className="shrink-0 text-xs text-muted">d&apos;habitude {nf.format(e.usual)}</span>
                    )}
                    <span className="num min-w-10 text-right font-semibold">{nf.format(e.count)}</span>
                    {e.watch ? <Badge tone="warning">À regarder</Badge> : <Badge tone="neutral">Normal</Badge>}
                  </li>
                ))}
            </ul>
          </Card>
          <div className="grid gap-6">
            <Card data-administrateurs>
              <CardTitle hint="Personnes qui peuvent ouvrir cette administration. Ce droit se donne seulement sur le serveur, jamais depuis un écran.">
                Administrateurs ALTAIR
              </CardTitle>
              <ul className="divide-y divide-border text-sm">
                {admins.map((a) => (
                  <li key={a.id} className="py-2 first:pt-0 last:pb-0">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{a.displayName}</span>
                      {!a.active && <Badge tone="neutral">Désactivé</Badge>}
                      {a.codeActive ? (
                        <Badge tone="success">Code à 6 chiffres actif</Badge>
                      ) : (
                        <Badge tone="warning">Sans code à 6 chiffres</Badge>
                      )}
                    </p>
                    <p className="break-all text-xs text-muted">{a.email}</p>
                    <p className="text-xs text-muted">Dernière connexion : {dateTimeFr(a.lastLoginAt)}</p>
                  </li>
                ))}
              </ul>
              <Link
                href="/plateforme/journal"
                className="mt-3 inline-flex min-h-6 items-center text-sm font-medium text-accent hover:underline pointer-coarse:min-h-11"
              >
                Voir leurs actions
              </Link>
            </Card>
            <Card>
              <CardTitle hint="Chaque assistance est aussi écrite au journal du restaurant, avec son motif.">
                Dernières assistances ALTAIR
              </CardTitle>
              {o.assistances.length ? (
                <ul className="divide-y divide-border text-sm">
                  {o.assistances.map((a) => (
                    <li key={a.at.toISOString() + a.organization} className="py-2 first:pt-0 last:pb-0">
                      <p className="flex flex-wrap items-baseline justify-between gap-2">
                        {a.organizationId ? (
                          <Link
                            href={`/plateforme/${a.organizationId}`}
                            className="inline-flex min-h-6 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
                          >
                            {a.organization}
                          </Link>
                        ) : (
                          <span className="font-medium">{a.organization}</span>
                        )}
                        <span className="text-xs text-muted">{dateTimeFr(a.at)}</span>
                      </p>
                      <p className="text-xs text-muted">
                        Par {a.admin} · Motif : {a.reason ?? "Non indiqué (avant la v0.618)"}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Aucune assistance enregistrée.</p>
              )}
            </Card>
            <Card>
              <CardTitle hint="À comparer aux avis de sécurité de l'éditeur (nextjs.org/blog).">
                Moteur du site
              </CardTitle>
              <p className="text-sm">Next.js {o.nextVersion ?? "Donnée manquante"}</p>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}

import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { securityOverview } from "@/lib/services/platform/security-overview";
import { Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../tabs";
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
  const o = await securityOverview(s.user.id);
  const watched = o.events.filter((e) => e.watch).length;

  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="securite" />
      <div className="grid gap-6" data-securite>
        <Card>
          <CardTitle hint="Essais refusés sur la page de connexion, toutes adresses confondues.">
            Connexions refusées
          </CardTitle>
          <ul className="grid gap-2 text-sm sm:grid-cols-3">
            <li>
              <span className="text-2xl font-semibold">{nf.format(o.failedLogins.hour)}</span> sur la dernière heure
            </li>
            <li>
              <span className="text-2xl font-semibold">{nf.format(o.failedLogins.day)}</span> sur 24 heures
            </li>
            <li>
              <span className="text-2xl font-semibold">{nf.format(o.failedMfa.day)}</span> codes à 6 chiffres refusés
              sur 24 heures
            </li>
          </ul>
        </Card>
        <Card>
          <CardTitle
            hint="Événements du journal d'audit de tous les comptes. « À regarder » : plus que l'habitude attendue."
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
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Événement</th>
                <th className="text-right">Nombre</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {o.events.map((e) => (
                <tr key={e.action}>
                  <td>{e.label}</td>
                  <td className="text-right">{nf.format(e.count)}</td>
                  <td>{e.watch ? <Badge tone="warning">À regarder</Badge> : <Badge tone="neutral">Normal</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card>
          <CardTitle hint="Chaque assistance est aussi écrite au journal du restaurant, avec son motif.">
            Dernières assistances ALTAIR
          </CardTitle>
          {o.assistances.length ? (
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Par</th>
                  <th>Motif</th>
                </tr>
              </thead>
              <tbody>
                {o.assistances.map((a) => (
                  <tr key={a.at.toISOString() + a.organization}>
                    <td>{dateTimeFr(a.at)}</td>
                    <td>{a.organization}</td>
                    <td>{a.admin}</td>
                    <td>{a.reason ?? "Non indiqué (avant la v0.618)"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted">Aucune assistance enregistrée.</p>
          )}
        </Card>
        <Card>
          <CardTitle hint="À comparer aux avis de sécurité de l'éditeur (nextjs.org/blog).">Moteur du site</CardTitle>
          <p className="text-sm">Next.js {o.nextVersion ?? "Donnée manquante"}</p>
        </Card>
      </div>
    </>
  );
}

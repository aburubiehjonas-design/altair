import { offerShown } from "@/lib/billing/switch";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { RETENTION_OFFSETS, dataRoom } from "@/lib/services/platform/data-room";
import { billingRevenue } from "@/lib/services/billing/revenue";
import { RevenueCard, fitTable, moisFr } from "./revenue-card";
import { Card, CardTitle } from "@/components/ui/primitives";
import { dateTimeFr, iconButton } from "../tabs";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { dateFr } from "@/lib/format/premier-du-mois";

export const generateMetadata = platformMetadata("Administration ALTAIR · Chiffres clés");
export const dynamic = "force-dynamic";

const nf = new Intl.NumberFormat("fr-FR");
const MANQUANTE = "Donnée manquante";
const semaineFr = (d: string) =>
  dateFr({ day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

/**
 * Admin ALTAIR › Clients › Chiffres clés (lot A « rachat », v0.661) : ce qu'un acquéreur ou un investisseur demande en
 * premier (comptes, activité réelle, rétention par cohorte, usage par module), calculé à l'affichage depuis la base.
 * Super-administrateur seulement (404 sinon). Lecture seule ; export CSV inscrit au journal.
 */
export default async function PlatformDataRoomPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [d, revenue] = await Promise.all([dataRoom(s.user.id), billingRevenue(s.user.id)]);
  const maxWeek = Math.max(1, ...d.weekly.map((w) => w.orgs));
  const signups = d.funnel[0]?.n ?? 0;
  // Mois d'avant le tout premier inscrit : dix lignes de « 0 » n'apprennent rien (l'export CSV garde les 12 mois).
  const firstMonth = d.cohorts.findIndex((c) => c.size > 0);
  const cohorts = firstMonth > 0 ? d.cohorts.slice(Math.min(firstMonth, d.cohorts.length - 3)) : d.cohorts;
  const maxModule = Math.max(1, ...d.modules.map((m) => m.actions));

  const tiles: [number, string][] = [
    [d.accounts.open, "comptes restaurants"],
    [d.accounts.establishments, "établissements"],
    [d.accounts.people, "personnes rattachées"],
    [d.active.orgs7, "comptes actifs sur 7 jours"],
    [d.active.orgs30, "comptes actifs sur 30 jours"],
    [d.active.people30, "personnes actives sur 30 jours"],
  ];

  return (
    <div className="grid gap-6" data-chiffres-cles>
      <section aria-label="Comptes et activité">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">
            Comptes réels seulement (ni démonstration ni test interne). Calculé le {dateTimeFr(d.generatedAt)}.
          </p>
          <a
            href={`/plateforme/chiffres/export`}
            className={`${iconButton} print:hidden`}
            data-chiffres-export
            download
          >
            Télécharger (CSV)
          </a>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tiles.map(([v, label]) => (
            <li key={label} className="rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3">
              <span className="num block text-2xl font-semibold text-fg">{nf.format(v)}</span>
              <span className="block text-xs leading-snug text-muted">{label}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">
          Actif = au moins une action enregistrée (relevé, commande, planning…), hors inscription, connexions,
          automatismes et assistance ALTAIR. Parmi les comptes : {pluriel(nf.format(d.accounts.suspended), "suspendu")}{" "}
          et {pluriel(nf.format(d.accounts.closing), "fermeture demandée", "fermetures demandées")}. Supprimés depuis
          l&apos;ouverture : {nf.format(d.accounts.deleted)}.
        </p>
      </section>

      {offerShown() && <RevenueCard revenue={revenue} />}

      <Card>
        <CardTitle hint="Comptes ayant fait au moins une action dans la semaine (lundi à dimanche, heure de Paris).">
          Comptes actifs par semaine
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={fitTable}>
            <thead>
              <tr>
                <th scope="col" className="whitespace-normal!">
                  Semaine du
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Comptes actifs
                </th>
                <th scope="col" className="w-1/3 max-sm:hidden">
                  <span className="sr-only">Barre</span>
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Personnes actives
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {d.weekly.map((w) => (
                <tr key={w.week} data-chiffres-semaine={w.week}>
                  <td className="text-sm">
                    {semaineFr(w.week)}
                    {w === d.weekly.at(-1) && <span className="block text-xs text-muted">en cours</span>}
                  </td>
                  <td className="num text-right">{nf.format(w.orgs)}</td>
                  <td aria-hidden className="max-sm:hidden">
                    <span
                      className="block h-2 rounded-full bg-accent"
                      style={{ width: `${Math.round((w.orgs / maxWeek) * 100)}%` }}
                    />
                  </td>
                  <td className="num text-right">{nf.format(w.people)}</td>
                  <td className="num text-right">{nf.format(w.actions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardTitle hint="Comptes inscrits chaque mois (y compris ceux supprimés depuis) et part encore active 1, 3 et 6 mois plus tard. « Donnée manquante » : mois pas encore terminé ou aucun inscrit.">
          Inscriptions et rétention
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={fitTable}>
            <thead>
              <tr>
                <th scope="col" className="whitespace-normal!">
                  Mois
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Inscrits
                </th>
                {RETENTION_OFFSETS.map((k) => (
                  <th key={k} scope="col" className="whitespace-normal! text-right">
                    Actifs à {k} mois
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cohorts.map((c) => (
                <tr key={c.month} data-chiffres-cohorte={c.month}>
                  <td className="text-sm">{moisFr(c.month)}</td>
                  <td className="num text-right">{nf.format(c.size)}</td>
                  {c.retention.map((r, i) => (
                    <td
                      key={i}
                      className={r === null ? "text-right text-xs tracking-tight text-muted" : "num text-right"}
                    >
                      {r === null ? MANQUANTE : `${String(r).replace(".", ",")}\u00a0%`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card data-chiffres-parcours>
          <CardTitle hint="Restaurants inscrits en ligne ces 90 derniers jours, et jusqu'où ils sont allés.">
            Taux de conversion
          </CardTitle>
          <ul className="grid gap-3 text-sm">
            {d.funnel.map((f) => (
              <li key={f.key} data-parcours={f.key}>
                <p className="flex items-baseline justify-between gap-3">
                  <span>{f.label}</span>
                  <span className="shrink-0">
                    <span className="num font-semibold text-fg">{nf.format(f.n)}</span>
                    {signups > 0 && (
                      <span className="num ml-2 inline-block min-w-10 text-right text-xs text-muted">
                        {`${Math.round((f.n / signups) * 100)}\u00a0%`}
                      </span>
                    )}
                  </span>
                </p>
                <span className="mt-1 block h-2 rounded-full bg-surface-2" aria-hidden>
                  <span
                    className="block h-2 rounded-full bg-accent"
                    style={{ width: `${signups ? Math.round((f.n / signups) * 100) : 0}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card data-chiffres-departs>
          <CardTitle hint="Fermetures demandées ou comptes supprimés, rapportés aux comptes ouverts au 1er du mois. Un compte inscrit et parti le même mois est compté à part.">
            Résiliations
          </CardTitle>
          <div className="overflow-x-auto">
            <table className={fitTable}>
              <thead>
                <tr>
                  <th scope="col" className="whitespace-normal!">
                    Mois
                  </th>
                  <th scope="col" className="whitespace-normal! text-right">
                    Ouverts au 1er
                  </th>
                  <th scope="col" className="whitespace-normal! text-right">
                    Départs
                  </th>
                  <th scope="col" className="whitespace-normal! text-right">
                    Taux
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.churn.slice(-6).map((c) => (
                  <tr key={c.month} data-depart={c.month}>
                    <td className="text-sm">
                      {moisFr(c.month)}
                      {c === d.churn.at(-1) && <span className="block text-xs text-muted">en cours</span>}
                    </td>
                    <td className="num text-right">{nf.format(c.openAtStart)}</td>
                    <td className="num text-right">
                      {nf.format(c.left)}
                      {c.sameMonth > 0 && (
                        <span className="block text-xs text-muted">
                          + {pluriel(nf.format(c.sameMonth), "inscrit")} le même mois
                        </span>
                      )}
                    </td>
                    <td className={c.rate === null ? "text-right text-xs text-muted" : "num text-right"}>
                      {c.rate === null ? MANQUANTE : `${String(c.rate).replace(".", ",")}\u00a0%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card>
        <CardTitle hint="Actions des 30 derniers jours, rangées par module d'après leur nature.">
          Usage par module
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={fitTable}>
            <thead>
              <tr>
                <th scope="col" className="whitespace-normal!">
                  Module
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Comptes
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Actions
                </th>
                <th scope="col" className="w-1/3 max-sm:hidden">
                  <span className="sr-only">Barre</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.modules.map((m) => (
                <tr key={m.module} data-chiffres-module={m.module}>
                  <td className="text-sm">{m.module}</td>
                  <td className="num text-right">{nf.format(m.orgs)}</td>
                  <td className="num text-right">{nf.format(m.actions)}</td>
                  <td aria-hidden className="max-sm:hidden">
                    <span
                      className="block h-2 rounded-full bg-accent"
                      style={{ width: `${Math.round((m.actions / maxModule) * 100)}%` }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

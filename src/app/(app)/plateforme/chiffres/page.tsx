import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { RETENTION_OFFSETS, dataRoom } from "@/lib/services/platform/data-room";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { dateTimeFr, iconButton } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Chiffres clés");
export const dynamic = "force-dynamic";

const nf = new Intl.NumberFormat("fr-FR");
const MANQUANTE = "Donnée manquante";
const moisFr = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("fr-FR", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};
const semaineFr = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Admin ALTAIR › Clients › Chiffres clés (lot A « rachat », v0.661) : ce qu'un acquéreur ou un investisseur demande en
 * premier (comptes, activité réelle, rétention par cohorte, usage par module), calculé à l'affichage depuis la base.
 * Super-administrateur seulement (404 sinon). Lecture seule ; export CSV inscrit au journal.
 */
export default async function PlatformDataRoomPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const d = await dataRoom(s.user.id);
  const maxWeek = Math.max(1, ...d.weekly.map((w) => w.orgs));
  const maxModule = Math.max(1, ...d.modules.map((m) => m.actions));

  const tiles: [number, string][] = [
    [d.accounts.open, "comptes restaurants ouverts"],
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
          <a href={`/plateforme/chiffres/export`} className={iconButton} data-chiffres-export download>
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
          Actif = au moins une action enregistrée (relevé, commande, planning…), hors connexions, automatismes et
          assistance ALTAIR. Comptes supprimés depuis l&apos;ouverture : {nf.format(d.accounts.deleted)} · fermetures
          demandées : {nf.format(d.accounts.closing)}.
        </p>
      </section>

      <Card>
        <CardTitle hint="Comptes ayant fait au moins une action dans la semaine (lundi à dimanche, heure de Paris).">
          Comptes actifs par semaine
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th scope="col">Semaine du</th>
                <th scope="col" className="text-right">
                  Comptes actifs
                </th>
                <th scope="col" className="w-1/3">
                  <span className="sr-only">Barre</span>
                </th>
                <th scope="col" className="text-right">
                  Personnes actives
                </th>
                <th scope="col" className="text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {d.weekly.map((w) => (
                <tr key={w.week} data-chiffres-semaine={w.week}>
                  <td className="text-sm">{semaineFr(w.week)}</td>
                  <td className="num text-right">{nf.format(w.orgs)}</td>
                  <td aria-hidden>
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
        <CardTitle hint="Comptes inscrits chaque mois (y compris ceux supprimés depuis) et part encore active 1, 3 et 6 mois plus tard. « Donnée manquante » : mois pas encore atteint ou aucun inscrit.">
          Inscriptions et rétention
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th scope="col">Mois d&apos;inscription</th>
                <th scope="col" className="text-right">
                  Inscrits
                </th>
                {RETENTION_OFFSETS.map((k) => (
                  <th key={k} scope="col" className="text-right">
                    Actifs à {k} mois
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.cohorts.map((c) => (
                <tr key={c.month} data-chiffres-cohorte={c.month}>
                  <td className="text-sm">{moisFr(c.month)}</td>
                  <td className="num text-right">{nf.format(c.size)}</td>
                  {c.retention.map((r, i) => (
                    <td key={i} className={r === null ? "text-right text-xs text-muted" : "num text-right"}>
                      {r === null ? MANQUANTE : `${String(r).replace(".", ",")} %`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardTitle hint="Actions des 30 derniers jours, rangées par module d'après leur nature.">
          Usage par module
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th scope="col">Module</th>
                <th scope="col" className="text-right">
                  Comptes
                </th>
                <th scope="col" className="text-right">
                  Actions
                </th>
                <th scope="col" className="w-1/3">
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
                  <td aria-hidden>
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

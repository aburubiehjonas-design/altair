import { notFound } from "next/navigation";
import { BookOpen } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { docGroups, loadCodeMap, repoUrl, type CodeMeasures } from "@/lib/platform/code-map";
import { QUALITY_AXES, QUALITY_EVALUATIONS, QUALITY_NEXT, qualityScore } from "@/lib/platform/quality";
import { Alert, Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { dateTimeFr } from "../tabs";
import { PhoneFold } from "@/components/ui/phone-fold";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Développeurs");
export const dynamic = "force-dynamic";

const nf = new Intl.NumberFormat("fr-FR");
const dayFr = (d: string) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

/** Point d'entrée d'un développeur qui découvre le projet (dans l'ordre de lecture). */
const START: { path: string; title: string; why: string }[] = [
  { path: "README.md", title: "README", why: "Ce que fait ALTAIR, démarrer en local, commandes" },
  { path: "ARCHITECTURE.md", title: "Architecture", why: "Couches, carte des dossiers, flux d'une requête" },
  { path: "CONTRIBUTING.md", title: "Contribuer", why: "Branches, versions, vérifications, mise en ligne" },
  { path: "CLAUDE.md", title: "Règles non négociables", why: "Argent, multi-organisation, journal, secrets" },
];

/** Mesures en direct : [clé, libellé, sens (« moins » = plus bas est mieux)]. */
const MEASURES: [keyof CodeMeasures, string, ("moins" | null)?][] = [
  ["sourceFiles", "Fichiers TypeScript"],
  ["sourceLines", "Lignes de code"],
  ["pages", "Pages"],
  ["services", "Services métier"],
  ["testFiles", "Fichiers de test"],
  ["testCases", "Cas de test"],
  ["migrations", "Migrations SQL"],
  ["rootDocs", "Documents à la racine", "moins"],
  ["any", "Types « any »", "moins"],
  ["tsIgnore", "@ts-ignore", "moins"],
  ["eslintDisableWithoutReason", "Exceptions de lint sans raison", "moins"],
  ["todo", "TODO / FIXME", "moins"],
  ["bigFiles", "Fichiers de plus de 800 lignes", "moins"],
  ["longLines", "Lignes de plus de 200 caractères", "moins"],
];

/**
 * Admin ALTAIR › Développeurs (lot 5 de l'audit du code, v0.485) : accueil d'un développeur extérieur. Carte du code
 * mesurée au build de l'image, documentation, note de qualité datée. Super-administrateur seulement (404 sinon).
 */
export default async function PlatformDevelopersPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const map = await loadCodeMap();
  const evaluations = QUALITY_EVALUATIONS.map((e) => ({ ...e, total: qualityScore(e.scores) }));
  const first = evaluations[0]!;
  const last = evaluations[evaluations.length - 1]!;
  const maxArea = map ? Math.max(1, ...map.areas.map((a) => a.lines)) : 1;

  return (
    <>
      <div className="grid gap-6" data-developers>
        <Card>
          <CardTitle hint="Les documents à lire, dans l'ordre, avant de toucher au code.">Par où commencer</CardTitle>
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {START.map((d, i) => (
              <li key={d.path}>
                <a
                  href={repoUrl(d.path)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-full flex-col gap-1 rounded-xl border border-border bg-surface p-4 hover:border-accent"
                >
                  <span className="text-meta font-semibold text-muted">
                    {i + 1}. {d.path}
                  </span>
                  <span className="flex items-center gap-1.5 font-semibold text-fg">
                    <BookOpen className="size-4 text-accent" aria-hidden />
                    {d.title}
                  </span>
                  <span className="text-sm text-muted">{d.why}</span>
                </a>
              </li>
            ))}
          </ol>
        </Card>

        <Card data-quality>
          <CardTitle
            hint={`Évaluation du ${dayFr(last.date)} (v${last.version}), pas refaite depuis. Mêmes dix axes que l'audit.`}
            action={
              <Badge tone={last.total >= 85 ? "success" : last.total >= 70 ? "warning" : "danger"}>
                {last.total}/100
              </Badge>
            }
          >
            Note de qualité du code
          </CardTitle>
          <p className="mb-4 text-sm text-muted">
            {first.label} (v{first.version}) : <strong className="text-fg">{first.total}/100</strong> · {last.label} (v
            {last.version}) : <strong className="text-fg">{last.total}/100</strong>. La note est la moyenne des axes ×
            10.{" "}
            {QUALITY_NEXT.length
              ? `Prochaines étapes : ${QUALITY_NEXT.map((n) => `${n.lot} (visé ${n.target})`).join(", ")}.`
              : "Les 6 lots de l'audit sont faits."}
          </p>
          {/* Au téléphone, le tableau cachait les notes à droite : une ligne par axe, sa note au bout. */}
          <ul className="divide-y divide-border sm:hidden" data-quality-phone>
            {QUALITY_AXES.map((a) => (
              <li key={a.key} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0 text-sm font-medium">
                  {a.label}
                  <span className="block text-xs font-normal text-muted">{a.measure}</span>
                </span>
                <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
                  {nf.format(last.scores[a.key])}/10
                  <span className="block text-xs font-normal text-muted">audit {nf.format(first.scores[a.key])}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto max-sm:hidden">
            <table className={tableClass}>
              <caption className="sr-only">Note par axe, avant et après les corrections</caption>
              <thead>
                <tr>
                  <th scope="col">Axe</th>
                  <th scope="col">Ce qui est regardé</th>
                  <th scope="col" className="text-right">
                    Audit
                  </th>
                  <th scope="col">Le {dayFr(last.date)}</th>
                </tr>
              </thead>
              <tbody>
                {QUALITY_AXES.map((a) => {
                  const now = last.scores[a.key];
                  return (
                    <tr key={a.key}>
                      <td className="font-medium">{a.label}</td>
                      <td className="text-xs text-muted">{a.measure}</td>
                      <td className="text-right tabular-nums">{nf.format(first.scores[a.key])}</td>
                      <td>
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-24 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                            <div className="h-full rounded-full bg-accent" style={{ width: `${now * 10}%` }} />
                          </div>
                          <span className="tabular-nums">{nf.format(now)}/10</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {!map && (
          <Alert tone="warning" title="Mesures et carte du code : donnée manquante">
            Elles sont produites au build de l&apos;image de production. En local : <code>pnpm code:map</code> à la
            racine du projet.
          </Alert>
        )}

        {map && (
          <>
            <Card data-measures>
              <CardTitle
                hint={`Mesuré sur la version en ligne v${map.version}, le ${dateTimeFr(new Date(map.generatedAt))}.`}
              >
                Mesures du code
              </CardTitle>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {MEASURES.map(([k, label, better]) => (
                  <div key={k} className="rounded-xl border border-border bg-surface p-3">
                    <dt className="text-meta text-muted">{label}</dt>
                    <dd className="mt-1 text-lg font-semibold tabular-nums">{nf.format(map.measures[k])}</dd>
                    {better && <dd className="text-xs text-muted">plus bas = mieux</dd>}
                  </div>
                ))}
              </dl>
            </Card>

            <Card data-code-map>
              <CardTitle hint="Chaque bloc du dépôt, son rôle et sa taille (lignes).">Carte du code</CardTitle>
              <ul className="grid gap-3">
                {map.areas.map((a) => (
                  <li key={a.key} className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:items-center sm:gap-4">
                    <div>
                      <p className="font-semibold">{a.label}</p>
                      <p className="text-meta text-muted">{a.paths.join(" · ")}</p>
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                        <div
                          className="h-3 flex-1 basis-full sm:basis-auto overflow-hidden rounded-full bg-surface-2"
                          aria-hidden
                        >
                          <div
                            className="h-full rounded-full bg-accent/80"
                            style={{ width: `${Math.max(1, (a.lines / maxArea) * 100)}%` }}
                          />
                        </div>
                        <span className="whitespace-nowrap sm:w-48 sm:text-right text-meta tabular-nums text-muted">
                          {nf.format(a.files)} fichiers · {nf.format(a.lines)} l.
                        </span>
                      </div>
                      <p className="text-xs text-muted">{a.role}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardTitle hint="Dossiers de src/app/(app), du plus gros au plus petit.">Modules (écrans)</CardTitle>
                <PhoneFold label={`Voir les ${map.modules.length} modules`}>
                  <div className="max-h-112 overflow-auto">
                    <table className={tableClass}>
                      <caption className="sr-only">Taille de chaque module</caption>
                      <thead>
                        <tr>
                          <th scope="col">URL</th>
                          <th scope="col" className="text-right">
                            Pages
                          </th>
                          <th scope="col" className="text-right">
                            Fichiers
                          </th>
                          <th scope="col" className="text-right">
                            Lignes
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {map.modules.map((m) => (
                          <tr key={m.path}>
                            <td>
                              <code>{m.path}</code>
                            </td>
                            <td className="text-right tabular-nums">{m.pages}</td>
                            <td className="text-right tabular-nums">{m.files}</td>
                            <td className="text-right tabular-nums">{nf.format(m.lines)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </PhoneFold>
              </Card>
              <Card>
                <CardTitle hint="Les plus gros fichiers de src/lib/services, les premiers à découper.">
                  Plus gros services
                </CardTitle>
                <table className={tableClass}>
                  <caption className="sr-only">Services les plus longs</caption>
                  <thead>
                    <tr>
                      <th scope="col">Fichier</th>
                      <th scope="col" className="text-right">
                        Lignes
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {map.largestServices.map((f) => (
                      <tr key={f.path}>
                        <td>
                          <a
                            className="text-accent hover:underline"
                            href={repoUrl(f.path)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <code>{f.path.replace("src/lib/services/", "")}</code>
                          </a>
                        </td>
                        <td className="text-right tabular-nums">{nf.format(f.lines)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>

            <Card data-docs>
              <CardTitle hint="Racine : documents de travail quotidiens. docs/ : produit, règles, exploitation, suivi.">
                Documentation ({map.docs.length})
              </CardTitle>
              <PhoneFold label={`Voir les ${map.docs.length} documents`}>
                <div className="grid gap-6">
                  {docGroups(map.docs).map(([folder, docs]) => (
                    <section key={folder}>
                      <h3 className="text-sm font-semibold">
                        {folder} <span className="font-normal text-muted">({docs.length})</span>
                      </h3>
                      <ul className="mt-1 grid gap-x-8 text-sm sm:grid-cols-2 lg:grid-cols-3">
                        {docs.map((d) => (
                          <li
                            key={d.path}
                            className="flex items-baseline justify-between gap-3 border-t border-border py-1.5"
                          >
                            <a
                              className="inline-block min-w-0 break-words text-accent hover:underline pointer-coarse:py-2"
                              href={repoUrl(d.path)}
                              target="_blank"
                              rel="noreferrer"
                              title={d.path}
                            >
                              {d.title}
                              <span className="block font-mono text-xs text-muted">{d.path.split("/").at(-1)}</span>
                            </a>
                            <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">
                              {nf.format(d.lines)} l.
                            </span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </PhoneFold>
            </Card>
          </>
        )}
      </div>
    </>
  );
}

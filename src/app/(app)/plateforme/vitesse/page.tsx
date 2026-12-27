import Link from "next/link";
import { notFound } from "next/navigation";
import { Pager } from "@/components/ui/pager";
import { pluriel } from "@/lib/format/pluriel";
import { pageParam, param } from "@/lib/web/params";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import {
  GOOD_P75,
  PEU_DE_MESURES,
  slowness,
  verdict,
  clientMeasuresReport,
  type ClientMeasureRow,
} from "@/lib/services/platform/client-measures";
import { Badge, Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { screenName } from "@/lib/platform/screen-names";
import { dateTimeFr } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Vitesse réelle");
export const dynamic = "force-dynamic";

const nf = new Intl.NumberFormat("fr-FR");
const PER_PAGE = 25;
const METRICS = ["LCP", "INP", "CLS"] as const;
const METRIC_LABEL = { LCP: "Affichage", INP: "Réaction au toucher", CLS: "Stabilité" } as const;
const PLATFORM: Record<string, string> = { web: "Navigateur", ios: "Appli iPhone", android: "Appli Android" };
const affichages = (m: Partial<Record<string, ClientMeasureRow>>) => m.LCP?.n ?? m.INP?.n ?? m.CLS?.n ?? 0;
const fmt = (m: ClientMeasureRow["metric"], v: number) =>
  m === "CLS"
    ? v.toFixed(2).replace(".", ",")
    : v >= 1000
      ? `${(v / 1000).toFixed(1).replace(".", ",")} s`
      : `${Math.round(v)} ms`;

/**
 * Admin ALTAIR › Technique › Vitesse réelle (audit performance PERF-15, v0.643) : 75e centile mesuré chez les vrais
 * utilisateurs, par écran et plateforme, sur 7 jours, et erreurs relevées par les écrans. Super-administrateur seulement.
 */
export default async function PlatformSpeedPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[]; tri?: string | string[] }>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const r = await clientMeasuresReport(7);
  const byScreen = new Map<string, { route: string; platform: string; m: Partial<Record<string, ClientMeasureRow>> }>();
  for (const v of r.vitals) {
    const k = `${v.platform}|${v.route}`;
    const cur = byScreen.get(k) ?? { route: v.route, platform: v.platform, m: {} };
    cur.m[v.metric] = v;
    byScreen.set(k, cur);
  }
  const sp = await searchParams;
  const slowFirst = param(sp.tri) === "lents";
  const seen = (x: { m: Partial<Record<string, ClientMeasureRow>> }) => x.m.LCP?.n ?? x.m.INP?.n ?? 0;
  const screens = [...byScreen.values()].sort(
    (a, b) => (slowFirst ? slowness(b.m) - slowness(a.m) : 0) || seen(b) - seen(a),
  );
  const slow = screens.filter((x) => slowness(x.m) > 1).length;
  const pages = Math.max(1, Math.ceil(screens.length / PER_PAGE));
  const page = Math.min(pages, pageParam(sp.page));
  const shown = screens.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  /** Une seule plateforme : la ligne du dessus la nomme déjà, la répéter à chaque écran n'apprend rien. */
  const several = r.totals.length > 1;
  const total = r.totals.reduce((n, t) => n + t.n, 0);
  return (
    <>
      <div className="grid gap-6" data-vitesse>
        <Card>
          <CardTitle
            hint={`Mesuré chez les vrais utilisateurs depuis le ${dateTimeFr(r.since)} : 75 % des affichages font mieux que la valeur montrée. Vert : seuil « bon » de Google (affichage ${String(GOOD_P75.LCP / 1000).replace(".", ",")} s, réaction ${GOOD_P75.INP} ms, stabilité ${String(GOOD_P75.CLS).replace(".", ",")}). Gris : moins de ${PEU_DE_MESURES} mesures, trop peu pour conclure.`}
          >
            Vitesse par écran (7 jours)
          </CardTitle>
          <p className="mb-3 text-sm text-muted">
            {pluriel(nf.format(total), "mesure")} ·{" "}
            {r.totals.map((t) => `${PLATFORM[t.platform] ?? t.platform} ${nf.format(t.n)}`).join(" · ") || "aucune"}
          </p>
          {screens.length > 1 ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
              <p data-vitesse-lents={slow}>
                {slow
                  ? `${pluriel(slow, "écran dépasse", "écrans dépassent")} le seuil`
                  : "Aucun écran assez mesuré ne dépasse le seuil"}
              </p>
              <Link
                href={slowFirst ? "/plateforme/vitesse" : "/plateforme/vitesse?tri=lents"}
                className="inline-flex min-h-8 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
              >
                {slowFirst ? "Trier par nombre d'affichages" : "Voir les plus lents d'abord"}
              </Link>
            </div>
          ) : null}
          {screens.length === 0 ? (
            <EmptyState title="Aucune mesure pour l'instant : elles arrivent au fil des visites." />
          ) : (
            <>
              {/* Téléphone : les trois mesures sous le nom de l'écran, sans glisser de côté. */}
              <ul className="divide-y divide-border sm:hidden" data-vitesse-telephone>
                {shown.map((x) => (
                  <li key={`${x.platform}|${x.route}`} className="py-2.5 first:pt-0">
                    <p className="flex items-baseline justify-between gap-3 text-sm">
                      <ScreenLabel route={x.route} />
                      <span className="shrink-0 text-right text-xs text-muted">
                        {several && (PLATFORM[x.platform] ?? x.platform)}
                        <span className="block">{pluriel(affichages(x.m), "affichage")}</span>
                      </span>
                    </p>
                    <dl className="mt-1 grid grid-cols-[1fr_auto_auto] gap-x-4 text-xs text-muted">
                      {METRICS.map((m) => {
                        const v = x.m[m];
                        return (
                          <div key={m}>
                            <dt>{METRIC_LABEL[m]}</dt>
                            <dd>{v ? <Badge tone={verdict(v)}>{fmt(m, v.p75)}</Badge> : "Non mesuré"}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Écran</th>
                      {several && <th scope="col">Plateforme</th>}
                      {METRICS.map((m) => (
                        <th key={m} scope="col" className="text-right">
                          {METRIC_LABEL[m]}
                          <span className="block text-meta font-normal text-muted">{m}</span>
                        </th>
                      ))}
                      <th scope="col" className="text-right">
                        Affichages
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((x) => (
                      <tr key={`${x.platform}|${x.route}`} data-vitesse-ecran={x.route}>
                        <td className="text-sm">
                          <ScreenLabel route={x.route} />
                        </td>
                        {several && <td className="text-xs">{PLATFORM[x.platform] ?? x.platform}</td>}
                        {METRICS.map((m) => {
                          const v = x.m[m];
                          return (
                            <td key={m} className="num text-right text-sm">
                              {v ? (
                                <Badge tone={verdict(v)}>{fmt(m, v.p75)}</Badge>
                              ) : (
                                <span className="text-xs text-muted">Non mesuré</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="num text-right text-xs">{nf.format(affichages(x.m))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager
                page={page}
                pages={pages}
                href={(n) => {
                  const q = [slowFirst ? "tri=lents" : "", n > 1 ? `page=${n}` : ""].filter(Boolean).join("&");
                  return `/plateforme/vitesse${q ? `?${q}` : ""}`;
                }}
                label="Pages des écrans"
                className="mt-4"
              />
            </>
          )}
        </Card>
        <Card>
          <CardTitle hint="Erreurs du navigateur ou des applis, sans donnée personnelle (e-mails, numéros et identifiants masqués).">
            Erreurs relevées (7 jours)
          </CardTitle>
          {r.errors.length === 0 ? (
            <EmptyState title="Aucune erreur relevée." />
          ) : (
            <ul className="divide-y divide-border text-sm" data-vitesse-erreurs>
              {r.errors.map((e, i) => (
                <li key={i} className="py-2">
                  <p className="break-all font-medium">{e.message}</p>
                  <p className="text-meta text-muted">
                    {nf.format(e.n)} fois · <code>{e.route}</code> · {PLATFORM[e.platform] ?? e.platform}
                    {e.appVersion ? ` ${e.appVersion}` : ""} · dernière le {dateTimeFr(new Date(e.last))}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

/** Nom de l'écran en clair, son adresse dessous. */
function ScreenLabel({ route }: { route: string }) {
  const name = screenName(route);
  return (
    <span className="min-w-0">
      {name ? <span className="block font-medium text-fg">{name}</span> : null}
      <code className={name ? "break-words text-xs text-muted" : "break-words"}>{route}</code>
    </span>
  );
}

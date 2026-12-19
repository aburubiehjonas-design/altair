import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { GOOD_P75, clientMeasuresReport, type ClientMeasureRow } from "@/lib/services/platform/client-measures";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Vitesse réelle");
export const dynamic = "force-dynamic";

const nf = new Intl.NumberFormat("fr-FR");
const METRICS = ["LCP", "INP", "CLS"] as const;
const PLATFORM: Record<string, string> = { web: "Navigateur", ios: "Appli iPhone", android: "Appli Android" };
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
export default async function PlatformSpeedPage() {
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
  const screens = [...byScreen.values()].sort(
    (a, b) => (b.m.LCP?.n ?? b.m.INP?.n ?? 0) - (a.m.LCP?.n ?? a.m.INP?.n ?? 0),
  );
  const total = r.totals.reduce((n, t) => n + t.n, 0);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="vitesse" />
      <div className="grid gap-6" data-vitesse>
        <Card>
          <CardTitle
            hint={`Mesuré chez les vrais utilisateurs depuis le ${dateTimeFr(r.since)} : 75 % des affichages font mieux que la valeur montrée. Vert : seuil « bon » de Google (LCP ${GOOD_P75.LCP / 1000} s, INP ${GOOD_P75.INP} ms, CLS ${String(GOOD_P75.CLS).replace(".", ",")}).`}
          >
            Vitesse par écran (7 jours)
          </CardTitle>
          <p className="mb-3 text-sm text-muted">
            {nf.format(total)} mesures ·{" "}
            {r.totals.map((t) => `${PLATFORM[t.platform] ?? t.platform} ${nf.format(t.n)}`).join(" · ") || "aucune"}
          </p>
          {screens.length === 0 ? (
            <EmptyState title="Aucune mesure pour l'instant : elles arrivent au fil des visites." />
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Écran</th>
                    <th scope="col">Plateforme</th>
                    {METRICS.map((m) => (
                      <th key={m} scope="col" className="text-right">
                        {m} (P75)
                      </th>
                    ))}
                    <th scope="col" className="text-right">
                      Affichages
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {screens.slice(0, 200).map((x) => (
                    <tr key={`${x.platform}|${x.route}`} data-vitesse-ecran={x.route}>
                      <td className="text-sm">
                        <code>{x.route}</code>
                      </td>
                      <td className="text-xs">{PLATFORM[x.platform] ?? x.platform}</td>
                      {METRICS.map((m) => {
                        const v = x.m[m];
                        return (
                          <td key={m} className="num text-right text-sm">
                            {v ? (
                              <Badge tone={v.p75 <= GOOD_P75[m] ? "success" : "warning"}>{fmt(m, v.p75)}</Badge>
                            ) : (
                              "—"
                            )}
                          </td>
                        );
                      })}
                      <td className="num text-right text-xs">
                        {nf.format(x.m.LCP?.n ?? x.m.INP?.n ?? x.m.CLS?.n ?? 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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

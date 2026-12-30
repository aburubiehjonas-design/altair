import Link from "next/link";
import { apercu } from "@/lib/format/apercu";
import { nombre } from "@/lib/format/nombre";
import { STAT_METRICS, frLongDay, kindLabel, networkMetrics, type SocialNetwork } from "@/lib/social/rules";
import type { listPosts } from "@/lib/services/marketing/social";
import { todayParis } from "@/lib/web/scope";
import { LABEL, texteSur } from "./network-commun";

type Ligne = { p: Awaited<ReturnType<typeof listPosts>>[number]; n: SocialNetwork };

function Valeur({ p, n, code }: Ligne & { code: string }) {
  const v = p.stats[n]?.[code];
  if (v) return <>{nombre(Number(v))}</>;
  return (
    <span data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR." className="text-xs font-normal text-muted">
      Donnée manquante
    </span>
  );
}

/**
 * Au téléphone, une carte par publication (C04-027). Parue sur les deux réseaux, elle prenait deux cartes au même titre : une
 * seule maintenant, un réseau par colonne (C04-453).
 */
export function StatsCartes({ lignes }: { lignes: Ligne[] }) {
  const cartes: { p: Ligne["p"]; reseaux: SocialNetwork[] }[] = [];
  for (const { p, n } of lignes) {
    const avant = cartes.at(-1);
    if (avant?.p.id === p.id) avant.reseaux.push(n);
    else cartes.push({ p, reseaux: [n] });
  }
  return (
    <ul className="space-y-2 md:hidden" data-stats-cards>
      {cartes.map(({ p, reseaux }) => {
        const donne = (n: SocialNetwork, code: string) => networkMetrics(n, p.kind).some((m) => m.code === code);
        const mesures = STAT_METRICS.filter((m) => reseaux.some((n) => donne(n, m.code)));
        const vide = reseaux.every((n) => networkMetrics(n, p.kind).every((m) => !p.stats[n]?.[m.code]));
        return (
          <li key={p.id} className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
            <Link href={`/reseaux-sociaux/${p.id}`} className="block text-sm font-semibold hover:text-accent">
              {p.visualTitle ?? (apercu(texteSur(p, reseaux[0]!), 40) || kindLabel(p.kind))}
            </Link>
            <p className="text-xs text-muted">
              {reseaux.length === 1 && `${LABEL[reseaux[0]!]} · `}
              {frLongDay(p.day, todayParis())} à {p.time} · {kindLabel(p.kind)}
            </p>
            {vide ? (
              <p className="mt-2 text-xs text-muted">Chiffres : Donnée manquante</p>
            ) : reseaux.length === 1 ? (
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 min-[360px]:grid-cols-3">
                {mesures.map((m) => (
                  <div key={m.code} className="min-w-0">
                    <dt className="text-xs text-muted">{m.label}</dt>
                    <dd className="num text-sm font-semibold">
                      <Valeur p={p} n={reseaux[0]!} code={m.code} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted">
                    <th className="py-1 text-left font-normal">
                      <span className="sr-only">Chiffre</span>
                    </th>
                    {reseaux.map((n) => (
                      <th key={n} className="py-1 pl-3 text-right font-semibold">
                        {LABEL[n]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {mesures.map((m) => (
                    <tr key={m.code} className="border-t border-border/70">
                      <th scope="row" className="py-1 text-left text-xs font-normal text-muted">
                        {m.label}
                      </th>
                      {reseaux.map((n) => (
                        <td key={n} className="num py-1 pl-3 text-right font-semibold">
                          {donne(n, m.code) ? (
                            <Valeur p={p} n={n} code={m.code} />
                          ) : (
                            <span className="font-normal text-muted">—</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </li>
        );
      })}
    </ul>
  );
}

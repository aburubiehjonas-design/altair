import Link from "next/link";
import { ArrowUpRight, CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { FigureCard } from "@/components/finance/figure";
import { CopyButton } from "@/components/ui/copy-button";
import { PrintButton } from "@/components/ui/print-button";
import { Badge, buttonClass, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { inPhoneBrowser } from "@/lib/pwa/app-files";
import { storeAppElsewhere, type StoreAppDef } from "@/lib/pwa/store-apps";
import { siteUrl } from "@/lib/site/url";
import {
  enTexte,
  valeur,
  type Bloc,
  type Constat,
  type Lien,
  type Reponse,
  type Tableau,
  type Ton,
} from "@/lib/ialtair/reponse";

const TON: Record<Ton, { icone: typeof Info; couleur: string; mot: string }> = {
  alerte: { icone: CircleAlert, couleur: "text-danger", mot: "Important" },
  attention: { icone: TriangleAlert, couleur: "text-warning", mot: "À surveiller" },
  bon: { icone: CircleCheck, couleur: "text-success", mot: "Bonne nouvelle" },
  info: { icone: Info, couleur: "text-info", mot: "Information" },
};
const lien = "font-medium text-accent underline-offset-2 hover:underline";

type Appli = StoreAppDef | null;

/** Dans une application des stores, la page d'un autre module s'ouvre dans le navigateur du téléphone, jamais dans l'appli. */
function LienPage({ href, label, className, appli }: Lien & { className: string; appli: Appli }) {
  const icone = <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden />;
  if (storeAppElsewhere(appli, href))
    return (
      <a href={inPhoneBrowser(`${siteUrl().replace(/\/+$/, "")}${href}`)} className={className} data-ouvrir-site>
        {label} {icone}
        <span className="sr-only">(dans le navigateur)</span>
      </a>
    );
  return href.startsWith("/") ? (
    <Link href={href} className={className}>
      {label} {icone}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {label} {icone}
      <span className="sr-only">(nouvel onglet)</span>
    </a>
  );
}

function Constats({ constats, appli }: { constats: Constat[]; appli: Appli }) {
  return (
    <ul className="mt-4 divide-y divide-border rounded-tile border border-border">
      {constats.map((c, i) => {
        const t = TON[c.ton];
        return (
          <li key={i} className="flex gap-3 px-3 py-3 sm:px-4">
            <t.icone className={cn("mt-0.5 h-4 w-4 shrink-0", t.couleur)} aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-fg">
                <span className="sr-only">{t.mot} : </span>
                {c.titre}
              </p>
              <p className="mt-0.5 leading-relaxed text-muted">{c.texte}</p>
              {(c.impact || c.lien) && (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {c.impact && c.impact.value !== null && (
                    <span className="num font-semibold text-fg" title={c.impact.formula}>
                      {c.impact.label} : {valeur(c.impact)}
                    </span>
                  )}
                  {c.lien && (
                    <LienPage
                      {...c.lien}
                      appli={appli}
                      className={cn(lien, "inline-flex min-h-6 items-center gap-1 py-1")}
                    />
                  )}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function TableauReponse({ t, de }: { t: Tableau; de: string }) {
  const droite = (i: number) => (t.nombres?.includes(i) ? "num text-right" : undefined);
  return (
    <div className="mt-4">
      {t.titre && <h3 className="mb-2 text-sm font-semibold text-fg">{t.titre}</h3>}
      {/* Un groupe, et non une région : une conversation répète des tableaux du même nom (C06-252). */}
      <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t.titre ?? `Détail : ${de}`}>
        <table className={cn(tableClass, "max-sm:table max-sm:[&_td]:min-w-0")}>
          <thead>
            <tr>
              {t.colonnes.map((c, i) => (
                <th key={i} scope="col" className={droite(i)}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.lignes.map((l, i) => (
              <tr key={i}>
                {l.map((c, j) => (
                  <td key={j} className={cn(droite(j), j === 0 && "font-medium text-fg")}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.reste && <p className="mt-2 text-xs text-muted">{t.reste}</p>}
    </div>
  );
}

/** « 1. Touchez… » : les étapes d'un guide portent déjà leur numéro, sans puce devant. */
const ETAPE = /^\d+\. /;
function Points({ points }: { points: readonly string[] }) {
  const etapes = points.every((p) => ETAPE.test(p));
  const Liste = etapes ? "ol" : "ul";
  return (
    <Liste className={cn("mt-2 space-y-1 pl-5 text-sm leading-relaxed text-fg", etapes ? "list-decimal" : "list-disc")}>
      {points.map((p, i) => (
        <li key={i}>{etapes ? p.replace(ETAPE, "") : p}</li>
      ))}
    </Liste>
  );
}

function BlocReponse({ b, appli }: { b: Bloc; appli: Appli }) {
  const chiffree = !!b.chiffres?.length || !!b.sources?.length;
  return (
    <section
      className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs sm:p-5"
      data-bloc={b.sujet}
      data-certitude={b.certitude}
    >
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-lead font-semibold leading-snug text-fg">{b.titre}</h2>
          {b.portee && <p className="mt-0.5 text-xs text-muted">{b.portee}</p>}
        </div>
        {chiffree && b.certitude === "sure" && <Badge tone="success">Données complètes</Badge>}
        {chiffree && b.certitude === "partielle" && <Badge tone="warning">Données partielles</Badge>}
        {chiffree && b.certitude === "absente" && <Badge>Donnée manquante</Badge>}
      </header>
      <p className="mt-2.5 text-body font-medium leading-relaxed text-fg">{b.texte}</p>
      {!!b.points?.length && <Points points={b.points} />}
      {!!b.chiffres?.length && (
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3 max-xl:[&>:last-child:nth-child(odd)]:col-span-2">
          {b.chiffres.map((c) => (
            <FigureCard
              key={c.figure.key}
              figure={c.figure}
              compact
              {...(c.avant ? { previous: c.avant, previousLabel: c.avantDit ?? "Avant" } : {})}
              {...(c.an ? { previous2: c.an, previous2Label: c.anDit ?? "Un an avant" } : {})}
              {...(c.baisseBonne ? { lowerIsBetter: true } : {})}
            />
          ))}
        </div>
      )}
      {!!b.constats?.length && <Constats constats={b.constats} appli={appli} />}
      {b.tableau && b.tableau.lignes.length > 0 && <TableauReponse t={b.tableau} de={b.titre} />}
      {!!b.aSavoir?.length && (
        <div className="mt-4 rounded-tile bg-surface-2 px-3.5 py-3 text-sm leading-relaxed text-muted">
          <p className="font-semibold text-fg">À savoir</p>
          {b.aSavoir.map((x, i) => (
            <p key={i} className="mt-1">
              {x}
            </p>
          ))}
        </div>
      )}
      {!!b.sources?.length && (
        <p className="mt-3 text-xs leading-relaxed text-muted" data-sources>
          <span className="font-semibold">Sources dans ALTAIR :</span> {b.sources.join(" ; ")}
        </p>
      )}
      {!!b.liens?.length && (
        <div className="mt-4 flex flex-wrap gap-2 print:hidden">
          {b.liens.map((l) => (
            <LienPage key={l.href + l.label} {...l} appli={appli} className={buttonClass("secondary", "sm")} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Une réponse d'IA.LTAIR : ses blocs, puis copier et imprimer. */
export function ReponseVue({ r, pdf, appli = null }: { r: Reponse; pdf: string; appli?: Appli }) {
  const utile = r.blocs.some(
    (b) => b.certitude !== "absente" && !!(b.chiffres?.length || b.tableau || b.constats?.length),
  );
  const ailleurs = r.blocs
    .flatMap((b) => [...(b.liens ?? []), ...(b.constats ?? []).flatMap((c) => c.lien ?? [])])
    .some((l) => storeAppElsewhere(appli, l.href));
  return (
    <div className="space-y-3">
      {r.blocs.map((b, i) => (
        <BlocReponse key={i} b={b} appli={appli} />
      ))}
      {ailleurs && (
        <p className="text-xs text-muted">
          Une page d&apos;un autre module s&apos;ouvre dans le navigateur : votre mot de passe peut y être redemandé.
        </p>
      )}
      {utile && (
        <div className="flex flex-wrap gap-2 print:hidden">
          <CopyButton text={enTexte(r)} label="Copier la réponse" />
          {(appli || r.blocs.length > 2) && <PrintButton pdf={pdf} />}
        </div>
      )}
    </div>
  );
}

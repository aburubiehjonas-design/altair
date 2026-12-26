/** Page Avis : ce dont parlent les clients. */
import Link from "next/link";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { nombre } from "@/lib/format/nombre";
import { type Lecture, type Lien, type Theme } from "./avis-commun";

export function ThemesAvis({
  themes,
  themeTrend,
  theme,
  link,
}: Pick<Lecture, "themes" | "themeTrend"> & { theme: Theme | undefined; link: Lien }) {
  return (
    <div className="min-w-0 space-y-6">
      <Card data-themes>
        <CardTitle hint="Repérés par mots-clés dans le texte des avis des 12 derniers mois : indicatif, à vérifier en lisant les avis.">
          Ce dont parlent vos clients
        </CardTitle>
        {themes.themes.length === 0 ? (
          <p className="text-sm text-muted">
            {themes.analysed
              ? "Aucun thème reconnu dans le texte des avis."
              : "Donnée manquante : aucun avis avec texte sur 12 mois."}
          </p>
        ) : (
          <ul className="space-y-2">
            {themes.themes.map((t) => (
              <LigneTheme key={t.code} t={t} tr={themeTrend.find((x) => x.code === t.code)} theme={theme} link={link} />
            ))}
          </ul>
        )}
        {themes.analysed > 0 && (
          <p className="mt-2 text-xs text-muted">
            {nombre(themes.analysed)} avis avec texte analysés. Les thèmes les plus critiqués sont en haut ; une flèche
            signale un thème plus ou moins critiqué sur les 90 derniers jours que sur les 90 d&apos;avant.
          </p>
        )}
      </Card>
    </div>
  );
}

function LigneTheme({
  t,
  tr,
  theme,
  link,
}: {
  t: Lecture["themes"]["themes"][number];
  tr: Lecture["themeTrend"][number] | undefined;
  theme: Theme | undefined;
  link: Lien;
}) {
  return (
    <li>
      <Link
        href={`${link("tous", t.code)}#theme-choisi`}
        className="-mx-2 flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5 lg:min-h-0 text-sm hover:bg-surface-2"
        data-theme={t.code}
        aria-current={theme === t.code ? "page" : undefined}
      >
        <span className="min-w-0 flex-1">
          {t.label}
          <TendanceTheme tr={tr} />
        </span>
        <span className="num text-xs text-muted">{nombre(t.count)} avis</span>
        {/* Positif au-dessus du négatif, alignés (demande du porteur, 18/12/2026). */}
        <span className="flex w-24 shrink-0 flex-col items-end gap-1" data-theme-split>
          {t.positive > 0 && (
            <Badge tone="success">
              {nombre(t.positive)} positif{t.positive > 1 ? "s" : ""}
            </Badge>
          )}
          {t.negative > 0 && (
            <Badge tone="danger">
              {nombre(t.negative)} négatif{t.negative > 1 ? "s" : ""}
            </Badge>
          )}
        </span>
      </Link>
    </li>
  );
}

/** Plus ou moins de critiques qu'il y a trois mois ; rien si c'est stable. */
function TendanceTheme({ tr }: { tr: Lecture["themeTrend"][number] | undefined }) {
  if (!tr || tr.trend === "stable") return null;
  return (
    <span
      className={`block text-xs ${tr.trend === "hausse" ? "text-danger" : "text-success"}`}
      data-theme-trend={tr.trend}
    >
      {tr.trend === "hausse" ? "↗ Plus de critiques" : "↘ Moins de critiques"} : {nombre(tr.negative)} sur 90 jours,{" "}
      {nombre(tr.negativeBefore)} avant
    </span>
  );
}

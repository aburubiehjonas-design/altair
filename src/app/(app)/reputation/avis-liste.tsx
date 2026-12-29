/** Page Avis : les avis, et le nombre affiché par page. */
import Link from "next/link";
import { sentimentOf, sourceLabel, themeLabel } from "@/lib/reputation/rules";
import { assigneesGone } from "@/lib/services/marketing/reputation-attribution";
import { publicationsFor } from "@/lib/services/marketing/avis-auto-actions";
import { Badge, Card } from "@/components/ui/primitives";
import { REVIEW_GONE, splitTranslation } from "@/lib/google/moderation";
import { GoogleReplyBadge, frDay } from "./ui";
import { Stars } from "@/components/ui/stars";
import { nombre } from "@/lib/format/nombre";
import { PER_PAGE_CHOICES, type Filtre, type Lecture, type Lien, type Theme } from "./avis-commun";

type Avis = {
  r: Lecture["rows"][number];
  gone: Awaited<ReturnType<typeof assigneesGone>>;
  pubs: Awaited<ReturnType<typeof publicationsFor>>;
  tous: boolean;
};

export function ListeAvis({ rows, ...x }: { rows: Lecture["rows"] } & Omit<Avis, "r">) {
  return (
    <Card className="p-0! sm:p-0!">
      <ul id="avis" className="scroll-mt-20 divide-y divide-border">
        {rows.map((r) => (
          <LigneAvis key={r.id} r={r} {...x} />
        ))}
      </ul>
    </Card>
  );
}

function LigneAvis({ r, gone, pubs, tous }: Avis) {
  return (
    <li id={`avis-${r.id}`} className="scroll-mt-20">
      <Link href={`/reputation/${r.id}`} className="block px-4 py-3 hover:bg-surface-2/50" data-review={r.author ?? ""}>
        <span className="flex flex-wrap items-center gap-2">
          <Stars n={r.rating} />
          <span dir="auto" className="text-sm font-medium">
            {r.author ?? "Anonyme"}
          </span>
          <span className="text-xs text-muted">
            {sourceLabel(r.source)} · {frDay(r.reviewedOn)}
            {tous ? ` · ${r.establishmentName}` : ""}
          </span>
          {r.assignedTo &&
            !r.repliedAt &&
            (gone.has(r.id) ? (
              <Badge tone="warning">À transmettre de nouveau</Badge>
            ) : (
              <Badge tone="info">Transmis</Badge>
            ))}
          <GoogleReplyBadge origin={r.replyOrigin} pub={pubs.get(r.id)} />
          <span className="sm:ml-auto">
            {r.repliedAt ? (
              <Badge tone="success">Répondu</Badge>
            ) : pubs.get(r.id)?.lastError === REVIEW_GONE ? null : (
              <Badge tone={sentimentOf(r.rating) === "negatif" ? "danger" : "warning"}>À répondre</Badge>
            )}
          </span>
        </span>
        {r.text && (
          <span dir="auto" className="mt-1 line-clamp-2 text-sm text-fg">
            {splitTranslation(r.text).original}
          </span>
        )}
        {r.themes.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-1">
            {r.themes.map((t) => (
              <span key={t} className="rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold text-muted">
                {themeLabel(t)}
              </span>
            ))}
          </span>
        )}
      </Link>
    </li>
  );
}

export function PiedAvis({
  montres,
  total,
  page,
  perPage,
  showAll,
  filter,
  theme,
  link,
}: {
  montres: number;
  total: number;
  page: number;
  perPage: number;
  showAll: boolean;
  filter: Filtre;
  theme: Theme | undefined;
  link: Lien;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="text-xs text-muted" data-reviews-range>
        {showAll
          ? `${montres < total ? `${nombre(montres)} avis sur ${nombre(total)}` : `${nombre(total)} avis`}`
          : `Avis ${nombre((page - 1) * perPage + 1)} à ${nombre((page - 1) * perPage + montres)} sur ${nombre(total)}`}
      </p>
      <nav aria-label="Avis affichés" className="ml-auto flex flex-wrap items-center gap-1 text-xs" data-per-page>
        <span className="mr-1 text-muted">Afficher</span>
        {PER_PAGE_CHOICES.map((n) => (
          <Link
            key={n}
            href={link(filter, theme, 1, n)}
            aria-current={!showAll && n === perPage ? "true" : undefined}
            className={`inline-flex h-11 min-w-11 items-center justify-center rounded-full border px-2 font-semibold lg:h-7 lg:min-w-7 ${!showAll && n === perPage ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:border-border-strong"}`}
          >
            {n}
          </Link>
        ))}
      </nav>
    </div>
  );
}

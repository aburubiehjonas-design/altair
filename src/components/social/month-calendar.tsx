import Link from "next/link";
import { Img } from "@/components/ui/img";
import { SOCIAL_STATUSES, frLongDay, kindLabel, type SocialStatus } from "@/lib/social/rules";
import { monthGrid } from "@/lib/social/month";

export type MonthPost = {
  id: string;
  day: string;
  time: string;
  status: string;
  kind: string;
  caption: string;
  /** Plus visible sur le réseau : une pastille verte la disait encore en ligne. */
  removed: boolean;
  visualTitle: string | null;
  /** Adresse de la miniature ; null : vidéo ou image pas encore prête. */
  thumb: string | null;
};
const DAYS = ["Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam.", "Dim."];
const TONE: Record<string, string> = {
  a_valider: "bg-warning",
  planifie: "bg-info",
  publie: "bg-success",
  partiel: "bg-warning",
  echec: "bg-danger",
  annule: "bg-border-strong",
};

function Item({ p }: { p: MonthPost }) {
  const st = p.removed ? "Plus visible" : (SOCIAL_STATUSES[p.status as SocialStatus]?.label ?? p.status);
  const what = p.visualTitle ?? (p.caption.trim().split("\n")[0] || kindLabel(p.kind));
  return (
    <Link
      href={`/reseaux-sociaux/${p.id}`}
      className="flex min-h-11 items-center gap-2 rounded-lg p-1 hover:bg-surface-2 lg:min-h-0"
      aria-label={p.removed ? `${p.time}, plus visible, ${what}` : `${p.time}, ${what}, ${st.toLowerCase()}`}
      title={`${what} · ${st}`}
      data-month-post={p.status}
    >
      {p.thumb && <Img src={p.thumb} alt="" loading="lazy" className="h-8 w-8 shrink-0 rounded object-cover" />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-xs font-semibold">
          <span
            aria-hidden
            className={`h-2 w-2 shrink-0 rounded-full ${(!p.removed && TONE[p.status]) || "bg-border-strong"}`}
          />
          {p.time}
        </span>
        <span className="block truncate text-xs text-muted">
          {p.removed && <span className="font-semibold">Plus visible · </span>}
          {what}
        </span>
      </span>
    </Link>
  );
}

/**
 * Publications d'un mois, dans l'écran Instagram ou Facebook. Ordinateur et tablette : grille de semaines ; téléphone :
 * seulement les jours qui ont une publication, l'un sous l'autre.
 */
export function MonthCalendar({ month, posts, today }: { month: string; posts: MonthPost[]; today: string }) {
  const of = (d: string) => posts.filter((p) => p.day === d);
  const busy = [...new Set(posts.map((p) => p.day))].sort();
  return (
    <div data-month={month}>
      <div className="hidden md:block">
        <div className="grid grid-cols-7 gap-px text-xs font-medium text-muted" aria-hidden>
          {DAYS.map((d) => (
            <span key={d} className="px-1.5 pb-1">
              {d}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-border bg-border">
          {monthGrid(month).map((d) => (
            <section
              key={d}
              aria-label={frLongDay(d, today)}
              className={`min-h-24 min-w-0 p-1.5 ${d.startsWith(month) ? "bg-surface" : "bg-surface-2"}`}
            >
              <h2 className={`px-1 text-xs ${d === today ? "font-bold text-accent" : "text-muted"}`}>
                {Number(d.slice(8))}
              </h2>
              {of(d).map((p) => (
                <Item key={p.id} p={p} />
              ))}
            </section>
          ))}
        </div>
      </div>
      <ul className="space-y-3 md:hidden">
        {busy.map((d) => (
          <li key={d}>
            <h2 className={`text-xs first-letter:uppercase ${d === today ? "font-bold text-accent" : "text-muted"}`}>
              {frLongDay(d, today)}
            </h2>
            {of(d).map((p) => (
              <Item key={p.id} p={p} />
            ))}
          </li>
        ))}
      </ul>
      {posts.length === 0 && <p className="mt-3 text-sm text-muted">Rien ce mois-ci.</p>}
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {(["a_valider", "planifie", "publie", "echec"] as const).map((c) => (
          <span key={c} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`h-2 w-2 rounded-full ${TONE[c]}`} />
            {SOCIAL_STATUSES[c].label}
          </span>
        ))}
      </p>
    </div>
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarCheck, MapPin, Phone, UtensilsCrossed } from "lucide-react";
import { AltairMark } from "@/components/brand/logo";
import { publicRestaurantPage, publicRestaurantUrl } from "@/lib/services/visibility";
import { publicMenuCard } from "@/lib/services/menu-cards";
import { directionsUrl, publicRestaurantLd } from "@/lib/seo/public-page";
import { DAYS, DAY_LABELS } from "@/lib/google/fiche-edit";
import { LINK_KEYS } from "@/lib/seo/rules";
import { siteUrl } from "@/lib/site/url";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };
/** « +33123456789 » → « 01 23 45 67 89 » (numéro français) ; autre format laissé tel quel. */
const showPhone = (p: string) => /^\+33\d{9}$/.test(p) ? `0${p.slice(3)}`.replace(/(\d{2})(?=\d)/g, "$1 ") : p;

/** Une page en ligne est ouverte aux moteurs ; une page retirée répond 404. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await publicRestaurantPage(slug);
  if (!r) return { title: "Restaurant", robots: { index: false, follow: false } };
  const where = r.city ? ` à ${r.city}` : "";
  const what = r.cuisines.length ? `Restaurant ${r.cuisines.slice(0, 2).join(", ")}${where}` : `Restaurant${where}`;
  const description = (r.description ?? `${r.name}, ${what.toLowerCase()} : carte, horaires, adresse${r.bookingToken ? " et réservation en ligne" : ""}.`).slice(0, 200);
  const url = publicRestaurantUrl(r.slug);
  return {
    title: { absolute: `${r.name} · ${what}` }, description,
    robots: { index: true, follow: true },
    alternates: { canonical: url },
    openGraph: { type: "website", url, title: r.name, description, locale: "fr_FR" },
  };
}

/**
 * Page publique du restaurant (v0.398) : ses infos, ses horaires, sa carte en ligne et la réservation, tenues à jour par
 * ALTAIR. Balisage schema.org « Restaurant », sans note ni avis.
 */
export default async function RestaurantPage({ params }: Props) {
  const { slug } = await params;
  const r = await publicRestaurantPage(slug);
  if (!r) notFound();
  const base = siteUrl();
  const card = r.menu ? await publicMenuCard(r.menu.token) : null;
  const menuUrl = r.menu ? `${base}/carte/${r.menu.token}` : r.menuUrl;
  const bookingUrl = r.bookingToken ? `${base}/reserver/${r.bookingToken}` : null;
  const address = [r.addressLine, [r.postalCode, r.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const ld = publicRestaurantLd({ ...r, bookingUrl, menuUrl, links: r.links.map(([, u]) => u) }, publicRestaurantUrl(r.slug));
  const hasHours = !!r.hours && DAYS.some((d) => r.hours![d].length > 0);
  const menuLines = card ? card.items.map((it) => (card.edits[it.id] ?? it.text).trim()).filter(Boolean) : [];
  const v = card ? card.updatedAt.getTime().toString(36) : "";
  const pill = "inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold";

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-4 pb-12 pt-8 sm:px-6" data-restaurant-page>
      <script type="application/ld+json" data-jsonld dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{[r.cuisines.join(" · "), r.priceRange, r.city].filter(Boolean).join(" · ") || "Restaurant"}</p>
        <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.02em] text-fg">{r.name}</h1>
        {r.description && <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-fg">{r.description}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          {bookingUrl && <a href={bookingUrl} className={`${pill} bg-accent text-white shadow-accent hover:bg-accent-strong`}><CalendarCheck className="h-4 w-4" aria-hidden />Réserver</a>}
          {r.phone && <a href={`tel:${r.phone.replace(/\s/g, "")}`} className={`${pill} border border-border bg-surface shadow-xs hover:bg-surface-2`}><Phone className="h-4 w-4" aria-hidden />Appeler</a>}
          {address && <a href={directionsUrl(`${r.name}, ${address}`)} target="_blank" rel="noopener noreferrer" className={`${pill} border border-border bg-surface shadow-xs hover:bg-surface-2`}><MapPin className="h-4 w-4" aria-hidden />Itinéraire</a>}
          {(card || menuUrl) && <a href={card ? "#carte" : menuUrl!} className={`${pill} border border-border bg-surface shadow-xs hover:bg-surface-2`}><UtensilsCrossed className="h-4 w-4" aria-hidden />La carte</a>}
        </div>
      </header>

      <section className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
          <h2 className="text-sm font-semibold">Horaires</h2>
          {hasHours ? (
            <table className="mt-2 w-full text-sm" data-hours><tbody>{DAYS.map((d) => (
              <tr key={d}><th scope="row" className="py-0.5 pr-3 text-left font-normal text-muted">{DAY_LABELS[d]}</th>
                <td className="py-0.5">{r.hours![d].length ? r.hours![d].map((s) => `${s.open.replace(":", " h ")} – ${s.close.replace(":", " h ")}`).join(", ") : "Fermé"}</td></tr>
            ))}</tbody></table>
          ) : <p className="mt-2 text-sm text-muted">Horaires sur demande.</p>}
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs text-sm">
          <h2 className="font-semibold">Adresse et contact</h2>
          {address && <p className="mt-2">{address}</p>}
          {r.phone && <p className="mt-1"><a href={`tel:${r.phone.replace(/\s/g, "")}`} className="text-accent hover:underline">{showPhone(r.phone)}</a></p>}
          {r.website && <p className="mt-1 break-all"><a href={r.website} rel="noopener" className="text-accent hover:underline">{r.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</a></p>}
          {r.links.length > 0 && <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{r.links.map(([k, u]) => (
            <a key={k} href={u} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">{LINK_KEYS.find((l) => l.code === k)?.label.replace(/^Lien /, "") ?? k}</a>
          ))}</p>}
        </div>
      </section>

      {card && r.menu && (
        <section id="carte" className="mt-8" data-menu>
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">La carte</h2>
            {r.allergenToken && <a href={`/allergenes/${r.allergenToken}`} className="text-sm text-accent hover:underline">Allergènes</a>}
          </div>
          <div className="space-y-4">{card.pages.map((pg) => (
            <div key={pg.n} className="relative w-full overflow-hidden rounded-lg border border-border bg-white shadow-sm" style={{ aspectRatio: `${pg.w} / ${pg.h}` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/carte/${r.menu!.token}/page/${pg.n}?v=${v}`} alt={`${r.name}, ${card.title}, page ${pg.n}`} className="absolute inset-0 h-full w-full" loading="lazy" />
            </div>
          ))}</div>
          {menuLines.length > 0 && (
            <details className="mt-3 rounded-xl border border-border bg-surface p-3 text-sm">
              <summary className="cursor-pointer font-medium">Lire la carte en texte</summary>
              <ul className="mt-2 space-y-0.5" data-menu-text>{menuLines.map((l, n) => <li key={n}>{l}</li>)}</ul>
            </details>
          )}
        </section>
      )}

      <p className="mt-10 flex items-center gap-2 text-[11px] text-muted"><AltairMark className="h-4 w-4" /> Page tenue à jour par le restaurant avec ALTAIR.</p>
    </main>
  );
}

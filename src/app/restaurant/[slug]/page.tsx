import { telHref } from "@/lib/contact";
import { aLieu } from "@/lib/format/lieu";
import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarCheck, MapPin, Phone, UtensilsCrossed } from "lucide-react";
import { AltairMark } from "@/components/brand/logo";
import { publicRestaurantPage, publicRestaurantUrl } from "@/lib/services/marketing/visibility";
import { directionsUrl, publicRestaurantLd } from "@/lib/seo/public-page";
import { DAYS, DAY_LABELS } from "@/lib/google/fiche-edit";
import { slotLabel } from "@/lib/seo/opening-ld";
import { LINK_KEYS, kitchenWords } from "@/lib/seo/rules";
import { placeName } from "@/lib/google-posts/rules";
import { siteUrl } from "@/lib/site/url";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };
/** « +33123456789 » → « 01 23 45 67 89 » (numéro français) ; autre format laissé tel quel. */
const showPhone = (p: string) => (/^\+33\d{9}$/.test(p) ? `0${p.slice(3)}`.replace(/(\d{2})(?=\d)/g, "$1 ") : p);

/** « vendredi 25 décembre ». */
const showDay = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })
    .format(new Date(`${iso}T12:00:00Z`))
    .replace(/ 1 /, " 1er ");

/** Description pour les moteurs : 200 caractères au plus, coupée entre deux mots. */
const clip = (s: string) => (s.length <= 200 ? s : `${s.slice(0, 199).replace(/[\s,;:]+\S*$/, "")}…`);

/** Une page en ligne est ouverte aux moteurs ; une page retirée répond 404. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await publicRestaurantPage(slug);
  if (!r) return { title: "Restaurant", robots: { index: false, follow: false } };
  const place = placeName(r.city, r.postalCode);
  const where = place ? ` ${aLieu(place)}` : "";
  const { restaurant, kitchen } = kitchenWords(r.cuisines);
  const what = `${restaurant}${where}`;
  const description = clip(
    r.description ??
      `${r.name}, restaurant${where}${kitchen && `, ${kitchen}`} : carte, horaires, adresse${r.bookingToken ? " et réservation en ligne" : ""}.`,
  );
  const url = publicRestaurantUrl(r.slug);
  return {
    title: { absolute: `${r.name} · ${what}` },
    description,
    robots: { index: true, follow: true },
    alternates: { canonical: url },
    openGraph: { type: "website", url, title: r.name, description, locale: "fr_FR" },
  };
}

/**
 * Page publique du restaurant (v0.398) : ses infos, ses horaires, le lien vers sa carte et la réservation, tenues à jour par
 * ALTAIR. Balisage schema.org « Restaurant », sans note ni avis.
 */
export default async function RestaurantPage({ params }: Props) {
  const { slug } = await params;
  const r = await publicRestaurantPage(slug);
  if (!r) notFound();
  const base = siteUrl();
  const menuUrl = r.menuUrl;
  const bookingUrl = r.bookingToken ? `${base}/reserver/${r.bookingToken}` : null;
  const address = [r.addressLine, [r.postalCode, r.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const ld = publicRestaurantLd(
    { ...r, bookingUrl, menuUrl, links: r.links.map(([, u]) => u) },
    publicRestaurantUrl(r.slug),
  );
  const hasHours = !!r.hours && DAYS.some((d) => r.hours![d].length > 0);
  // Au doigt : 44 px de haut (« Allergènes » n'en faisait que 17).
  const lien =
    "text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";
  const pill = "inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold";

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-4 pb-12 pt-8 sm:px-6" data-restaurant-page>
      <script
        type="application/ld+json"
        data-jsonld
        dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }}
      />
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          {[r.cuisines.join(" · "), r.priceRange, placeName(r.city, r.postalCode)].filter(Boolean).join(" · ") ||
            "Restaurant"}
        </p>
        <h1 className="mt-1 text-3xl font-bold leading-tight tracking-[-0.02em] text-fg">{r.name}</h1>
        {r.description && <p className="mt-3 whitespace-pre-line text-body leading-relaxed text-fg">{r.description}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          {bookingUrl && (
            <a href={bookingUrl} className={`${pill} bg-accent text-white shadow-accent hover:bg-accent-strong`}>
              <CalendarCheck className="h-4 w-4" aria-hidden />
              Réserver
            </a>
          )}
          {r.phone && (
            <a
              href={telHref(r.phone)}
              className={`${pill} border border-border bg-surface shadow-xs hover:bg-surface-2`}
            >
              <Phone className="h-4 w-4" aria-hidden />
              Appeler
            </a>
          )}
          {address && (
            <a
              href={directionsUrl(`${r.name}, ${address}`)}
              target="_blank"
              rel="noopener noreferrer"
              className={`${pill} border border-border bg-surface shadow-xs hover:bg-surface-2`}
            >
              <MapPin className="h-4 w-4" aria-hidden />
              Itinéraire
            </a>
          )}
          {menuUrl && (
            <a href={menuUrl} className={`${pill} border border-border bg-surface shadow-xs hover:bg-surface-2`}>
              <UtensilsCrossed className="h-4 w-4" aria-hidden />
              La carte
            </a>
          )}
        </div>
      </header>

      <section className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
          <h2 className="text-lead font-semibold">Horaires</h2>
          {r.closed ? (
            <p className="mt-2 text-sm font-medium text-fg" data-closed>
              {r.closed === "definitif" ? "Fermé définitivement." : "Fermé temporairement."}
            </p>
          ) : hasHours ? (
            <table className="mt-2 w-full text-sm" data-hours>
              <tbody>
                {DAYS.map((d) => (
                  <tr key={d}>
                    <th scope="row" className="py-0.5 pr-3 text-left font-normal text-muted">
                      {DAY_LABELS[d]}
                    </th>
                    <td className="py-0.5">
                      {r.hours![d].length
                        ? r.hours![d].map((s, n) => (
                            <Fragment key={s.open}>
                              {n > 0 && ", "}
                              <span className="whitespace-nowrap">{slotLabel(s)}</span>
                            </Fragment>
                          ))
                        : "Fermé"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-2 text-sm text-muted">Horaires sur demande.</p>
          )}
          {!r.closed && r.specialDays.length > 0 && (
            <div className="mt-3 border-t border-border pt-3 text-sm" data-special-days>
              <h3 className="font-semibold">Jours particuliers</h3>
              <ul className="mt-1 space-y-0.5">
                {r.specialDays.map((d) => (
                  <li key={d.date}>
                    <span className="inline-block text-muted first-letter:uppercase">{showDay(d.date)}</span> :{" "}
                    {d.slots.length
                      ? d.slots.map((s, n) => (
                          <Fragment key={s.open}>
                            {n > 0 && ", "}
                            <span className="whitespace-nowrap">{slotLabel(s)}</span>
                          </Fragment>
                        ))
                      : "Fermé"}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {(address || r.phone || r.website || r.links.length > 0) && (
          <div
            className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs text-sm"
            data-contact
          >
            <h2 className="text-lead font-semibold">Adresse et contact</h2>
            {address && <p className="mt-2">{address}</p>}
            {r.phone && (
              <p className="mt-1">
                <a href={telHref(r.phone)} className={lien}>
                  {showPhone(r.phone)}
                </a>
              </p>
            )}
            {r.website && (
              <p className="mt-1 break-all">
                <a href={r.website} rel="noopener" className={lien}>
                  {r.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                </a>
              </p>
            )}
            {r.links.length > 0 && (
              <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {r.links.map(([k, u]) => (
                  <a key={k} href={u} target="_blank" rel="noopener noreferrer" className={lien}>
                    {LINK_KEYS.find((l) => l.code === k)?.label.replace(/^Lien /, "") ?? k}
                  </a>
                ))}
              </p>
            )}
          </div>
        )}
      </section>

      {r.allergenToken && (
        <p className="mt-6 text-sm">
          <a href={`/allergenes/${r.allergenToken}`} className={lien} data-allergens>
            Allergènes
          </a>
        </p>
      )}

      <p className="mt-10 flex items-center gap-2 text-xs text-muted">
        <AltairMark className="h-4 w-4 shrink-0" />
        <span>
          Page tenue à jour par le restaurant avec{" "}
          <Link href="/decouvrir" prefetch={false} className="font-semibold text-fg hover:underline" data-propulse>
            ALTAIR, le système des restaurants
          </Link>
          .
        </span>
      </p>
    </main>
  );
}

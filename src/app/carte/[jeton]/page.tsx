import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { publicMenuCard } from "@/lib/services/menu-cards";
import { soldOutBoxes } from "@/lib/carte/sold-out";

export const metadata: Metadata = { title: "La carte", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/**
 * Carte en ligne (v0.379) : la carte du restaurant telle qu'imprimée (textes modifiés compris), lue sur téléphone après
 * le QR code des tables. Les plats épuisés du jour sont barrés. Jamais indexée par les moteurs de recherche.
 */
export default async function PublicMenuCardPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const card = await publicMenuCard(jeton);
  if (!card) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-10">
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs" role="alert">Cette carte n&apos;est plus en ligne. Demandez la carte au personnel.</div>
      </main>
    );
  }
  const boxes = soldOutBoxes(card.items, card.edits, card.layout, card.soldOut);
  const v = card.updatedAt.getTime().toString(36);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-3 pb-10 pt-6 sm:px-6" data-public-card>
      <header className="mb-4 flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">La carte</p>
          <h1 className="mt-1 truncate text-[24px] font-bold leading-tight tracking-[-0.02em] text-fg">{card.establishmentName}</h1>
          {card.title.toLowerCase() !== "ma carte" && <p className="mt-0.5 text-sm text-muted">{card.title}</p>}
        </div>
        {card.allergenToken && (
          <a href={`/allergenes/${card.allergenToken}`} className="inline-flex h-10 shrink-0 items-center rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2" data-public-allergens>
            Allergènes
          </a>
        )}
      </header>
      {boxes.length > 0 && (
        <p className="mb-3 rounded-[var(--radius-card)] border border-danger/30 bg-danger/5 px-4 py-2.5 text-sm text-fg" data-public-sold-out>
          <span className="font-semibold text-danger">Épuisé aujourd&apos;hui :</span> {boxes.map((b) => b.text).join(" · ")}
        </p>
      )}
      <div className="space-y-4">
        {card.pages.map((pg) => (
          <div key={pg.n} className="relative w-full overflow-hidden rounded-lg border border-border bg-white shadow-sm" style={{ aspectRatio: `${pg.w} / ${pg.h}` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/carte/${jeton}/page/${pg.n}?v=${v}`} alt={`${card.title}, page ${pg.n}`} className="absolute inset-0 h-full w-full" loading={pg.n > 1 ? "lazy" : "eager"} />
            {boxes.filter((b) => b.page === pg.n).map((b) => (
              <span key={b.id} className="absolute" aria-hidden style={{ left: pct(b.x, pg.w), top: pct(b.y, pg.h), width: pct(b.w, pg.w), height: pct(b.h, pg.h) }}>
                <span className="absolute inset-0 bg-white/55" />
                <span className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-danger" />
                <span className="absolute left-full top-1/2 ml-1 -translate-y-1/2 whitespace-nowrap rounded-full bg-danger px-1.5 py-px text-[9px] font-bold uppercase leading-3 tracking-wide text-white">Épuisé</span>
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="mt-6 px-1 text-xs leading-relaxed text-muted">
        {card.allergenToken ? "Allergènes plat par plat avec le bouton « Allergènes ». " : "Pour les allergènes, demandez au personnel. "}
        En cas d&apos;allergie, signalez-la toujours avant de commander. Carte imprimée disponible sur demande.
      </p>
      <p className="mt-5 flex items-center gap-2 px-1 text-[11px] text-muted"><AltairMark className="h-4 w-4" /> Carte tenue à jour par le restaurant avec ALTAIR.</p>
    </main>
  );
}

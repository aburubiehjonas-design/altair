import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { publicKit } from "@/lib/services/influencers";
import { mapsUrl } from "@/lib/influence/rules";

export const metadata: Metadata = { title: "Kit presse", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const pill = "inline-flex h-10 items-center rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2";

/** Kit presse public (v0.383) : logo, photos à télécharger, carte, infos. Jamais indexé. */
export default async function PublicKitPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const kit = await publicKit(jeton);
  if (!kit) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-10">
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs" role="alert">Ce kit presse n&apos;est plus partagé.</div>
      </main>
    );
  }
  const i = kit.info;
  const v = kit.updatedAt.getTime().toString(36);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-4xl px-4 pb-12 pt-8 sm:px-6" data-public-kit>
      <header className="flex items-center gap-4">
        {i.hasLogo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/kit/${jeton}/logo?v=${v}`} alt={`Logo ${i.name}`} className="h-16 w-16 rounded-xl border border-border bg-white object-contain p-1" />
        )}
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">Kit presse</p>
          <h1 className="truncate text-[28px] font-bold leading-tight tracking-[-0.02em] text-fg">{i.name}</h1>
          {i.address && <p className="text-sm text-muted">{i.address}</p>}
        </div>
      </header>
      {kit.pitch && <p className="mt-5 max-w-2xl text-[17px] leading-relaxed text-fg">{kit.pitch}</p>}
      <div className="mt-5 flex flex-wrap gap-2">
        {i.menuUrl && <a href={i.menuUrl} className={pill}>La carte</a>}
        {i.instagram && <a href={`https://www.instagram.com/${i.instagram}/`} target="_blank" rel="noopener noreferrer" className={pill}>@{i.instagram}</a>}
        {i.website && <a href={i.website} target="_blank" rel="noopener noreferrer" className={pill}>Site</a>}
        {i.phone && <a href={`tel:${i.phone.replace(/\s/g, "")}`} className={pill}>{i.phone}</a>}
        {i.address && <a href={mapsUrl(`${i.name}, ${i.address}`)} target="_blank" rel="noopener noreferrer" className={pill}>Itinéraire</a>}
        {i.hasLogo && <a href={`/kit/${jeton}/logo?dl=1`} className={pill}>Télécharger le logo</a>}
      </div>
      {kit.photoIds.length > 0 && (
        <section className="mt-8" aria-labelledby="kit-photos">
          <h2 id="kit-photos" className="mb-3 text-lg font-semibold">Photos</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {kit.photoIds.map((id) => (
              <li key={id} className="overflow-hidden rounded-xl border border-border bg-surface">
                <a href={`/kit/${jeton}/photo/${id}?dl=1`} title="Télécharger" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/kit/${jeton}/photo/${id}`} alt={`Photo ${i.name}`} className="aspect-square w-full object-cover" loading="lazy" />
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Touchez une photo pour la télécharger. Libre d&apos;utilisation pour parler du restaurant, en citant {i.name}.</p>
        </section>
      )}
      <p className="mt-10 flex items-center gap-2 text-[11px] text-muted"><AltairMark className="h-4 w-4" /> Kit tenu à jour par le restaurant avec ALTAIR.</p>
    </main>
  );
}

import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { publicLanding } from "@/lib/services/influencers";
import { mapsUrl } from "@/lib/influence/rules";

export const metadata: Metadata = { title: "Bienvenue", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const pill = "inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-5 text-[15px] font-semibold text-fg shadow-xs hover:bg-surface-2";

/** Page ouverte par le QR code d'un influenceur (v0.383) : le restaurant, recommandé par l'influenceur, et le code à montrer. */
export default async function InfluenceLandingPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const p = await publicLanding(jeton);
  if (!p) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-md px-4 py-10">
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs" role="alert">Ce lien n&apos;est plus disponible.</div>
      </main>
    );
  }
  const i = p.info;
  return (
    <main className="mx-auto min-h-dvh w-full max-w-md px-4 pb-10 pt-8" data-influence-landing>
      <div className="text-center">
        {i.hasLogo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/influence/${jeton}/logo`} alt={`Logo ${i.name}`} className="mx-auto mb-3 h-20 w-20 rounded-2xl border border-border bg-white object-contain p-1" />
        )}
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-muted">Recommandé par {p.by}</p>
        <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-[-0.02em] text-fg">{i.name}</h1>
        {i.address && <p className="mt-1 text-sm text-muted">{i.address}</p>}
      </div>
      {p.photos.length > 0 && p.kitToken && (
        <div className="mt-5 grid grid-cols-3 gap-2">
          {p.photos.map((id) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={id} src={`/kit/${p.kitToken}/photo/${id}`} alt="" className="aspect-square w-full rounded-xl object-cover" />
          ))}
        </div>
      )}
      <div className="mt-6 rounded-2xl border-2 border-dashed border-accent/50 bg-accent-soft px-4 py-3 text-center">
        <p className="text-xs text-muted">Votre code, à montrer en salle</p>
        <p className="font-mono text-2xl font-bold tracking-wider text-fg" data-landing-code>{p.code}</p>
      </div>
      <div className="mt-6 grid gap-2">
        {i.menuUrl && <a href={i.menuUrl} className={pill}>Voir la carte</a>}
        {i.address && <a href={mapsUrl(`${i.name}, ${i.address}`)} target="_blank" rel="noopener noreferrer" className={pill}>Itinéraire</a>}
        {i.phone && <a href={`tel:${i.phone.replace(/\s/g, "")}`} className={pill}>Appeler</a>}
        {i.instagram && <a href={`https://www.instagram.com/${i.instagram}/`} target="_blank" rel="noopener noreferrer" className={pill}>Instagram</a>}
      </div>
      <p className="mt-10 flex items-center justify-center gap-2 text-[11px] text-muted"><AltairMark className="h-4 w-4" /> ALTAIR</p>
    </main>
  );
}

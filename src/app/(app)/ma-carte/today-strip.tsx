"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { CalendarDays, Printer, QrCode } from "lucide-react";
import type { MenuGoogleState } from "@/lib/services/menu-google";
import { createMenuLinkAction, setMenuGoogleAction } from "./actions";

const small = "inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const frDateTime = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

/**
 * Carte du jour (v0.404) : la carte montrée aujourd'hui, le QR des tables (lien permanent, une seule impression) et
 * l'interrupteur « Sur Google ». Le moins de texte possible.
 */
export function TodayStrip(p: {
  establishmentId: string; manage: boolean; today: { id: string; title: string } | null;
  url: string | null; google: MenuGoogleState;
}) {
  const [url, setUrl] = useState(p.url);
  const [g, setG] = useState(p.google);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const createLink = () => start(async () => {
    const r = await createMenuLinkAction(p.establishmentId);
    if (r.ok) { setUrl(r.url); setErr(null); } else setErr(r.message);
  });
  const toggleGoogle = (on: boolean) => start(async () => {
    const r = await setMenuGoogleAction(p.establishmentId, on);
    if (r.ok) { setG(r.state); setErr(null); } else setErr(r.message);
  });
  return (
    <section className="mb-5 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" aria-label="Carte du jour" data-today-strip>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="flex min-w-0 items-center gap-2 text-sm">
          <CalendarDays className="size-4 shrink-0 text-accent" aria-hidden />
          <span className="text-muted">Aujourd&apos;hui</span>
          {p.today ? <Link href={`/ma-carte/${p.today.id}`} className="truncate font-semibold hover:underline" data-today-card>{p.today.title}</Link> : <span className="text-muted">—</span>}
        </p>
        {p.manage && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {url ? (
              <>
                <a className={small} href={`/ma-carte/qr-tables?e=${p.establishmentId}`} data-today-qr><Printer className="size-4" aria-hidden />QR des tables</a>
                <a className={small} href={url} target="_blank" rel="noreferrer" data-today-url>Voir</a>
              </>
            ) : (
              <button type="button" className={small} onClick={createLink} disabled={busy || !p.today} data-today-create><QrCode className="size-4" aria-hidden />QR des tables</button>
            )}
            <label className={`${small} cursor-pointer ${g.linked ? "" : "opacity-50"}`} title={g.linked ? undefined : "Reliez d'abord votre fiche Google"}>
              <input type="checkbox" role="switch" className="size-4 accent-[var(--accent)]" checked={g.auto} disabled={busy || !g.linked} onChange={(e) => toggleGoogle(e.target.checked)} data-today-google />
              Sur Google
            </label>
          </div>
        )}
      </div>
      {(g.auto || err) && (
        <p className={`mt-2 text-xs ${err || g.error ? "text-danger" : "text-muted"}`} data-today-google-state>
          {err ?? g.error ?? (g.at ? `Envoyé ${frDateTime(g.at)}${g.dishes ? ` · ${g.dishes} plats` : ""}${g.skipped ? ` · ${g.skipped} sans prix` : ""}` : "En attente d'envoi")}
        </p>
      )}
      {!g.linked && p.manage && <p className="mt-2 text-xs text-muted"><Link href="/reputation/google" className="font-semibold text-accent hover:underline">Relier ma fiche Google</Link></p>}
    </section>
  );
}

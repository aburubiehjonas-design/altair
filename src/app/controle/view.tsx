"use client";
import { useEffect, useState } from "react";
import { shareInfoAction, type ShareInfo } from "./actions";

const when = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const day = (iso: string) => iso.split("-").reverse().join("/");

/** Dossier vu par le contrôleur : lecture seule, téléchargement du ZIP en POST (le jeton n'apparaît jamais dans une URL). */
export function InspectionShareView() {
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<ShareInfo | null | undefined>(undefined);
  useEffect(() => {
    const m = /(?:^#|&)jeton=([^&]+)/.exec(window.location.hash);
    if (!m?.[1]) { setInfo(null); return; }
    const t = decodeURIComponent(m[1]);
    setToken(t);
    void shareInfoAction(t).then(setInfo);
  }, []);

  if (info === undefined) return <p role="status" className="text-sm text-muted">Chargement du dossier…</p>;
  if (!info || !token) return <p role="alert" className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted shadow-xs">Ce lien n&apos;est plus valable. Demandez un nouveau lien à l&apos;établissement.</p>;
  return (
    <div className="space-y-5" data-testid="share-view">
      <header className="text-center">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">{info.establishment}</p>
        <h1 className="mt-2 text-2xl font-semibold">Dossier de contrôle : {info.inspector}</h1>
        <p className="mt-1 text-sm text-muted">Transmis par {info.createdByName}{info.label ? ` pour ${info.label}` : ""} · lien valable jusqu&apos;au {when(info.expiresAt)}</p>
      </header>
      <section className="rounded-2xl border border-border bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Pièces transmises</h2>
        {info.documents.length === 0 && info.generated.length === 0 && <p className="mt-2 text-muted">Aucune pièce n&apos;est disponible pour cet organisme dans ALTAIR. Le dossier contient seulement un sommaire.</p>}
        <ul className="mt-2 divide-y divide-border">
          {info.generated.map((g) => <li key={g} className="py-2">{g}</li>)}
          {info.documents.map((d, i) => <li key={i} className="py-2"><span className="font-medium">{d.title}</span><span className="block text-xs text-muted">{d.category}{d.expiresOn ? ` · échéance ${day(d.expiresOn)}` : ""}</span></li>)}
        </ul>
        <form method="post" action="/controle/dossier" className="mt-4">
          <input type="hidden" name="token" value={token} />
          <button type="submit" className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white hover:opacity-90">Télécharger le dossier (ZIP)</button>
        </form>
      </section>
      <p className="text-center text-[11px] text-muted">Document de travail préparé avec ALTAIR, en lecture seule. Ce n&apos;est ni une certification ni une attestation de conformité. Chaque consultation est enregistrée et visible par l&apos;établissement.</p>
    </div>
  );
}

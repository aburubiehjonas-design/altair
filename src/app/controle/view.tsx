"use client";
import { PublicLinkInvalid } from "@/components/brand/public-link";
import { DownloadForm } from "@/components/ui/download-form";
import { useEffect, useState } from "react";
import { useUrlToken } from "@/lib/react/use-url-token";
import { dureesConnues } from "@/lib/haccp/cooling-synthese";
import { premierDuMois } from "@/lib/format/premier-du-mois";
import { shareInfoAction, type ShareInfo } from "./actions";

const when = (iso: string) =>
  premierDuMois(
    new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso)),
  );
const day = (iso: string) => iso.split("-").reverse().join("/");

/** Dossier vu par le contrôleur : lecture seule, téléchargement du ZIP en POST (le jeton n'apparaît jamais dans une URL). */
export function InspectionShareView() {
  const token = useUrlToken();
  const [loaded, setInfo] = useState<ShareInfo | null | undefined>(undefined);
  const info = token === null ? null : loaded;
  // Réseau coupé ou panne passagère devant le contrôleur : un bouton pour recommencer, jamais une attente sans fin.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (token) shareInfoAction(token).then(setInfo, () => setFailed(true));
  }, [token, attempt]);

  if (info === undefined && failed)
    return (
      <div role="alert" className="space-y-3 text-center" data-share-offline>
        <p className="text-sm text-fg">Le dossier n&apos;a pas pu s&apos;ouvrir. Vérifiez la connexion.</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((x) => x + 1);
          }}
          className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-5 text-sm font-semibold hover:border-accent"
        >
          Réessayer
        </button>
      </div>
    );

  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Chargement du dossier…
      </p>
    );
  if (!info || !token) return <PublicLinkInvalid>Demandez un nouveau lien à l&apos;établissement.</PublicLinkInvalid>;
  if (info.kind === "haccp") return <HaccpShareView info={info} token={token} />;
  if (info.kind === "administratif") return <AdminShareView info={info} token={token} />;
  if (info.kind === "rh") return <RhShareView info={info} token={token} />;
  return (
    <div className="space-y-5" data-testid="share-view">
      <header className="text-center">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">{info.establishment}</p>
        <h1 className="mt-2 text-2xl font-semibold">Dossier de contrôle&nbsp;: {info.inspector}</h1>
        <p className="mt-1 text-sm text-muted">
          Transmis par {info.createdByName}
          {info.label ? ` pour ${info.label}` : ""} · lien valable jusqu&apos;au {when(info.expiresAt)}
        </p>
      </header>
      <section className="rounded-2xl border border-border bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Pièces transmises</h2>
        {info.documents.length === 0 && info.generated.length === 0 && (
          <p className="mt-2 text-muted">
            Aucune pièce n&apos;est disponible pour cet organisme dans ALTAIR. Le dossier contient seulement un
            sommaire.
          </p>
        )}
        <ul className="mt-2 divide-y divide-border">
          {info.generated.map((g) => (
            <li key={g} className="py-2">
              {g}
            </li>
          ))}
          {info.documents.map((d, i) => (
            <li key={i} className="py-2">
              <span className="font-medium">{d.title}</span>
              <span className="block text-xs text-muted">
                {d.category}
                {d.expiresOn ? ` · échéance ${day(d.expiresOn)}` : ""}
              </span>
            </li>
          ))}
        </ul>
        <DownloadForm
          action="/controle/dossier"
          fields={{ token }}
          className="mt-4"
          buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white hover:opacity-90"
        >
          Télécharger le dossier (ZIP)
        </DownloadForm>
      </section>
      <p className="text-center text-xs text-muted">
        Document de travail préparé avec ALTAIR, en lecture seule. Ce n&apos;est ni une certification ni une attestation
        de conformité. Chaque consultation est enregistrée et visible par l&apos;établissement.
      </p>
    </div>
  );
}

const n = (v: number) => v.toLocaleString("fr-FR");
const mins = (m: number) =>
  m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;

/** Accès contrôleur HACCP : synthèse de la période en lecture seule et dossier HACCP scellé (PDF, demandé en POST). */
function HaccpShareView({ info, token }: { info: Extract<ShareInfo, { kind: "haccp" }>; token: string }) {
  const connues = dureesConnues(info.cooling);
  return (
    <div className="space-y-5" data-testid="haccp-share-view">
      <header className="text-center">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">Contrôle d&apos;hygiène · lecture seule</p>
        <h1 className="mt-2 text-2xl font-semibold">Dossier HACCP · {info.establishment}</h1>
        <p className="mt-1 text-sm text-muted">
          Relevés du {day(info.from)} au {day(info.to)} · transmis par {info.createdByName}
          {info.label ? ` pour ${info.label}` : ""} · lien valable jusqu&apos;au {when(info.expiresAt)}
        </p>
      </header>
      <section className="rounded-2xl border border-border bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Synthèse de la période</h2>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1.5 font-medium">Enregistrements</th>
              <th className="py-1.5 text-right font-medium">Nombre</th>
              <th className="w-20 py-1.5 pl-3 text-right align-bottom font-medium sm:w-auto">Non conformes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {info.counts.map((c) => (
              <tr key={c.label}>
                <td className="py-2">{c.label}</td>
                <td className="num py-2 text-right">{c.total ? n(c.total) : "Donnée manquante"}</td>
                <td className="num py-2 text-right">{c.nonConform === null || !c.total ? "-" : n(c.nonConform)}</td>
              </tr>
            ))}
            <tr>
              <td className="py-2">Actions correctives</td>
              <td className="num py-2 text-right">{n(info.corrective.total)}</td>
              <td className="py-2 text-right">
                {info.corrective.open ? (
                  <span className="font-semibold text-danger">{n(info.corrective.open)} à traiter</span>
                ) : info.corrective.total ? (
                  "toutes traitées"
                ) : (
                  "-"
                )}
              </td>
            </tr>
          </tbody>
        </table>
        <div className="mt-4 rounded-xl border border-border bg-surface-2/60 p-3" data-testid="haccp-share-cooling">
          <h3 className="text-sm font-semibold">
            Refroidissement rapide&nbsp;: en combien de temps le produit a quitté la zone de danger&nbsp;?
          </h3>
          {info.cooling.done === 0 ? (
            <p className="mt-1 text-xs text-muted">
              Aucun refroidissement terminé sur la période&nbsp;: donnée manquante.
            </p>
          ) : (
            <p className="mt-1 text-xs leading-relaxed">
              {n(info.cooling.done)} refroidissement{info.cooling.done > 1 ? "s" : ""} terminé
              {info.cooling.done > 1 ? "s" : ""}
              {connues && <> · {connues}</>}
              {info.cooling.medianMinutes !== null && (
                <>
                  {" "}
                  · durée médiane <strong>{mins(info.cooling.medianMinutes)}</strong>
                </>
              )}
              {info.cooling.maxMinutes !== null && (
                <>
                  {" "}
                  · la plus longue <strong>{mins(info.cooling.maxMinutes)}</strong>
                </>
              )}
              {" · "}
              {info.cooling.late ? (
                <span className="font-semibold text-danger">
                  {n(info.cooling.late)} hors délai ou jamais mesuré sous la cible (action corrective au dossier)
                </span>
              ) : (
                "tous dans le délai"
              )}
              .
              <span className="block text-muted">
                Mesures réelles horodatées (départ, points intermédiaires, fin)&nbsp;: le détail heure par heure est
                dans le PDF.
              </span>
            </p>
          )}
          {info.cooling.unfinished > 0 && (
            <p className="mt-1 text-xs font-semibold">
              {n(info.cooling.unfinished)} sans mesure de fin à ce jour&nbsp;: en cours, ou fin jamais notée.
            </p>
          )}
        </div>
        <DownloadForm
          action="/controle/haccp"
          fields={{ token }}
          className="mt-4"
          buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
        >
          Dossier HACCP (PDF scellé)
        </DownloadForm>
        <DownloadForm
          action="/controle/pms"
          fields={{ token }}
          className="mt-2"
          buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg hover:border-accent"
        >
          Plan de maîtrise sanitaire (PDF)
        </DownloadForm>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Le PDF détaille chaque enregistrement&nbsp;: heure enregistrée par le serveur, auteur, résultat et action
          corrective. Aucun enregistrement ne peut être modifié ou supprimé&nbsp;; une erreur est annulée avec un motif
          et reste visible. Un QR code permet de vérifier que le fichier n&apos;a pas été retouché.
        </p>
      </section>
      <p className="text-center text-xs text-muted">
        Document de travail préparé avec ALTAIR, en lecture seule. Ce n&apos;est ni une certification ni une attestation
        de conformité. Chaque consultation est enregistrée et visible par l&apos;établissement.
      </p>
    </div>
  );
}

/** Dossier Administratif (v0.797) : les pièces disponibles, à ouvrir une par une ou toutes en ZIP (POST). */
function AdminShareView({ info, token }: { info: Extract<ShareInfo, { kind: "administratif" }>; token: string }) {
  return (
    <div className="space-y-5" data-testid="admin-share-view">
      <header className="text-center">
        <p className="text-sm text-muted">{info.control} · lecture seule</p>
        <h1 className="mt-2 text-2xl font-semibold">Dossier de contrôle</h1>
        <p className="text-lg font-semibold">{info.establishment}</p>
        <p className="mt-1 text-sm text-muted">
          {info.period && <>Période&nbsp;: {info.period} · </>}
          {info.period ? "transmis" : "Transmis"} par {info.createdByName} · lien valable jusqu&apos;au{" "}
          {when(info.expiresAt)}
        </p>
      </header>
      <DownloadForm
        action="/controle/pieces"
        fields={{ token }}
        buttonClass="inline-flex h-14 w-full items-center justify-center rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong"
      >
        Télécharger tout le dossier (ZIP)
      </DownloadForm>
      <section className="rounded-2xl border border-border bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Pièces du dossier ({info.pieces.length})</h2>
        <ul className="mt-2 divide-y divide-border">
          {info.pieces.map((p) => (
            <li key={p.code} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block font-medium">{p.label}</span>
                <span className="block text-xs text-muted">{p.hint}</span>
              </span>
              <form method="post" action="/controle/pieces" target="_blank" className="shrink-0">
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="piece" value={p.code} />
                <button
                  type="submit"
                  aria-label={`Ouvrir : ${p.label}`}
                  className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-accent"
                >
                  Ouvrir
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-center text-xs text-muted">
        Document de travail préparé avec ALTAIR, en lecture seule. Ce n&apos;est ni une certification ni une attestation
        de conformité. Chaque consultation est enregistrée et visible par l&apos;établissement.
      </p>
    </div>
  );
}

/** Dossier contrôle URSSAF / inspection du travail (v0.394) : personnel de la période et pièces, ZIP demandé en POST. */
function RhShareView({ info, token }: { info: Extract<ShareInfo, { kind: "rh" }>; token: string }) {
  return (
    <div className="space-y-5" data-testid="rh-share-view">
      <header className="text-center">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">{info.inspector} · lecture seule</p>
        <h1 className="mt-2 text-2xl font-semibold">Dossier du personnel · {info.establishment}</h1>
        <p className="mt-1 text-sm text-muted">
          Période&nbsp;: {info.period} · transmis par {info.createdByName}
          {info.label ? ` pour ${info.label}` : ""} · lien valable jusqu&apos;au {when(info.expiresAt)}
        </p>
      </header>
      <DownloadForm
        action="/controle/rh"
        fields={{ token }}
        buttonClass="inline-flex h-14 w-full items-center justify-center rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong"
      >
        Télécharger tout le dossier (ZIP)
      </DownloadForm>
      <section className="rounded-2xl border border-border bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Pièces du dossier</h2>
        <ul className="mt-2 divide-y divide-border">
          {info.pieces.map((p) => (
            <li key={p.label} className="flex justify-between gap-3 py-2">
              <span>{p.label}</span>
              <span className="shrink-0 text-muted">
                {p.ready} salarié{p.ready > 1 ? "s" : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-2xl border border-border bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Personnel présent sur la période ({info.employees.length})</h2>
        {info.employees.length === 0 ? (
          <p className="mt-2 text-muted">Aucun salarié sous contrat sur la période.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {info.employees.map((e, i) => (
              <li key={i} className="py-2">
                <span className="font-medium">{e.name}</span>
                <span className="block text-xs text-muted">
                  {e.position} · {e.contract} · entré le {day(e.hiredOn)}
                  {e.leftOn ? ` · sorti le ${day(e.leftOn)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-center text-xs text-muted">
        Document de travail préparé avec ALTAIR, en lecture seule. Ce n&apos;est ni une certification ni une attestation
        de conformité. Chaque consultation est enregistrée et visible par l&apos;établissement.
      </p>
    </div>
  );
}

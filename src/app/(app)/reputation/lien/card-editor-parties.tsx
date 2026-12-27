"use client";
/** Morceaux de l'éditeur de carte d'avis : format, impression, messages. */
import { useEffect, useRef, useState } from "react";
import { Download, Send, Undo2 } from "lucide-react";
import {
  CARD_EXAMPLES,
  CARD_FORMATS,
  CARD_MAX_MM,
  CARD_MIN_MM,
  cardSheet,
  cardSize,
  hasVerso,
  type CardFormat,
} from "@/lib/reputation/review-card";
import type { EtatCarte } from "./card-editor-etat";

const btn =
  "inline-flex h-10 items-center gap-1.5 rounded-btn border px-3 text-sm font-medium transition-colors disabled:opacity-50";

export function FormatCarte({ etat, canManage }: { etat: EtatCarte; canManage: boolean }) {
  const { card, save, setFormat } = etat;
  const [sizeError, setSizeError] = useState(0);
  const size = cardSize(card);
  return (
    <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Format">
        {(Object.keys(CARD_FORMATS) as CardFormat[]).map((f) => (
          <button
            key={f}
            type="button"
            disabled={!canManage}
            onClick={() => setFormat(f)}
            aria-pressed={card.format === f}
            className={`${btn} ${card.format === f ? "border-accent bg-accent/10 font-semibold text-accent" : "border-border bg-surface text-fg hover:bg-surface-2"}`}
          >
            {CARD_FORMATS[f].label}
          </button>
        ))}
      </div>
      {card.format === "libre" && canManage && (
        <div className="flex flex-wrap items-end gap-3 text-sm">
          {(["w", "h"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="text-muted">{k === "w" ? "Largeur (mm)" : "Hauteur (mm)"}</span>
              <input
                type="number"
                min={CARD_MIN_MM}
                max={CARD_MAX_MM}
                // Une taille donnée par message, ou refusée, remet la case sur la taille de la carte.
                key={`${size[k]}-${sizeError}`}
                defaultValue={size[k]}
                className="h-10 w-28 rounded-btn border border-border bg-surface px-3"
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (v === size[k]) return setSizeError(0);
                  if (!(v >= CARD_MIN_MM && v <= CARD_MAX_MM)) return setSizeError((x) => x + 1);
                  setSizeError(0);
                  save({ ...card, custom: { ...size, [k]: v } });
                }}
              />
            </label>
          ))}
          {sizeError > 0 && (
            <p className="w-full text-warning" role="alert">
              Taille possible : de {CARD_MIN_MM} à {CARD_MAX_MM} mm de côté. La carte n&apos;a pas changé.
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function ImprimerCarte({ etat, establishmentId }: { etat: EtatCarte; establishmentId: string }) {
  const { card, error, saving, save } = etat;
  const [bleed, setBleed] = useState(true);
  const [marks, setMarks] = useState(true);
  const [sheet, setSheet] = useState(true);
  // Touché pendant l'enregistrement (une taille tapée juste avant), le bouton ne répondait pas : le PDF part à la fin (C12-294).
  const [attendu, setAttendu] = useState(false);
  const lien = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!attendu || saving) return;
    const t = setTimeout(() => {
      setAttendu(false);
      if (!error) lien.current?.click();
    }, 0);
    return () => clearTimeout(t);
  }, [attendu, saving, error]);
  const size = cardSize(card);
  const verso = hasVerso(card);
  const canSheet = !!cardSheet(size);
  const pdfHref = `/reputation/lien/carte-pdf?establishmentId=${establishmentId}&fond=${bleed ? 3 : 0}&traits=${marks ? 1 : 0}&planche=${sheet && canSheet ? 1 : 0}`;
  return (
    <section className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
      <h3 className="font-display text-base font-semibold">Imprimer</h3>
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={bleed} onChange={(e) => setBleed(e.target.checked)} />{" "}
          Fond perdu 3 mm
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={marks} onChange={(e) => setMarks(e.target.checked)} />{" "}
          Traits de coupe
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={sheet && canSheet}
            disabled={!canSheet}
            onChange={(e) => setSheet(e.target.checked)}
          />
          {canSheet
            ? `Planche A4 de ${cardSheet(size)!.cols * cardSheet(size)!.rows} ${verso ? "(recto verso)" : ""}`
            : "Planche A4 (format trop grand)"}
        </label>
      </div>
      <p className="text-xs text-muted">
        Planche : pour l&apos;imprimante du bureau, recto verso bord long. Sans planche : une carte par page, avec fond
        perdu et traits de coupe pour un imprimeur.
      </p>
      <a
        ref={lien}
        href={pdfHref}
        aria-disabled={saving || !!error}
        onClick={(e) => {
          // Le PDF se fait avec la carte enregistrée : jamais une ancienne version imprimée sans le savoir.
          if (saving || error) e.preventDefault();
          if (saving) setAttendu(true);
        }}
        className="inline-flex h-11 items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
        data-card-pdf
      >
        <Download size={16} aria-hidden />{" "}
        {attendu ? "Enregistrement, puis téléchargement…" : "Télécharger pour imprimer (PDF)"}
      </a>
      {error && (
        <div className="flex flex-wrap items-center gap-3 text-sm" role="alert" data-card-unsaved>
          <p className="text-danger">{error} Le PDF attend que la carte affichée soit enregistrée.</p>
          <button type="button" onClick={() => save(card)} className={`${btn} border-border bg-surface text-fg`}>
            Réessayer
          </button>
        </div>
      )}
    </section>
  );
}

export function MessagesCarte({ etat }: { etat: EtatCarte }) {
  const { msgs, text, setText, error, saving, list, send, undo } = etat;
  return (
    <section
      className="flex w-full flex-col rounded-[var(--radius-card)] border border-border bg-surface shadow-xs xl:w-[380px]"
      data-card-chat
    >
      <div className="border-b border-border px-5 py-4">
        <h3 className="font-display text-lg font-semibold">Modifier par message</h3>
        <p className="text-xs text-muted">
          {saving ? (
            "Enregistrement…"
          ) : error ? (
            <span role="alert" className="text-danger">
              {error}
            </span>
          ) : (
            "Chaque changement est enregistré."
          )}
        </p>
      </div>
      <div
        ref={list}
        className="flex max-h-[460px] min-h-[200px] flex-col gap-3 overflow-y-auto px-5 py-4 text-sm leading-relaxed"
        aria-live="polite"
      >
        {msgs.length === 0 && (
          <p className="text-muted">
            Écrivez ce que vous voulez changer : couleurs, textes, infos du verso, taille du QR code, police, format.
          </p>
        )}
        {msgs.map((m, i) => (
          <div
            key={i}
            className={
              m.from === "moi"
                ? "max-w-[85%] self-end rounded-tile rounded-br-sm bg-accent px-3.5 py-2.5 text-white"
                : "max-w-[92%] rounded-tile rounded-bl-sm bg-surface-2 px-3.5 py-2.5"
            }
          >
            {m.text}
            {m.undo && (
              <button
                type="button"
                onClick={() => undo(i, m.undo!)}
                className="ml-2 inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-surface px-2 text-xs font-medium align-middle"
              >
                <Undo2 size={13} aria-hidden /> Annuler
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="space-y-2.5 border-t border-border px-5 py-4">
        <div className="flex flex-wrap gap-1.5">
          {CARD_EXAMPLES.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => setText(e)}
              className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-muted hover:text-fg"
            >
              {e}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <label htmlFor="card-msg" className="sr-only">
            Votre modification
          </label>
          <input
            id="card-msg"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Écrivez votre modification…"
            autoComplete="off"
            className="h-11 min-w-0 flex-1 rounded-btn border border-border bg-surface px-3 text-sm"
          />
          <button
            type="submit"
            className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white"
          >
            <Send size={15} aria-hidden /> Envoyer
          </button>
        </form>
      </div>
    </section>
  );
}

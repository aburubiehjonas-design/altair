"use client";
/**
 * Carte d'avis à imprimer (v0.292) : aperçu recto/verso, chat de modifications (règles, aucune IA payante),
 * formats, logo et PDF à imprimer. Chaque changement s'affiche tout de suite puis s'enregistre.
 */
import { useMemo, useRef, useState, useTransition } from "react";
import { Download, Send, Undo2 } from "lucide-react";
import { FONT_FACE_CSS, POSTER_FONTS, cssWeight } from "@/lib/typo/rules";
import {
  CARD_EXAMPLES,
  CARD_FORMATS,
  CARD_MAX_MM,
  CARD_MIN_MM,
  applyCardMessage,
  cardSheet,
  cardSize,
  hasVerso,
  layoutCard,
  reporterChangements,
  type CardDefaults,
  type CardFormat,
  type CardSide,
  type ReviewCard,
} from "@/lib/reputation/review-card";
import { saveReviewCardAction } from "./actions";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";

type Msg = { from: "moi" | "altair"; text: string; undo?: { avant: ReviewCard; apres: ReviewCard } };

export function CardFace({
  card,
  side,
  qrUrl,
  logoUrl,
  className,
}: {
  card: ReviewCard;
  side: CardSide;
  qrUrl: string | null;
  logoUrl: string | null;
  className?: string;
}) {
  const size = cardSize(card);
  const ops = useMemo(
    () => layoutCard(card, side, { bleed: 0, qrUrl, hasLogo: !!logoUrl }),
    [card, side, qrUrl, logoUrl],
  );
  return (
    <svg
      viewBox={`0 0 ${size.w} ${size.h}`}
      className={className}
      role="img"
      aria-label={side === "recto" ? "Recto de la carte d'avis" : "Verso de la carte d'avis"}
      data-card-face={side}
    >
      {ops.map((op, i) => {
        switch (op.k) {
          case "rect":
            return <rect key={i} x={op.x} y={op.y} width={op.w} height={op.h} rx={op.r ?? 0} fill={op.fill} />;
          case "line":
            return (
              <line key={i} x1={op.x1} y1={op.y1} x2={op.x2} y2={op.y2} stroke={op.color} strokeWidth={op.width} />
            );
          case "path":
            return <path key={i} d={op.d} fill={op.fill} transform={`translate(${op.x} ${op.y}) scale(${op.scale})`} />;
          case "logo":
            return logoUrl ? (
              <image
                key={i}
                href={logoUrl}
                x={op.x}
                y={op.y}
                width={op.w}
                height={op.h}
                preserveAspectRatio="xMidYMid meet"
              />
            ) : null;
          case "text":
            return (
              <text
                key={i}
                x={op.x}
                y={op.y}
                fill={op.color}
                fontSize={op.size}
                fontFamily={POSTER_FONTS[op.face.family].css}
                fontWeight={cssWeight(op.face)}
                textAnchor={op.align === "center" ? "middle" : op.align === "right" ? "end" : "start"}
                style={{ fontKerning: "none" }}
              >
                {op.text}
              </text>
            );
        }
      })}
    </svg>
  );
}

const btn =
  "inline-flex h-10 items-center gap-1.5 rounded-btn border px-3 text-sm font-medium transition-colors disabled:opacity-50";

export function CardEditor({
  establishmentId,
  initial,
  defaults,
  qrUrl,
  logoUrl,
  canManage,
}: {
  establishmentId: string;
  initial: ReviewCard;
  defaults: CardDefaults;
  qrUrl: string | null;
  logoUrl: string | null;
  canManage: boolean;
}) {
  const [card, setCard] = useState(initial);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const [bleed, setBleed] = useState(true);
  const [marks, setMarks] = useState(true);
  const [sheet, setSheet] = useState(true);
  const [sizeError, setSizeError] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  /** Carte à l'écran, dernière carte enregistrée, et enregistrements l'un après l'autre. */
  const shown = useRef(initial);
  const saved = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const save = (next: ReviewCard) => {
    setCard(next);
    shown.current = next;
    if (!canManage) return;
    start(async () => {
      const previous = queue.current;
      let done = () => {};
      queue.current = new Promise<void>((r) => (done = r));
      await previous;
      try {
        const r = await saveReviewCardAction(establishmentId, next, saved.current);
        if (!r.ok) return setError(r.message);
        setError(null);
        saved.current = next;
        // Aucun changement depuis l'envoi : la carte affichée reprend aussi ceux qu'un collègue a faits.
        if (shown.current === next) {
          saved.current = shown.current = r.card;
          setCard(r.card);
        }
      } catch (e) {
        // Coupure de réseau : la carte modifiée reste à l'écran, à renvoyer une fois le réseau revenu.
        if (estCoupureReseau(e))
          return setError(
            selonPanne(e, "Pas de connexion : ce changement n'est pas enregistré. Vérifiez le réseau, puis réessayez."),
          );
        throw e;
      } finally {
        done();
      }
    });
  };
  const send = (raw: string) => {
    const m = raw.trim();
    if (!m) return;
    const r = applyCardMessage(card, m, defaults);
    const changed = JSON.stringify(r.card) !== JSON.stringify(card);
    setMsgs((x) => [
      ...x,
      { from: "moi", text: m },
      {
        from: "altair",
        text: r.replies.join(" ") || "C'est déjà le cas.",
        ...(changed ? { undo: { avant: card, apres: r.card } } : {}),
      },
    ]);
    // Trop long : le texte reste dans la case, à raccourcir.
    setText(r.replies.some((x) => x.startsWith("Trop long")) ? raw : "");
    if (changed) save(r.card);
    setTimeout(() => list.current?.scrollTo({ top: list.current.scrollHeight }), 0);
  };
  /** Annule ce message seulement : les changements faits ensuite restent. */
  const undo = (i: number, u: { avant: ReviewCard; apres: ReviewCard }) => {
    setMsgs((x) => x.map((m, j) => (j === i ? { ...m, undo: undefined, text: `${m.text} (annulé)` } : m)));
    save(reporterChangements(card, u.apres, u.avant));
  };
  const setFormat = (f: CardFormat) =>
    save({ ...card, format: f, custom: f === "libre" ? (card.custom ?? { w: 90, h: 60 }) : card.custom });

  const size = cardSize(card);
  const verso = hasVerso(card);
  const canSheet = !!cardSheet(size);
  const pdfHref = `/reputation/lien/carte-pdf?establishmentId=${establishmentId}&fond=${bleed ? 3 : 0}&traits=${marks ? 1 : 0}&planche=${sheet && canSheet ? 1 : 0}`;
  // Aperçu : 4 px par mm, plafonné pour les grands formats.
  const scale = Math.min(4, 340 / Math.max(size.w, size.h * 0.8));

  return (
    <div className="flex flex-col gap-5 xl:flex-row xl:items-start" data-review-card>
      <style>{FONT_FACE_CSS}</style>
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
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
                    onBlur={(e) => {
                      const v = Number(e.target.value);
                      if (v === size[k]) return;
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
          <div className="flex flex-wrap justify-center gap-6">
            {(["recto", ...(verso ? ["verso"] : [])] as CardSide[]).map((side) => (
              <figure key={side} className="flex max-w-full flex-col items-center gap-2">
                <div
                  className="overflow-hidden rounded-md shadow-md ring-1 ring-border"
                  style={{ width: size.w * scale, maxWidth: "100%", aspectRatio: `${size.w} / ${size.h}` }}
                >
                  <CardFace
                    card={card}
                    side={side}
                    qrUrl={qrUrl}
                    logoUrl={card.logo ? logoUrl : null}
                    className="block h-full w-full"
                  />
                </div>
                <figcaption className="text-xs text-muted">{side === "recto" ? "Recto" : "Verso"}</figcaption>
              </figure>
            ))}
          </div>
          {!qrUrl && (
            <p className="text-center text-sm text-warning">
              Renseignez le lien d&apos;avis ci-dessus : le QR code apparaîtra sur la carte.
            </p>
          )}
        </section>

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
            Planche : pour l&apos;imprimante du bureau, recto verso bord long. Sans planche : une carte par page, avec
            fond perdu et traits de coupe pour un imprimeur.
          </p>
          <a
            href={pdfHref}
            aria-disabled={saving || !!error}
            onClick={(e) => {
              // Le PDF se fait avec la carte enregistrée : jamais une ancienne version imprimée sans le savoir.
              if (saving || error) e.preventDefault();
            }}
            className="inline-flex h-11 items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
            data-card-pdf
          >
            <Download size={16} aria-hidden /> Télécharger pour imprimer (PDF)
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
      </div>

      {canManage && (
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
                Écrivez ce que vous voulez changer : couleurs, textes, infos du verso, taille du QR code, police,
                format.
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
      )}
    </div>
  );
}

"use client";
/**
 * Carte d'avis à imprimer (v0.292) : aperçu recto/verso, chat de modifications (règles, aucune IA payante),
 * formats, logo et PDF à imprimer. Chaque changement s'affiche tout de suite puis s'enregistre.
 */
import { FONT_FACE_CSS } from "@/lib/typo/rules";
import { cardSize, hasVerso, type CardDefaults, type CardSide, type ReviewCard } from "@/lib/reputation/review-card";
import { useCarte } from "./card-editor-etat";
import { FormatCarte, ImprimerCarte, MessagesCarte } from "./card-editor-parties";
import { CardFace } from "./card-face";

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
  const etat = useCarte({ establishmentId, initial, defaults, canManage });
  const { card } = etat;
  const size = cardSize(card);
  const verso = hasVerso(card);
  // Aperçu : 4 px par mm, plafonné pour les grands formats.
  const scale = Math.min(4, 340 / Math.max(size.w, size.h * 0.8));

  return (
    <div className="flex flex-col gap-5 xl:flex-row xl:items-start" data-review-card>
      <style>{FONT_FACE_CSS}</style>
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <FormatCarte etat={etat} canManage={canManage} />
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

        <ImprimerCarte etat={etat} establishmentId={establishmentId} />
      </div>

      {canManage && <MessagesCarte etat={etat} />}
    </div>
  );
}

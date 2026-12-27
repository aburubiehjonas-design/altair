"use client";
/** Dessin d'un côté de la carte d'avis, le même que dans le PDF. */
import { useMemo } from "react";
import { POSTER_FONTS, cssWeight } from "@/lib/typo/rules";
import { cardSize, layoutCard, type CardSide, type ReviewCard } from "@/lib/reputation/review-card";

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

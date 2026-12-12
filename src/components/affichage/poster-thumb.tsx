/**
 * Vignette d'affiche (v0.277) : la vraie mise en page (`layoutPoster`) dessinée en SVG, sans JavaScript ni image.
 * Sert aux tuiles des modèles et à la liste des affiches. La photo est figurée par un cadre clair.
 * `background` (v0.313) : image du fond d'affiche, dessinée sous les textes comme sur l'affiche.
 */
import { POSTER_FONTS, cssWeight, layoutPoster, trimSize, type CustomSize, type Orientation, type PosterFields, type PosterFormat, type PosterStyle } from "@/lib/affichage/rules";

export function PosterThumb({ fields, style, format = "a4", orientation = "portrait", custom = null, photo = true, background, logo, className }: {
  fields: PosterFields; style: PosterStyle; format?: PosterFormat; orientation?: Orientation; custom?: CustomSize | null; photo?: boolean; background?: string;
  /** Adresse du logo du restaurant (v0.379) : dessiné si l'affiche le montre. */
  logo?: string | null; className?: string;
}) {
  const size = trimSize(format, orientation, custom);
  const ops = layoutPoster(fields, style, size, { bleed: 0, hasPhoto: photo, hasBackground: !!background, hasLogo: !!logo });
  return (
    <svg viewBox={`0 0 ${size.w} ${size.h}`} className={className} role="img" aria-hidden preserveAspectRatio="xMidYMid meet">
      {ops.map((op, i) => {
        switch (op.k) {
          case "rect":
            return <rect key={i} x={op.x} y={op.y} width={op.w} height={op.h} rx={op.r ?? 0} fill={op.fill} opacity={op.opacity ?? 1} />;
          case "photo":
            return <rect key={i} x={op.x} y={op.y} width={op.w} height={op.h} rx={op.r ?? 0} fill="#ffffff" opacity={0.22} />;
          case "background":
            return background ? <image key={i} href={background} x={op.x} y={op.y} width={op.w} height={op.h} preserveAspectRatio="xMidYMid slice" /> : null;
          case "qr":
            return <path key={i} d={op.d} fill={op.color} transform={`translate(${op.x} ${op.y}) scale(${op.size / op.n})`} />;
          case "logo":
            return logo ? <image key={i} href={logo} x={op.x} y={op.y} width={op.w} height={op.h} preserveAspectRatio="xMinYMid meet" /> : null;
          case "line":
            return <line key={i} x1={op.x1} y1={op.y1} x2={op.x2} y2={op.y2} stroke={op.color} strokeWidth={op.width} strokeDasharray={op.dash ? `${op.width * 1.5} ${op.width * 2.5}` : undefined} />;
          case "text":
            return (
              <text key={i} x={op.x} y={op.y} fill={op.color} fontSize={op.size} fontFamily={POSTER_FONTS[op.face.family].css} fontWeight={cssWeight(op.face)}
                textAnchor={op.align === "center" ? "middle" : op.align === "right" ? "end" : "start"}>{op.text}</text>
            );
        }
      })}
    </svg>
  );
}

import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { FEEDBACK_STATUSES } from "@/lib/feedback/rules";
import { Sky3D } from "./sky-3d";

/** Constellation de l'Aigle (positions réelles, ascension droite et déclinaison J2000 mises à plat) : Altaïr en est l'étoile principale. */
const STARS = [
  { x: 68, y: 71, r: 5.2 }, // Altaïr
  { x: 79, y: 54, r: 3 }, // Tarazed
  { x: 57, y: 96, r: 2.6 }, // Alshain
  { x: 17, y: 168, r: 2.2 }, // thêta
  { x: 64, y: 150, r: 2.2 }, // êta
  { x: 131, y: 129, r: 2.6 }, // delta
  { x: 182, y: 21, r: 2.8 }, // dzêta
  { x: 196, y: 9, r: 1.8 }, // epsilon
  { x: 179, y: 209, r: 2.6 }, // lambda
] as const;
const LINES = "M196 9 182 21 79 54 68 71 57 96 17 168 64 150 131 129 182 21M131 129 179 209";
/** Étoiles du fond [x %, y %, taille px] : places fixes, même dessin côté serveur et côté navigateur. */
const DUST = [
  [3, 14, 2],
  [7, 78, 1.5],
  [11, 30, 1.5],
  [15, 90, 2],
  [18, 9, 2.5],
  [23, 72, 1.5],
  [27, 20, 1.5],
  [31, 86, 2.5],
  [35, 7, 1.5],
  [38, 76, 1.5],
  [42, 24, 2],
  [46, 92, 1.5],
  [49, 11, 1.5],
  [52, 58, 2],
  [55, 36, 3],
  [58, 80, 1.5],
  [60, 16, 2],
  [63, 49, 1.5],
  [66, 88, 2],
  [68, 27, 1.5],
  [71, 63, 2.5],
  [74, 8, 1.5],
  [77, 42, 1.5],
  [80, 82, 2],
  [83, 20, 1.5],
  [86, 57, 1.5],
  [89, 91, 2],
  [91, 33, 2.5],
  [94, 70, 1.5],
  [97, 12, 2],
  [98, 48, 1.5],
  [44, 50, 1.5],
] as const;

/** Bandeau de nuit : fond marine, étoiles et constellation de l'Aigle. Décor seulement, masqué aux lecteurs d'écran.
    En trois dimensions quand l'appareil le permet (`sky-3d.tsx`) ; sinon ce dessin fixe.
    « grand » : bandeau d'accueil, constellation dans la partie visible au-dessus du formulaire. Sinon, aucune étoile sous le texte. */
export function Sky({
  children,
  className,
  grand,
  arrive,
  fixe,
}: {
  children: ReactNode;
  className?: string;
  grand?: boolean;
  /** Juste après un envoi : le voyage dans les étoiles ralentit jusqu'à l'arrêt. */
  arrive?: boolean;
  /** Dessin fixe, sans calcul en trois dimensions : page ouverte souvent, où la réponse prime. */
  fixe?: boolean;
}) {
  const dust = DUST.filter(([x, y]) => (grand ? !(x < 56 && y > 25 && y < 66) : x > 66 || y < 9 || y > 92));
  return (
    <div
      className={cn(
        "ink relative isolate overflow-hidden rounded-sheet bg-linear-to-br from-night-2 via-night-3 to-navy-2 px-5 py-7 sm:px-9 sm:py-10",
        className,
      )}
      data-sky
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        {!fixe && <Sky3D grand={grand} arrive={arrive} />}
        <div className="sky-flat absolute inset-0">
          {grand && <span className="sky-glow absolute inset-0" />}
          {grand && <span className="sky-shoot absolute left-[38%] top-[12%] h-px w-24 opacity-0" />}
          {dust.map(([x, y, size], i) => (
            <span
              key={i}
              className={cn("star-twinkle absolute rounded-full bg-white/80", !grand && "hidden sm:block")}
              style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, animationDelay: `${(i * 7) % 45}00ms` }}
            />
          ))}
          <svg
            viewBox="0 0 212 220"
            className={cn(
              "absolute",
              grand
                ? "right-2 top-4 h-28 sm:right-10 sm:top-6 sm:h-56"
                : "right-8 top-1/2 hidden h-[88%] max-h-72 -translate-y-1/2 sm:block",
            )}
          >
            <path
              d={LINES}
              fill="none"
              stroke="white"
              strokeOpacity="0.28"
              strokeWidth="0.9"
              className="sky-line"
              style={{ "--len": 720 } as React.CSSProperties}
            />
            <circle cx={STARS[0].x} cy={STARS[0].y} r="15" fill="white" fillOpacity="0.09" className="star-twinkle" />
            {STARS.map((s, i) => (
              <circle
                key={i}
                cx={s.x}
                cy={s.y}
                r={s.r}
                fill="white"
                className="star-in"
                style={{ animationDelay: `${i * 90}ms` }}
              />
            ))}
          </svg>
        </div>
      </div>
      {children}
    </div>
  );
}

const PATH = FEEDBACK_STATUSES.filter((s) => s.code !== "pas_maintenant");

/** Le chemin d'une demande, d'étoile en étoile : les étapes passées sont allumées. */
export function StarPath({ status }: { status: string }) {
  const at = PATH.findIndex((s) => s.code === status);
  if (at < 0) return null;
  return (
    <ol className="grid max-w-xl grid-cols-5" aria-label="Avancement" data-star-path={status}>
      {PATH.map((s, i) => (
        <li
          key={s.code}
          aria-current={i === at ? "step" : undefined}
          className="relative flex flex-col items-center gap-2"
        >
          {i > 0 && (
            <span
              aria-hidden
              className={cn("absolute right-1/2 top-3.5 h-px w-full", i <= at ? "bg-white/70" : "bg-white/20")}
            />
          )}
          <span aria-hidden className="relative grid h-7 w-7 place-items-center">
            {i === at && <span className="star-twinkle absolute inset-0 rounded-full bg-white/20" />}
            <span
              className={cn(
                "relative rounded-full",
                i === at ? "star-in h-3.5 w-3.5 bg-white" : i < at ? "h-2.5 w-2.5 bg-white" : "h-2.5 w-2.5 bg-navy-3",
              )}
            />
          </span>
          <span className={cn("text-center text-xs", i === at ? "font-semibold text-fg" : "text-muted")}>
            {s.label}
            {i < at && <span className="sr-only"> (étape passée)</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

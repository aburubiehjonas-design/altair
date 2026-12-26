import { SiteLink as Link } from "@/components/site/link";
import { ChevronDown } from "lucide-react";
import { Img } from "@/components/ui/img";
import { MODULES } from "@/lib/site/catalog";
import { SiteIcon } from "./icons";
import { frShown } from "@/lib/site/typo";

/** Scènes du site public : grandes compositions animées, rendues côté serveur (le mouvement est en CSS). */

/** Les modules en service, sous l'accroche de l'accueil. Les « Bientôt » sont plus bas, avec leur explication. */
export function EcosystemOrbit() {
  const live = MODULES.map((m) => ({
    name: m.name,
    color: m.color,
    icon: m.icon,
    href: `/decouvrir/modules/${m.slug}`,
  }));
  return (
    <div className="relative mx-auto mt-14 max-w-5xl">
      <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
        {live.map((m, i) => (
          <Link
            key={m.name}
            href={m.href}
            className="st-chip st-glass st-bob transition-transform hover:scale-105"
            style={{ "--c": m.color, "--d": `${i * -1.1}s` } as React.CSSProperties}
            data-reveal="scale"
          >
            <b>
              <SiteIcon name={m.icon} className="h-3.5 w-3.5" />
            </b>
            {m.name}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Centre de contrôle : des établissements (fictifs) reliés au cœur ALTAIR. Aucun nombre annoncé. */
export function ControlCenter() {
  // Noms posés du côté opposé au centre : un trait ne traverse jamais un mot.
  const nodes = [
    { x: 120, y: 90, n: "Brasserie", s: "HACCP du jour fait" },
    { x: 500, y: 52, n: "Bistrot", s: "Planning publié" },
    { x: 880, y: 90, n: "Café", s: "Commande envoyée" },
    { x: 80, y: 300, n: "Comptoir", s: "Inventaire en cours" },
    { x: 920, y: 300, n: "Trattoria", s: "2 relevés à faire" },
    { x: 150, y: 500, n: "Rooftop", s: "Livraison contrôlée" },
    { x: 500, y: 548, n: "Table d'hôtes", s: "Équipe au complet" },
    { x: 850, y: 500, n: "Cantine", s: "Avis traités" },
  ];
  return (
    <div className="relative mx-auto max-w-5xl" data-reveal="scale">
      <svg
        viewBox="0 -6 1000 624"
        className="hidden h-auto w-full sm:block"
        role="img"
        aria-label="Schéma : plusieurs établissements reliés à ALTAIR, chacun avec l'état de ses modules"
      >
        <defs>
          <radialGradient id="cc-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#3a70d6" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#3a70d6" stopOpacity="0" />
          </radialGradient>
          {/* Repère du dessin, pas de la ligne : un dégradé calé sur une ligne droite n'est pas dessiné (4 liens sur 8 manquaient). */}
          <linearGradient id="cc-line" gradientUnits="userSpaceOnUse" x1="80" y1="0" x2="920" y2="0">
            <stop offset="0%" stopColor="#ff8f8a" />
            <stop offset="100%" stopColor="#9cc8ff" />
          </linearGradient>
        </defs>
        <circle cx="500" cy="300" r="190" fill="url(#cc-core)" opacity="0.5" />
        {[110, 160, 215].map((r) => (
          <circle key={r} cx="500" cy="300" r={r} fill="none" stroke="rgb(255 255 255 / 0.08)" />
        ))}
        {nodes.map((n, i) => (
          <line
            key={i}
            x1="500"
            y1="300"
            x2={n.x}
            y2={n.y}
            stroke="url(#cc-line)"
            strokeWidth="1.5"
            className="st-flow"
            style={{ animationDelay: `${i * -0.4}s` }}
            opacity="0.75"
          />
        ))}
        <circle cx="500" cy="300" r="62" fill="#0c3974" stroke="rgb(255 255 255 / 0.35)" />
        <circle cx="500" cy="300" r="62" fill="none" stroke="#9cc8ff" className="st-node st-pulse" />
        <image href="/brand/altair-mark.svg" x="462" y="264" width="76" height="72" />
        {nodes.map((n, i) => (
          <g key={n.n}>
            <circle cx={n.x} cy={n.y} r="9" fill="#fff" />
            <circle
              cx={n.x}
              cy={n.y}
              r="9"
              fill="none"
              stroke="#fff"
              className="st-node st-pulse"
              style={{ animationDelay: `${i * 0.35}s` }}
            />
            <text
              x={n.x}
              y={n.y + (n.y < 300 ? -42 : n.y > 300 ? 36 : -22)}
              textAnchor="middle"
              fill="#f8f5ec"
              style={{ font: "600 19px var(--font-display)" }}
            >
              {n.n}
            </text>
            <text
              x={n.x}
              y={n.y + (n.y < 300 ? -20 : n.y > 300 ? 58 : 34)}
              textAnchor="middle"
              fill="#b9c3d8"
              style={{ font: "400 14px var(--font-sans)" }}
            >
              {n.s}
            </text>
          </g>
        ))}
      </svg>
      {/* Téléphone : le même schéma, en liste lisible. */}
      <div className="sm:hidden">
        <div
          className="relative mx-auto grid h-24 w-24 place-items-center rounded-full border border-white/30"
          style={{ background: "var(--mod-pilotage)" }}
        >
          <span aria-hidden className="st-pulse absolute inset-0 rounded-full border border-sky-light" />
          <Img src="/brand/altair-mark.svg" alt="ALTAIR" width={58} height={55} />
        </div>
        <div aria-hidden className="mx-auto h-8 w-px bg-gradient-to-b from-sky-light to-transparent" />
        <ul className="grid grid-cols-2 gap-2.5 text-left">
          {nodes.map((n, i) => (
            <li key={n.n} className="st-glass rounded-2xl p-3.5">
              <p className="flex items-center gap-2 font-display text-sm font-semibold">
                <span className="relative grid h-2.5 w-2.5 place-items-center">
                  <span
                    aria-hidden
                    className="st-pulse absolute inset-0 rounded-full bg-white"
                    style={{ animationDelay: `${i * 0.35}s` }}
                  />
                  <span className="h-2 w-2 rounded-full bg-white" />
                </span>
                {n.n}
              </p>
              <p className="mt-1 text-xs text-white/60">{n.s}</p>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-3 text-center text-xs text-white/45">Illustration avec des établissements fictifs.</p>
    </div>
  );
}

/** Questions fréquentes : <details> natifs (clavier et lecteurs d'écran sans script). */
export function FaqList({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="mx-auto max-w-3xl divide-y divide-border rounded-sheet border border-border bg-surface shadow-xs">
      {items.map((f) => (
        <details key={f.q} className="group px-6 py-1 sm:px-8">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-display text-lg font-semibold tracking-[-0.01em] [&::-webkit-details-marker]:hidden">
            {frShown(f.q)}
            <ChevronDown
              className="h-5 w-5 shrink-0 text-muted transition-transform duration-300 group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <p className="pb-6 text-body leading-relaxed text-muted">{frShown(f.a)}</p>
        </details>
      ))}
    </div>
  );
}

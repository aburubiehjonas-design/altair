"use client";
import { Img } from "@/components/ui/img";
import { SiteLink as Link } from "@/components/site/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";
import { ROLES, type RoleGroup } from "@/lib/site/roles";
import type { ExplorerModule, RoleModule } from "@/lib/site/explorer-data";
import { phoneVariant, shotSrcSet } from "@/lib/site/shots";
import { SiteIcon } from "./icons";
import { frShown } from "@/lib/site/typo";

/** Défilement automatique : grand écran, souris, et animations acceptées. */
const AUTO_OK = "(min-width: 1024px) and (hover: hover) and (prefers-reduced-motion: no-preference)";

/**
 * Explorateur de l'écosystème (accueil) : un onglet par module en service, la capture réelle change avec lui.
 * Défilement automatique doux, arrêté dès que le visiteur survole, touche ou choisit un onglet.
 */
export function ModuleExplorer({ modules: MODULES }: { modules: readonly ExplorerModule[] }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const count = MODULES.length;
  // Une capture n'est demandée qu'au premier regard sur son onglet (survol, doigt posé, clavier) : au téléphone, l'accueil
  // téléchargeait les sept d'un coup, soit les deux tiers de ses images pour rien.
  const [vus, setVus] = useState<readonly number[]>([0]);
  const voir = (k: number) => setVus((v) => (v.includes(k) ? v : [...v, k]));
  useEffect(() => {
    // Au doigt, jamais : chaque module a sa hauteur, et la page bougeait sous les yeux du lecteur toutes les 5 secondes.
    if (!auto || !window.matchMedia(AUTO_OK).matches) return;
    const suivant = (i + 1) % count;
    const avance = setTimeout(() => voir(suivant), 2000);
    const t = setTimeout(() => setI(suivant), 5200);
    return () => {
      clearTimeout(avance);
      clearTimeout(t);
    };
  }, [auto, count, i]);
  const m = MODULES[i] ?? MODULES[0]!;
  return (
    <div onPointerEnter={() => setAuto(false)} onFocusCapture={() => setAuto(false)}>
      <div
        role="tablist"
        aria-label="Modules ALTAIR"
        className="mx-auto flex max-w-full flex-wrap justify-center gap-1.5 rounded-3xl border border-border bg-surface p-1.5 shadow-xs xl:w-fit xl:flex-nowrap xl:overflow-x-auto xl:rounded-full"
      >
        {MODULES.map((mod, k) => (
          <button
            key={mod.slug}
            id={`explorer-tab-${mod.slug}`}
            type="button"
            role="tab"
            aria-selected={k === i}
            aria-controls="explorer-panel"
            // Audit ChatGPT WEB-05 : un seul onglet dans l'ordre de tabulation, flèches / Début / Fin pour changer.
            tabIndex={k === i ? 0 : -1}
            onKeyDown={(e) => {
              const n = MODULES.length;
              const to =
                e.key === "ArrowRight"
                  ? (k + 1) % n
                  : e.key === "ArrowLeft"
                    ? (k - 1 + n) % n
                    : e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? n - 1
                        : null;
              if (to === null) return;
              e.preventDefault();
              voir(to);
              setI(to);
              setAuto(false);
              document.getElementById(`explorer-tab-${MODULES[to]!.slug}`)?.focus();
            }}
            onPointerEnter={() => voir(k)}
            onPointerDown={() => voir(k)}
            onClick={() => {
              voir(k);
              setI(k);
              setAuto(false);
            }}
            className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-all duration-300 ${k === i ? "text-white shadow-pop" : "text-muted hover:text-fg"}`}
            style={k === i ? { background: mod.color } : undefined}
          >
            <SiteIcon name={mod.icon} className="h-4 w-4" />
            {mod.name}
          </button>
        ))}
      </div>
      <div
        id="explorer-panel"
        role="tabpanel"
        aria-labelledby={`explorer-tab-${m.slug}`}
        className="mt-10 grid items-center gap-10 lg:grid-cols-[1fr_1.55fr]"
      >
        <div key={m.slug} className="st-tab-in">
          <p className="font-display text-sm font-semibold uppercase tracking-[0.14em]" style={{ color: m.color }}>
            {m.name}
          </p>
          <h3 className="st-h3 mt-3 !text-[clamp(1.7rem,3vw,2.5rem)]">{m.tagline}</h3>
          <p className="mt-4 text-base leading-relaxed text-muted">{m.intro}</p>
          <ul className="mt-6 space-y-2.5">
            {m.features.slice(0, 4).map((f) => (
              <li key={f.title} className="flex gap-3 text-sm">
                <span
                  className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-white"
                  style={{ background: m.color }}
                >
                  <Check className="h-3 w-3" aria-hidden />
                </span>
                <span>
                  <b className="font-semibold">{f.title}.</b> <span className="text-muted">{frShown(f.text)}</span>
                </span>
              </li>
            ))}
          </ul>
          <Link href={`/decouvrir/modules/${m.slug}`} className="st-link mt-7">
            Découvrir {m.name}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        <div className="relative">
          <div
            aria-hidden
            className="absolute -inset-6 -z-10 rounded-4xl opacity-70 blur-3xl"
            style={{ background: m.soft }}
          />
          {/* Téléphone : la page captée sur téléphone, lisible ; la capture d'ordinateur y tombait à 340 px de large. */}
          <div className="st-coupe sm:hidden">
            <figure className="st-phone mx-auto w-[68%] max-w-[280px]">
<<<<<<< HEAD
              <div className="grid aspect-[560/1212]" style={{ background: m.soft }}>
=======
              <div className="grid" style={{ background: m.soft, aspectRatio: "560 / 1212" }}>
>>>>>>> origin/main
                {MODULES.map((mod, k) => {
                  if (!vus.includes(k)) return null;
                  const src = phoneVariant(mod.shots.desktop.src) ?? mod.shots.desktop.src;
                  return (
                    <Img
                      key={mod.slug}
                      src={src}
                      srcSet={shotSrcSet(src)}
                      sizes="280px"
                      alt={k === i ? mod.shots.desktop.alt : ""}
                      aria-hidden={k !== i}
                      width={560}
                      height={1212}
                      loading="lazy"
                      decoding="async"
                      className={`[grid-area:1/1] transition-opacity duration-500 ${k === i ? "opacity-100" : "opacity-0"}`}
                    />
                  );
                })}
              </div>
            </figure>
          </div>
          <figure className="st-browser hidden sm:block">
            <div className="st-browser-bar" aria-hidden>
              <i />
              <i />
              <i />
              <span>altair.paris</span>
            </div>
            {/* Les captures déjà vues restent empilées : le changement d'onglet est un fondu, sans image blanche. */}
            <div className="relative aspect-[16/10]" style={{ background: m.soft }}>
              {MODULES.map(
                (mod, k) =>
                  vus.includes(k) && (
                    <Img
                      key={mod.slug}
                      src={mod.shots.desktop.src}
                      srcSet={shotSrcSet(mod.shots.desktop.src)}
                      sizes="(max-width: 1024px) 94vw, 55vw"
                      alt={k === i ? mod.shots.desktop.alt : ""}
                      aria-hidden={k !== i}
                      width={1600}
                      height={1000}
                      loading="lazy"
                      decoding="async"
                      className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-700 ${k === i ? "opacity-100" : "opacity-0"}`}
                    />
                  ),
              )}
            </div>
          </figure>
        </div>
      </div>
    </div>
  );
}

const GROUPS: RoleGroup[] = ["Direction", "Salle et cuisine", "Gestion", "Groupe"];

/**
 * « Quel est votre métier ? » : la présentation s'adapte au métier choisi, avec les seules fonctions en service.
 * `ecrans` : la capture de chaque métier, dessinée par la page (composants serveur, rien de plus à télécharger en script).
 */
export function RoleExplorer({
  compact = false,
  modules,
  ecrans,
}: {
  compact?: boolean;
  modules: readonly RoleModule[];
  ecrans?: Record<string, ReactNode>;
}) {
  const moduleBySlug = (slug: string) => modules.find((m) => m.slug === slug);
  const [id, setId] = useState("patron");
  const [choisi, setChoisi] = useState(false);
  const fiche = useRef<HTMLDivElement>(null);
  // Au téléphone, la fiche est sous la liste des métiers : on y descend, sinon le choix semblait ne rien faire.
  const choisir = (metier: string) => {
    setId(metier);
    setChoisi(true);
    if (window.matchMedia("(max-width: 1023px)").matches)
      requestAnimationFrame(() =>
        fiche.current?.scrollIntoView({
          block: "start",
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        }),
      );
  };
  const role = ROLES.find((r) => r.id === id) ?? ROLES[0]!;
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_1.3fr] lg:items-start">
      <div className={`space-y-5 ${ecrans ? "lg:sticky lg:top-24" : ""}`}>
        {GROUPS.map((g) => (
          <fieldset key={g}>
            <legend className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">{g}</legend>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {ROLES.filter((r) => r.group === g).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={r.id === id}
                  onClick={() => choisir(r.id)}
                  className={`h-10 rounded-full border px-4 text-sm font-medium transition-all duration-200 ${r.id === id ? "border-accent bg-accent text-white shadow-accent" : "border-border bg-surface hover:-translate-y-0.5 hover:border-border-strong"}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <div>
        {/* Annonce courte pour un lecteur d'écran : la fiche est remplacée en entier, elle n'était jamais lue. */}
        <p className="sr-only" role="status">
          {choisi && `${role.label} : ${role.headline}`}
        </p>
        <div ref={fiche} key={role.id} className="st-tab-in st-card st-spot scroll-mt-24 p-6 sm:p-9">
          <p className="st-eyebrow">{role.label}</p>
          <p className="st-h3 mt-3 font-display">{role.headline}</p>
          <ul className="mt-7 space-y-4">
            {role.day.map((d, k) => {
              const mod = moduleBySlug(d.module)!;
              return (
                <li key={k} className="flex gap-4">
                  <span
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl"
                    style={{ background: mod.soft, color: mod.color }}
                  >
                    <SiteIcon name={mod.icon} className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.1em]" style={{ color: mod.color }}>
                      {mod.name}
                    </p>
                    <p className="mt-0.5 text-body leading-relaxed">{d.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          {compact && (
            <Link href="/decouvrir/metiers" className="st-link mt-8">
              Tous les métiers
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          )}
        </div>
        {ecrans?.[role.id] && (
          <div key={`ecran-${role.id}`} className="st-tab-in mt-8">
            {ecrans[role.id]}
          </div>
        )}
      </div>
    </div>
  );
}

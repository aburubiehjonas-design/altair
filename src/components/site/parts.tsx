import { offerShown } from "@/lib/billing/switch";
import { Img } from "@/components/ui/img";
import { SiteLink as Link } from "@/components/site/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { Shot } from "@/lib/site/catalog";
import { monthQuote, priceLabel } from "@/lib/billing/pricing";
import { PAGES } from "@/lib/site/nav-links";
import { frNode } from "@/lib/site/typo";
import { phoneVariant, shotSizes, shotSrcSet } from "@/lib/site/shots";

/** Briques du site public : cadres d'appareils (captures réelles), en-têtes de section, appel final. */

const VIDE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
/**
 * Une capture chargée tout de suite l'est même cachée (`display: none`) : le téléphone téléchargeait d'abord celle de
 * l'ordinateur. Sur les écrans `horsDe`, une image vide la remplace.
 */
function SelonEcran({ horsDe, children }: { horsDe?: string; children: ReactNode }) {
  if (!horsDe) return children;
  return (
    <picture className="contents">
      <source media={horsDe} srcSet={VIDE} />
      {children}
    </picture>
  );
}

/**
 * `eager` : capture chargée tout de suite (haut de page). `priority` (par défaut = `eager`) : demandée en priorité
 * haute, avant la police et la feuille de style. v0.686 : l'accueil la retire, sa capture étant sous le titre (élément le
 * plus grand de l'écran) et hors de l'écran du téléphone ; elle reste prioritaire sur les pages module, où c'est elle.
 */
export function Browser({
  shot,
  eager = false,
  priority = eager,
  className = "",
  horsDe,
}: {
  shot: Shot;
  eager?: boolean;
  priority?: boolean;
  className?: string;
  /** Écrans où la capture est cachée : une image vide y prend sa place, rien n'est téléchargé pour rien. */
  horsDe?: string;
}) {
  return (
    <figure className={`st-browser ${className}`}>
      <div className="st-browser-bar" aria-hidden>
        <i />
        <i />
        <i />
        <span>altair.paris</span>
      </div>
      <SelonEcran horsDe={horsDe}>
        <Img
          src={shot.src}
          srcSet={shotSrcSet(shot.src)}
          sizes={shotSizes(`(max-width: 640px) 86vw, (max-width: 1120px) 94vw, ${eager ? 1080 : 900}px`, eager)}
          alt={shot.alt}
          width={1600}
          height={1000}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager && priority ? "high" : undefined}
          decoding="async"
        />
      </SelonEcran>
    </figure>
  );
}
export function Tablet({ shot, className = "" }: { shot: Shot; className?: string }) {
  return (
    <figure className={`st-tablet ${className}`}>
      <div>
        <Img
          src={shot.src}
          srcSet={shotSrcSet(shot.src)}
          sizes={shotSizes("(max-width: 1120px) 36vw, 400px")}
          alt={shot.alt}
          width={1200}
          height={900}
          loading="lazy"
          decoding="async"
        />
      </div>
    </figure>
  );
}
/** Capture de téléphone. `sizes` : sa largeur réelle, sinon le navigateur prend un fichier trop petit et l'image est floue. */
export function Phone({
  shot,
  className = "",
  sizes = "(max-width: 1120px) 24vw, 260px",
  eager = false,
  horsDe,
}: {
  shot: Shot;
  className?: string;
  sizes?: string;
  eager?: boolean;
  horsDe?: string;
}) {
  return (
    <figure className={`st-phone ${className}`}>
      <div>
        <SelonEcran horsDe={horsDe}>
          <Img
            src={shot.src}
            srcSet={shotSrcSet(shot.src)}
            sizes={shotSizes(sizes, eager)}
            alt={shot.alt}
            width={560}
            height={1212}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : undefined}
            decoding="async"
          />
        </SelonEcran>
      </div>
    </figure>
  );
}

/**
 * Capture d'ordinateur qui laisse la place, sur téléphone, à la même page capturée sur téléphone (fichier « -m » voisin
 * du « -d »), sinon illisible une fois réduite à 360 px. Sans capture téléphone connue, la capture d'ordinateur reste.
 */
export function AdaptiveShot({ shot, eager = false }: { shot: Shot; eager?: boolean }) {
  const phoneSrc = phoneVariant(shot.src);
  if (!phoneSrc) return <Browser shot={shot} eager={eager} />;
  return (
    <>
      <Browser shot={shot} eager={eager} className="hidden sm:block" horsDe={eager ? "(width < 40rem)" : undefined} />
      <Phone
        shot={{ src: phoneSrc, alt: shot.alt }}
        className="mx-auto w-[68%] max-w-[280px] sm:hidden"
        sizes="280px"
        eager={eager}
        horsDe={eager ? "(width >= 40rem)" : undefined}
      />
    </>
  );
}

/** Les trois supports ensemble : ordinateur au centre, tablette et téléphone en avant-plan. */
export function DeviceTrio({
  desktop,
  tablet,
  phone,
  eager = false,
  priority = eager,
}: {
  desktop: Shot;
  tablet?: Shot;
  phone: Shot;
  eager?: boolean;
  priority?: boolean;
}) {
  return (
    <div className="st-stage relative mx-auto max-w-[1080px]" data-progress>
      <div className="st-stage-inner relative">
        <Browser shot={desktop} eager={eager} priority={priority} />
        {tablet && (
          <div className="st-float-a absolute -bottom-10 -left-3 hidden w-[36%] sm:block xl:-left-14">
            <Tablet shot={tablet} />
          </div>
        )}
        <div className="st-float-b absolute -bottom-8 right-1 w-[24%] min-w-[104px] sm:-bottom-14 sm:right-2 sm:w-[19%] xl:-right-8">
          <Phone shot={phone} />
        </div>
      </div>
    </div>
  );
}

export function Captured() {
  return (
    <p className="mt-4 px-5 text-center text-xs text-muted">
      Captures réelles de l&apos;application, avec des données de démonstration fictives.
    </p>
  );
}

export function SectionHead({
  eyebrow,
  title,
  lead,
  center = true,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
  center?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={center ? "mx-auto max-w-3xl text-center" : "max-w-3xl"}>
      <p className="st-eyebrow" data-reveal>
        {eyebrow}
      </p>
      <h2 className="st-h2 mt-4" data-reveal style={{ "--d": "80ms" } as React.CSSProperties}>
        {frNode(title)}
      </h2>
      {lead && (
        <p className="st-lead mt-5" data-reveal style={{ "--d": "160ms" } as React.CSSProperties}>
          {frNode(lead)}
        </p>
      )}
      {children}
    </div>
  );
}

/** En-tête des pages intérieures : bandeau « nuit », grand titre, sous-titre. */
export function PageHero({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  lead: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="ink st-night pb-20 pt-36 sm:pb-28 sm:pt-44">
      <div aria-hidden className="st-aurora" />
      <div aria-hidden className="st-stars" />
      <div aria-hidden className="st-gridlines" />
      <div className="st-wrap text-center">
        <p className="st-eyebrow" data-reveal>
          {eyebrow}
        </p>
        <h1
          className="st-display mx-auto mt-5 max-w-5xl !text-[clamp(min(10vw,2.4rem),6.4vw,5rem)]"
          data-reveal
          style={{ "--d": "80ms" } as React.CSSProperties}
        >
          {frNode(title)}
        </h1>
        <p className="st-lead mx-auto mt-6 max-w-2xl" data-reveal style={{ "--d": "160ms" } as React.CSSProperties}>
          {frNode(lead)}
        </p>
        {children && (
          <div
            className="mt-9 flex flex-wrap justify-center gap-3"
            data-reveal
            style={{ "--d": "240ms" } as React.CSSProperties}
          >
            {children}
          </div>
        )}
      </div>
    </section>
  );
}

/** `second` : page Démonstration, où le deuxième bouton menait à la page elle-même (tour 48). */
export function FinalCta({
  signupOpen,
  second,
  prix = true,
}: {
  signupOpen: boolean;
  second?: { href: string; label: string };
  prix?: boolean;
}) {
  return (
    <section className="st-wrap st-ecran py-20 sm:py-28">
      <div
        className="ink st-night st-spot rounded-4xl px-6 py-16 text-center shadow-float sm:px-12 sm:py-24"
        data-reveal="scale"
      >
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <h2 className="st-h2 mx-auto max-w-3xl">
          Le futur de la restauration <span className="st-grad">commence ici.</span>
        </h2>
        <p className="st-lead mx-auto mt-5 max-w-xl">
          Créez votre compte, choisissez vos modules et commencez aujourd&apos;hui.{" "}
          {offerShown()
            ? "L'essai est gratuit et sans carte bancaire."
            : "Ouvert à tous les restaurants, sans paiement."}
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
            {signupOpen ? "Créer mon compte" : "Se connecter"}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
          <Link href={second?.href ?? "/decouvrir/demonstration"} className="st-btn st-btn-white">
            {second?.label ?? "Découvrir la démonstration"}
          </Link>
        </div>
        {/* « L'essai est gratuit » ne va jamais sans la suite : le prix n'était dit que sur l'accueil et la FAQ (tour 52). */}
        {prix && offerShown() && (
          <>
            <p className="mx-auto mt-8 max-w-xl text-body leading-relaxed text-muted" data-prix-final>
              {frNode(
                `Après la période gratuite : ${priceLabel(monthQuote().ht)} HT par mois et par restaurant, tous les modules compris, avec un engagement d'un an.`,
              )}
            </p>
            {!second && (
              <Link href={PAGES.tarifs.href} className="st-link mt-2">
                Voir les tarifs
              </Link>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export const delay = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

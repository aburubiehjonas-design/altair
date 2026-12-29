import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import Link from "next/link";
import { logged } from "@/lib/fallback";
import { Check, ChevronDown } from "lucide-react";
import { AltairWordmark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";
import { LEGAL_VERSION_LABEL } from "@/lib/site/legal";
import { fr, frNode } from "@/lib/site/typo";

type WithChildren = { children?: ReactNode; id?: string };

const textOf = (n: ReactNode): string =>
  Children.toArray(n)
    .map((c) =>
      typeof c === "string" || typeof c === "number"
        ? String(c)
        : isValidElement<WithChildren>(c)
          ? textOf(c.props.children)
          : "",
    )
    .join("");

/** Donne une ancre à chaque article (section qui commence par un h2) et en tire le sommaire. */
export function legalOutline(children: ReactNode) {
  const outline: { id: string; title: string }[] = [];
  const body = Children.map(children, (c) => {
    if (!isValidElement<WithChildren>(c) || c.type !== "section") return c;
    const h2 = Children.toArray(c.props.children).find(
      (x): x is ReactElement<WithChildren> => isValidElement(x) && x.type === "h2",
    );
    if (!h2) return c;
    const id = c.props.id ?? `article-${outline.length + 1}`;
    outline.push({ id, title: textOf(h2.props.children) });
    return cloneElement(c, { id });
  });
  return { outline, body };
}

/** Lien isolé : assez haut pour le doigt (44 px sur écran tactile). */
const FOOT_LINK = "inline-flex min-h-6 items-center hover:text-fg pointer-coarse:min-h-11";

/** À partir de combien d'articles un sommaire aide à se repérer. */
const SUMMARY_FROM = 5;

/** Mise en page des textes juridiques publics (mentions légales, CGU, confidentialité, sous-traitance), avec leur date de version. */
export async function LegalPage({
  title,
  dated = true,
  sheet = true,
  essentials,
  children,
}: {
  title: string;
  /** Faux pour une page d'aide : la date de version des textes juridiques n'y dit rien d'utile. */
  dated?: boolean;
  /** Faux quand le contenu est déjà en cartes : un cadre dans un cadre serrait le texte au téléphone (tour 235). */
  sheet?: boolean;
  /** L'essentiel en quelques phrases, tiré du texte lui-même : une aide à la lecture, sans valeur juridique propre. */
  essentials?: readonly string[];
  children: ReactNode;
}) {
  // Dans une application des stores, aucun lien de création de compte (règle Apple 3.1.1, refus du 16/12/2026).
  const inStoreApp = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  // Personne connectée, venue de Mon compte › Confidentialité : « Retour à la connexion » laissait croire à une déconnexion.
  const { currentSession } = await import("@/lib/auth/session");
  const session = await currentSession().catch(logged("textes juridiques", null));
  const account = !!session && !session.tablet;
  const home = account ? "/profil" : inStoreApp ? "/login" : "/decouvrir";
  const { outline, body } = legalOutline(frNode(children, fr));
  return (
    <main className="texte-courant mx-auto max-w-3xl px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3" data-legal-header>
        <Link href={home} className="inline-flex min-h-11 items-center">
          <AltairWordmark />
        </Link>
        <Link href={home} className={`text-sm ${FOOT_LINK}`}>
          {account ? "Retour à Mon compte" : inStoreApp ? "Retour à la connexion" : "Retour au site"}
        </Link>
      </div>
      <h1 className={`text-2xl font-semibold text-fg ${dated ? "mb-1" : "mb-6"}`}>{title}</h1>
      {dated && (
        <p className="mb-6 text-xs text-muted" data-legal-version>
          Version du {LEGAL_VERSION_LABEL}
        </p>
      )}
      <div className={sheet ? "rounded-xl border border-border bg-surface p-5 sm:p-8" : undefined} data-legal-sheet>
        {essentials && (
          <section className="mb-6 rounded-lg bg-surface-2 p-4" aria-labelledby="essentiel" data-legal-essentials>
            <h2 id="essentiel" className="mb-2 text-base font-semibold text-fg">
              L&apos;essentiel
            </h2>
            <ul className="space-y-2 text-sm text-fg">
              {essentials.map((e) => (
                <li key={e} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                  <span>{fr(e)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">Ce résumé aide à lire. Seul le texte complet ci-dessous compte.</p>
          </section>
        )}
        {outline.length >= SUMMARY_FROM && (
          <details className="group mb-8 rounded-lg border border-border px-4 py-2" data-legal-summary>
            <summary className="flex min-h-11 cursor-pointer items-center justify-between text-sm font-semibold text-fg">
              Sommaire ({outline.length} articles)
              <ChevronDown className="h-4 w-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <ul className="grid gap-x-6 pb-2 sm:grid-cols-2">
              {outline.map((o) => (
                <li key={o.id}>
                  <a
                    href={`#${o.id}`}
                    className="inline-flex min-h-8 items-center text-sm text-accent hover:underline pointer-coarse:min-h-11"
                  >
                    {o.title}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="space-y-7 text-base leading-relaxed text-fg [&_h2]:mb-2 [&_h2]:text-lg [&_section]:scroll-mt-6 [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-fg [&_:is(p,ul)+:is(p,ul)]:mt-3">
          {body}
        </div>
      </div>
      <p className="mt-10 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted">
        <Link href="/mentions-legales" className={FOOT_LINK}>
          Mentions légales
        </Link>
        <Link href="/cgu" className={FOOT_LINK}>
          Conditions d&apos;utilisation
        </Link>
        <Link href="/confidentialite" className={FOOT_LINK}>
          Politique de confidentialité
        </Link>
        <Link href="/sous-traitance" className={FOOT_LINK}>
          Sous-traitance des données
        </Link>
        <Link href="/assistance" className={FOOT_LINK}>
          Assistance
        </Link>
        {!inStoreApp && !account && (
          <Link href="/inscription" className={FOOT_LINK}>
            Créer un compte
          </Link>
        )}
        {!account && (
          <Link href="/login" className={FOOT_LINK}>
            Connexion
          </Link>
        )}
      </p>
      <p className="mt-3 text-xs text-muted" data-brand-origin>
        {ALTAIR_COPYRIGHT} · {ALTAIR_ORIGIN}
      </p>
    </main>
  );
}

/** Valeur juridique ou mention « à compléter » si elle manque (jamais inventée). */
export const Value = ({ v, what }: { v: string | null | undefined; what: string }) =>
  v ? <>{v}</> : <ToComplete what={what} />;

/** Mention visible d'une information manquante (jamais inventée). */
export const ToComplete = ({ what }: { what: string }) => (
  <mark className="rounded bg-warning/20 px-1 text-warning">à compléter : {what}</mark>
);

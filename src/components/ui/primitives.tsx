import { KeptSelect } from "@/components/ui/kept-select";
import type { ComponentProps, ReactNode } from "react";
import { CircleAlert, CircleCheck, FlaskConical, Inbox, Info, TriangleAlert } from "lucide-react";
import { buttonClass, type Variant } from "./button-class";
import { insecable } from "@/lib/format/espaces";
import { cn } from "./cn";
import { Bulle } from "./bulle";
import { MonthInput } from "./month-input";
import { UrlInput } from "./url-input";
import { PageDescription } from "./page-description";

export { buttonClass };

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: "sm" | "md" }) {
  return <button className={cn(buttonClass(variant, size), className)} {...props} />;
}

/** Marge choisie par la page (« p-0 », « p-3 ») : elle remplace celle de la carte, que l'ordre des classes CSS faisait gagner. */
const OWN_PADDING = /(?:^|\s)!?p-[\d.]+!?(?=\s|$)/;

export function Card({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-[var(--radius-card)] border border-border bg-surface",
        !OWN_PADDING.test(className ?? "") && "p-4 sm:p-5",
        className,
      )}
      {...props}
    />
  );
}

/** Une phrase simple garde ses signes et ses guillemets avec leur mot ; un contenu composé reste tel quel (C04-459). */
const phrase = (n: ReactNode) => (typeof n === "string" ? insecable(n) : n);

export function CardTitle({
  children,
  hint,
  action,
  wrap,
}: {
  children: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  /** Au téléphone, l'action passe sous un titre trop long au lieu de le couper au milieu d'un mot. */
  wrap?: boolean;
}) {
  // Au téléphone, l'explication passe sous le titre et l'action, sur toute la largeur (C14-166).
  const under = !!hint && !!action && !wrap;
  return (
    <header
      className={cn(
        "mb-3 flex items-start justify-between gap-3",
        wrap && "max-sm:flex-wrap max-sm:gap-y-1",
        under && "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_fit-content(60%)] max-sm:gap-y-1",
      )}
    >
      <div className={cn("min-w-0", under && "max-sm:contents")}>
        {/* Audit design D-03 (v0.752) : titre de carte à 17 px, au-dessus du texte courant (15 px) qu'il annonce. */}
        <h2 className="text-lead font-semibold leading-snug tracking-[-0.01em] text-fg">{children}</h2>
        {hint && (
          <p
            className={cn(
              "mt-1 text-meta leading-snug text-muted",
              under && "max-sm:order-last max-sm:col-span-2 max-sm:mt-0",
            )}
          >
            {phrase(hint)}
          </p>
        )}
      </div>
      {action}
    </header>
  );
}

type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info" | "demo";
const tones: Record<Tone, string> = {
  neutral: "bg-surface-3 text-muted",
  accent: "bg-accent-soft text-accent",
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-danger/12 text-danger",
  info: "bg-info/12 text-info",
  demo: "bg-demo/12 text-demo",
};
export function Badge({
  tone = "neutral",
  children,
  className,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-transparent px-2 py-0.5 text-xs font-semibold leading-4",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** `aide` : une phrase pour une case difficile (où trouver l'information, ce qu'elle change), derrière un « ? » à côté du nom. */
export function Label({
  children,
  htmlFor,
  required,
  aide,
}: {
  children: ReactNode;
  htmlFor: string;
  required?: boolean;
  aide?: string | undefined;
}) {
  const label = (
    <label htmlFor={htmlFor} className={cn("text-meta font-medium text-fg", aide ? "min-w-0" : "mb-1.5 block")}>
      {children}
      {required && (
        <span className="text-danger" aria-hidden>
          &nbsp;*
        </span>
      )}
    </label>
  );
  // Le « ? » reste hors du <label> : le toucher ouvre l'explication sans ouvrir le clavier.
  return aide ? (
    <div className="mb-1.5 flex items-center gap-1.5">
      {label}
      <Bulle
        // Quatorze « ? » sur une page disaient tous la même chose au lecteur d'écran (C07-302).
        name={`Que mettre dans cette case ?${typeof children === "string" ? ` ${children}` : ""}`}
        className="-my-1 shrink-0"
      >
        {aide}
      </Bulle>
    </div>
  ) : (
    label
  );
}
const field =
  "h-10 pointer-coarse:h-12 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted aria-[invalid=true]:border-danger";
/** Pleine largeur par défaut, sauf si l'appelant fixe une largeur (w-…) : pas de conflit de classes. */
const width = (className?: string) => (className && /(^|\s)w-/.test(className) ? null : "w-full");
/**
 * Codes recopiés d'une étiquette ou d'un papier (n° de lot, référence, n° de bon) : le téléphone les « corrigeait » comme
 * des mots et changeait leurs majuscules. Reconnus à leur nom ; `CODE_INPUT` pour un champ sans nom.
 */
export const CODE_INPUT = { autoCapitalize: "characters", autoCorrect: "off", spellCheck: false } as const;
const CODE_NAMES =
  /^(supplierRef|lotNumber|supplierLot|deliveryNoteNumber|invoiceNumber|vatNumber|certibiocideNumber)$/;
/** Nom d'une personne ou d'une société : « corrigé » en mot du dictionnaire, il changeait sur le registre (tour 68). */
export const NAME_INPUT = { autoCapitalize: "words", autoCorrect: "off", spellCheck: false } as const;
const PERSON_NAMES = /^(firstName|lastName|birthName|technicianName|emergencyContact)$/;
/** Recherche d'un produit ou d'un lot : le mot cherché part tel qu'il est tapé. */
export const SEARCH_INPUT = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;
/**
 * Coordonnées d'un autre (fournisseur, salarié, restaurant) : le navigateur proposait celles de la personne connectée, et les
 * glissait parfois dans toute la fiche d'un coup. Une page où l'on écrit les siennes le dit avec son propre `autoComplete`.
 */
const D_UN_AUTRE = /^(contactName|emergencyContact|city|postalCode|addressLine)$/;
const EMAIL_LIST = { inputMode: "email", autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;

export function Input({ className, ...given }: ComponentProps<"input">) {
  const props = {
    ...(CODE_NAMES.test(given.name ?? "")
      ? CODE_INPUT
      : PERSON_NAMES.test(given.name ?? "")
        ? NAME_INPUT
        : given.name === "orderEmail"
          ? EMAIL_LIST
          : {}),
    ...(given.type === "tel" || given.type === "email" || D_UN_AUTRE.test(given.name ?? "")
      ? { autoComplete: "off" }
      : {}),
    ...given,
  };
  // Firefox et Safari sur ordinateur n'ont pas de champ « mois » : deux listes prennent sa place.
  if (props.type === "month")
    return (
      <MonthInput
        {...props}
        defaultValue={props.defaultValue === undefined ? undefined : String(props.defaultValue)}
        className={cn(field, width(className), className)}
      />
    );
  if (props.type === "url") return <UrlInput {...props} className={cn(field, width(className), className)} />;
  return <input className={cn(field, width(className), className)} {...props} />;
}
export function Select({ className, ...props }: ComponentProps<"select">) {
  return <KeptSelect className={cn(field, width(className), "pr-8", className)} {...props} />;
}
export function FieldError({ id, message }: { id: string; message?: string | undefined }) {
  return message ? (
    <p id={id} className="mt-1 text-xs text-danger" role="alert">
      {message}
    </p>
  ) : null;
}

/**
 * En-tête de page (refonte du 20/12/2026, « moins de texte, moins de défilement ») : un titre court et ses actions sur la
 * même ligne. Plus de surtitre (la catégorie active le dit déjà). `meta` : courte ligne de contexte toujours visible
 * (restaurant, date, compteur). `description` texte : aide contextuelle derrière le bouton « i » à côté du titre ;
 * une description composée (liens, valeurs) reste affichée comme `meta`.
 */
export function PageHeader({
  title,
  description,
  meta,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Ancien surtitre, plus affiché (gardé pour ne pas casser les appels). */
  eyebrow?: string;
}) {
  // Retour de Jonas (20/12) : rien d'utile ne disparaît. La phrase d'explication reste visible, en petit et discrète
  // (deux lignes puis « Lire la suite » sur téléphone, entière à l'ordinateur et pour les lecteurs d'écran).
  return (
    // Titre et actions sur une ligne quand il y a la place ; des actions larges (filtres, dates) passent dessous au lieu
    // d'écraser le titre et sa phrase (v0.654).
    <div className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 sm:mb-6">
      <div className="min-w-[min(100%,18rem)] flex-1">
        <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">{title}</h1>
        {meta && <p className="mt-1 text-sm leading-snug text-muted">{phrase(meta)}</p>}
        {description && <PageDescription>{phrase(description)}</PageDescription>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Compte sans établissement ouvert : une centaine de pages n'affichaient que ce titre, sans suite possible (audit 360°, Aide, tour 10). */
const SANS_ETABLISSEMENT = /^Aucun établissement( accessible)?$/;

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  const body =
    children ??
    (SANS_ETABLISSEMENT.test(title)
      ? "Votre compte n'a accès à aucun restaurant. Demandez à la direction de vous l'ouvrir dans Réglages › Équipe et accès."
      : null);
  return (
    <div className="flex flex-col items-center rounded-[var(--radius-card)] border border-dashed border-border-strong px-6 py-8 text-center">
      <Inbox aria-hidden className="mb-3 h-5 w-5 text-muted" />
      <p className="text-body font-semibold text-fg">{title}</p>
      {body && <div className="mt-1.5 max-w-md text-sm leading-relaxed text-muted">{phrase(body)}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

const ALERT_ICON = {
  info: Info,
  warning: TriangleAlert,
  danger: CircleAlert,
  success: CircleCheck,
  demo: FlaskConical,
} as const;
export function Alert({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warning" | "danger" | "success" | "demo";
  title: string;
  children?: ReactNode;
}) {
  const c = {
    info: "border-info/25 bg-info/8",
    warning: "border-warning/25 bg-warning/8",
    danger: "border-danger/25 bg-danger/8",
    success: "border-success/25 bg-success/8",
    demo: "border-demo/30 bg-demo/8",
  }[tone];
  const t = {
    info: "text-info",
    warning: "text-warning",
    danger: "text-danger",
    success: "text-success",
    demo: "text-demo",
  }[tone];
  const I = ALERT_ICON[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-tile border px-4 py-3 text-sm", c)}
    >
      <I aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", t)} />
      <div className="min-w-0">
        <p className={cn("font-semibold", t)}>{insecable(title)}</p>
        {children && (
          <div className="mt-1 leading-relaxed text-muted [&_a:not(.inline-flex)]:underline">{children}</div>
        )}
      </div>
    </div>
  );
}

/** Tableau du design system : en-têtes discrets sur fond teinté, lignes aérées, survol de ligne, dernière ligne sans filet. */
/** Champ de fichier : « Choisir un fichier » en bouton, comme les autres champs. À ajouter à la classe de `Input`. */
export const fileInputClass =
  "py-1.5 file:mr-3 file:rounded-lg file:border-0 file:bg-surface-3 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-fg";

export const tableClass =
  "w-full max-sm:block max-sm:max-w-full max-sm:overflow-x-auto border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th:not(.text-right,.text-center)]:text-left max-sm:[&_th]:whitespace-nowrap max-sm:[&_td]:min-w-26 [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr:hover_td]:bg-surface-2/50";

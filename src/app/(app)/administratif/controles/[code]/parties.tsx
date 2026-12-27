/** Parties de la page d'un contrôle (découpée au tour 128 de l'audit 360°, chantier 12). */
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { Eye } from "lucide-react";
import { pieceAction } from "@/lib/administratif/piece-action";
import { pieceByCode } from "@/lib/administratif/catalogue";
import { familyLabel, type PieceView } from "@/lib/services/administratif/administratif-board";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { StateBadge, linkButton } from "../../admin-shell";

/** Pièces d'une famille montrées tout de suite au choix à la carte. */
const FAMILY_FIRST = 15;

function CasePiece({ x, checked }: { x: PieceView; checked: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
      <input type="checkbox" name="pieces" value={x.code} defaultChecked={checked} className="h-5 w-5 shrink-0" />
      <span className="min-w-0">
        {x.label}
        {!x.available && <span className="text-muted"> (aucun fichier)</span>}
      </span>
    </label>
  );
}

function Famille({ f, list, codes }: { f: PieceView["family"]; list: PieceView[]; codes: string[] }) {
  const ready = list.filter((x) => x.available).length;
  // Longue famille (documents ajoutés à la main) : les pièces déjà cochées restent toujours en vue.
  const long = list.length > FAMILY_FIRST + 3;
  const first = new Set(list.slice(0, FAMILY_FIRST).map((x) => x.code));
  const shown = long ? list.filter((x) => first.has(x.code) || codes.includes(x.code)) : list;
  const more = list.filter((x) => !shown.includes(x));
  return (
    <fieldset className="mb-4 break-inside-avoid max-sm:mb-2" data-family={f}>
      <legend className="mb-1 text-sm font-semibold max-sm:sr-only">{familyLabel(f)}</legend>
      {/* Au téléphone : une ligne par famille, ouverte quand une pièce y est déjà cochée. */}
      <PhoneFold
        label={`${familyLabel(f)} : ${ready} sur ${list.length} avec un fichier`}
        open={list.some((x) => codes.includes(x.code))}
      >
        <div>
          {shown.map((x) => (
            <CasePiece key={x.code} x={x} checked={codes.includes(x.code)} />
          ))}
          {more.length > 0 && (
            <details data-more-pieces>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                Voir les autres ({more.length})
              </summary>
              {more.map((x) => (
                <CasePiece key={x.code} x={x} checked={codes.includes(x.code)} />
              ))}
            </details>
          )}
        </div>
      </PhoneFold>
    </fieldset>
  );
}

/** Choix des pièces à la carte, rangées par famille. */
export function ChoixDesPieces({
  here,
  est,
  n,
  all,
  codes,
}: {
  here: string;
  est: string;
  n: number;
  all: PieceView[];
  codes: string[];
}) {
  const families = [...new Set(all.map((x) => x.family))];
  return (
    <form method="get" action={here} className="mb-5" data-choose>
      <FormPending />
      <input type="hidden" name="e" value={est} />
      <input type="hidden" name="p" value={n} />
      <input type="hidden" name="choisi" value="1" />
      <Card>
        <CardTitle hint="Seules les pièces cochées entrent dans le dossier.">Choisir les pièces</CardTitle>
        <div className="gap-6 sm:columns-2 xl:columns-3">
          {families.map((f) => (
            <Famille key={f} f={f} list={all.filter((x) => x.family === f)} codes={codes} />
          ))}
        </div>
        <button type="submit" className={buttonClass() + " h-11"}>
          Préparer ce dossier
        </button>
      </Card>
    </form>
  );
}

/** Pièces du dossier et leur état (`seen` : adresse pour voir une pièce, null sans le droit). */
export function PiecesDuDossier({
  pieces,
  can,
  seen,
}: {
  pieces: PieceView[];
  can: { deposit: boolean; postings: boolean };
  seen: ((x: PieceView) => string) | null;
}) {
  return (
    <section
      className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface"
      data-control-pieces
    >
      <h2 className="sr-only">Pièces du dossier</h2>
      <ul className="divide-y divide-border">
        {pieces.map((x) => (
          <li
            key={x.code}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
            data-piece={x.code}
            data-state={x.state}
            data-source={x.source}
          >
            <div className="min-w-0 flex-1 text-sm max-sm:basis-full">
              <p className="font-semibold">{x.label}</p>
              <p className="text-xs text-muted">
                {x.detail} · {x.sourceLabel}
              </p>
            </div>
            <span className="max-sm:flex-1">
              <StateBadge state={x.state} label={x.badge} />
            </span>
            {(x.state === "manquant" || x.state === "verifier") && pieceAction(x, can) && (
              <Link href={x.href} aria-label={`${pieceAction(x, can)} : ${x.label}`} className={linkButton()}>
                {pieceAction(x, can)}
              </Link>
            )}
            {seen && x.available && (
              <a
                href={seen(x)}
                target="_blank"
                rel="noopener"
                aria-label={`Voir : ${x.label}`}
                title="Voir la pièce"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-btn border border-border bg-surface hover:border-border-strong hover:bg-surface-2"
              >
                <Eye className="h-4 w-4" aria-hidden />
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Accord pour joindre les pièces qui contiennent des données personnelles. */
export function Accord({ sensitive, consent, href }: { sensitive: PieceView[]; consent: boolean; href: string }) {
  return (
    <Card className={consent ? undefined : "border-warning/50"} data-consent={consent ? "oui" : "non"}>
      <CardTitle>{sensitive.map((x) => pieceByCode(x.code)?.label ?? x.label).join(", ")}</CardTitle>
      <p className="mb-3 text-sm text-muted">
        {consent
          ? "Ces pièces sont jointes au dossier. Elles contiennent des données personnelles."
          : "Données personnelles : laissées de côté tant que vous n'avez pas donné votre accord."}
      </p>
      <Link href={href} className={linkButton()}>
        {consent ? "Les retirer du dossier" : "Je suis d'accord pour les joindre"}
      </Link>
    </Card>
  );
}

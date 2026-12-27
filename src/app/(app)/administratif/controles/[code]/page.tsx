import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Eye, Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pieceAction } from "@/lib/administratif/piece-action";
import {
  DEFAULT_PERIOD,
  FREE_CONTROL,
  MAX_PIECES,
  PERIOD_CHOICES,
  cleanPieces,
  controlByCode,
  extraPieces,
  pieceByCode,
  progressOf,
  shownPieces,
} from "@/lib/administratif/catalogue";
import {
  adminBoard,
  familyLabel,
  lastMonths,
  pickPieces,
  type PieceView,
} from "@/lib/services/administratif/administratif-board";
import { canGive } from "@/lib/administratif/droits";
import { consentedPieces, listAdminShares } from "@/lib/services/administratif/administratif-share";
import { SHARE_DURATIONS } from "@/lib/services/compliance/compliance-share";
import { pluriel } from "@/lib/format/pluriel";
import { Alert, Card, CardTitle, EmptyState, buttonClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { FilterChips } from "@/components/ui/filter-chips";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { AdminShell, StateBadge, linkButton } from "../../admin-shell";
import { GivePanel } from "../give-panel";

/** Un onglet par contrôle : son nom d'abord, sinon 14 onglets s'appellent pareil. */
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const control = controlByCode((await params).code);
  return { title: control ? `${control.label} · Contrôle` : "Contrôle" };
}
/** Pièces d'une famille montrées tout de suite au choix à la carte. */
const FAMILY_FIRST = 15;
const DURATION: Record<number, string> = { 1: "1 h", 4: "4 h", 24: "24 h", 72: "3 jours" };
const dt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/** Un contrôle (v0.797) : ses pièces, leur état, ce qui manque, et le panneau « Donner le dossier ». */
export default async function ControlePage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const control = controlByCode((await params).code);
  if (!control) notFound();
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const give = canGive(s.ctx);
  const can = {
    deposit: hasPermission(s.ctx, "documents.manage"),
    postings: hasPermission(s.ctx, "compliance.manage") || hasPermission(s.ctx, "team.manage"),
  };
  const n = PERIOD_CHOICES.find((x) => String(x.n) === sp.p)?.n ?? DEFAULT_PERIOD;
  const period = lastMonths(n);
  const custom = cleanPieces([sp.pieces ?? []].flat());
  const extra = extraPieces([sp.pieces ?? []].flat());
  // Tout décoché : rien n'est supposé. Le dossier entier revenait, sans un mot (C05-111).
  const none = sp.choisi === "1" && !custom.length;
  const codes = shownPieces(control.pieces, custom, none);
  const free = control.code === FREE_CONTROL.code;
  const consent = sp.accord === "1";
  // Le choix des pièces a besoin de toutes ; sinon, seules celles du contrôle sont lues (page rapide).
  const choosing = sp.choisir === "1" || !codes.length;
  const [b, shares] = await Promise.all([
    adminBoard(s.ctx, est.id, { period, only: choosing ? undefined : codes }),
    give ? listAdminShares(s.ctx, est.id, { control: control.code, activeOnly: true }) : Promise.resolve([]),
  ]);
  const pieces = pickPieces(b, codes);
  const p = progressOf(pieces.map((x) => x.state));
  const sensitive = pieces.filter((x) => x.consent && x.available);
  const given = consentedPieces(codes, consent);
  const available = pickPieces(b, given).filter((x) => x.available);
  const query = (o: { p?: number; pieces?: string[]; accord?: boolean; choisir?: boolean }) => {
    const q = new URLSearchParams({ e: est.id });
    if ((o.p ?? n) !== DEFAULT_PERIOD) q.set("p", String(o.p ?? n));
    const list = o.pieces ?? custom;
    if (list.length) q.set("pieces", list.join(","));
    else if (none) q.set("choisi", "1");
    if (o.accord ?? consent) q.set("accord", "1");
    if (o.choisir) q.set("choisir", "1");
    return q.toString();
  };
  const here = `/administratif/controles/${control.code}`;
  // La période est déjà dans query() (sauf la période par défaut, que le dossier reprend) : un seul « p » (AD-04).
  const file = (list: string[]) => `/administratif/controles/dossier?${query({ pieces: list })}&c=${control.code}`;
  const choice = (x: PieceView) => (
    <label key={x.code} className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
      <input
        type="checkbox"
        name="pieces"
        value={x.code}
        defaultChecked={codes.includes(x.code)}
        className="h-5 w-5 shrink-0"
      />
      <span className="min-w-0">
        {x.label}
        {!x.available && <span className="text-muted"> (aucun fichier)</span>}
      </span>
    </label>
  );
  const families = [...new Set([...b.pieces, ...b.others].map((x) => x.family))];
  return (
    <AdminShell
      path={here}
      title={free ? control.label : `Contrôle : ${control.label}`}
      description={
        codes.length
          ? `${pluriel(p.ready, "pièce prête", "pièces prêtes")} sur ${p.total}. Période : ${PERIOD_CHOICES.find((x) => x.n === n)!.label.toLowerCase()}.`
          : "Cochez les papiers demandés."
      }
      est={est}
      ests={scope.establishments}
      actions={
        <>
          {give && codes.length > 0 && (
            <a href="#donner" className={linkButton("primary", "lg:hidden")}>
              Donner le dossier
            </a>
          )}
          {!choosing && (
            <Link href={`${here}?${query({ choisir: true })}`} className={linkButton()}>
              <Pencil className="h-4 w-4" aria-hidden />
              Changer les pièces
            </Link>
          )}
        </>
      }
    >
      <FilterChips
        label="Période"
        active={String(n)}
        items={PERIOD_CHOICES.map((x) => ({
          key: String(x.n),
          label: x.label,
          href: `${here}?${query({ p: x.n, choisir: sp.choisir === "1" })}`,
        }))}
      />
      {extra > 0 && (
        <div className="mb-4" data-extra-pieces>
          <Alert
            tone="warning"
            title={`Un dossier contient ${MAX_PIECES} pièces au plus : ${pluriel(extra, "pièce cochée n'y est pas", "pièces cochées n'y sont pas")}. Préparez un second dossier pour la suite.`}
          />
        </div>
      )}
      {none && (
        <div className="mb-4" data-no-piece>
          <Alert tone="warning" title="Aucun papier coché. Cochez-en au moins un, puis préparez le dossier." />
        </div>
      )}
      {choosing && (
        <form method="get" action={here} className="mb-5" data-choose>
          <FormPending />
          <input type="hidden" name="e" value={est.id} />
          <input type="hidden" name="p" value={n} />
          <input type="hidden" name="choisi" value="1" />
          <Card>
            <CardTitle hint="Seules les pièces cochées entrent dans le dossier.">Choisir les pièces</CardTitle>
            <div className="gap-6 sm:columns-2 xl:columns-3">
              {families.map((f) => {
                const list = [...b.pieces, ...b.others].filter((x) => x.family === f);
                const ready = list.filter((x) => x.available).length;
                // Longue famille (documents ajoutés à la main) : les pièces déjà cochées restent toujours en vue.
                const long = list.length > FAMILY_FIRST + 3;
                const first = new Set(list.slice(0, FAMILY_FIRST).map((x) => x.code));
                const shown = long ? list.filter((x) => first.has(x.code) || codes.includes(x.code)) : list;
                const more = list.filter((x) => !shown.includes(x));
                return (
                  <fieldset key={f} className="mb-4 break-inside-avoid max-sm:mb-2" data-family={f}>
                    <legend className="mb-1 text-sm font-semibold max-sm:sr-only">{familyLabel(f)}</legend>
                    {/* Au téléphone : une ligne par famille, ouverte quand une pièce y est déjà cochée. */}
                    <PhoneFold
                      label={`${familyLabel(f)} : ${ready} sur ${list.length} avec un fichier`}
                      open={list.some((x) => codes.includes(x.code))}
                    >
                      <div>
                        {shown.map(choice)}
                        {more.length > 0 && (
                          <details data-more-pieces>
                            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                              Voir les autres ({more.length})
                            </summary>
                            {more.map(choice)}
                          </details>
                        )}
                      </div>
                    </PhoneFold>
                  </fieldset>
                );
              })}
            </div>
            <button type="submit" className={buttonClass() + " h-11"}>
              Préparer ce dossier
            </button>
          </Card>
        </form>
      )}
      {codes.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
          <div className="space-y-5">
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
                    {give && x.available && (
                      <a
                        href={`${file([x.code])}&format=voir${x.consent && !consent ? "&accord=1" : ""}`}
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
            <Card>
              <CardTitle>Pas dans ce dossier</CardTitle>
              <p className="text-sm text-muted">{control.excluded}</p>
            </Card>
          </div>
          {give ? (
            <div id="donner" className="scroll-mt-24 space-y-5">
              {sensitive.length > 0 && (
                <Card className={consent ? undefined : "border-warning/50"} data-consent={consent ? "oui" : "non"}>
                  <CardTitle>{sensitive.map((x) => pieceByCode(x.code)?.label ?? x.label).join(", ")}</CardTitle>
                  <p className="mb-3 text-sm text-muted">
                    {consent
                      ? "Ces pièces sont jointes au dossier. Elles contiennent des données personnelles."
                      : "Données personnelles : laissées de côté tant que vous n'avez pas donné votre accord."}
                  </p>
                  <Link href={`${here}?${query({ accord: !consent })}`} className={linkButton()}>
                    {consent ? "Les retirer du dossier" : "Je suis d'accord pour les joindre"}
                  </Link>
                </Card>
              )}
              {available.length ? (
                <GivePanel
                  key={`${est.id}-${given.join()}-${n}`}
                  establishmentId={est.id}
                  control={control.code}
                  pieces={given}
                  from={period.from}
                  to={period.to}
                  consent={consent}
                  durations={SHARE_DURATIONS.map((h) => ({ hours: h, label: DURATION[h]! }))}
                  fileQuery={file(given)}
                  active={shares.map((x) => ({
                    id: x.id,
                    text:
                      x.state === "sans_auteur"
                        ? `${x.label ? `Donné à ${x.label}` : "Accès"} : ne s'ouvre plus, ${x.createdByName} n'a plus les droits sur ce dossier. Donnez un nouvel accès.`
                        : `${x.label ? `Donné à ${x.label}, ` : "Accès "}valable jusqu'au ${dt(x.expiresAt)} · ${pluriel(x.accessCount, "ouverture")}`,
                  }))}
                />
              ) : (
                <Card>
                  <CardTitle>Donner le dossier</CardTitle>
                  <p className="text-sm text-muted">
                    Aucun fichier à donner pour l&apos;instant : réglez d&apos;abord les pièces de la liste.
                  </p>
                </Card>
              )}
            </div>
          ) : (
            <Card>
              <CardTitle>Donner le dossier</CardTitle>
              <p className="text-sm text-muted">Réservé à la direction et aux ressources humaines.</p>
            </Card>
          )}
        </div>
      )}
    </AdminShell>
  );
}

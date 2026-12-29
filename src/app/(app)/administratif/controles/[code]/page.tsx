import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  DEFAULT_PERIOD,
  FREE_CONTROL,
  MAX_PIECES,
  PERIOD_CHOICES,
  cleanPieces,
  controlByCode,
  extraPieces,
  periodMatters,
  progressOf,
  shownPieces,
} from "@/lib/administratif/catalogue";
import { adminBoard, lastMonths, pickPieces, type PieceView } from "@/lib/services/administratif/administratif-board";
import { canGive } from "@/lib/administratif/droits";
import { consentedPieces, listAdminShares } from "@/lib/services/administratif/administratif-share";
import { SHARE_DURATIONS } from "@/lib/services/compliance/compliance-share";
import { pluriel } from "@/lib/format/pluriel";
import { Alert, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { AdminShell, linkButton } from "../../admin-shell";
import { GivePanel } from "../give-panel";
import { Accord, ChoixDesPieces, PiecesDuDossier } from "./parties";

/** Un onglet par contrôle : son nom d'abord, sinon 14 onglets s'appellent pareil. */
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const control = controlByCode((await params).code);
  return { title: control ? `${control.label} · Contrôle` : "Contrôle" };
}
const DURATION: Record<number, string> = { 1: "1 h", 4: "4 h", 24: "24 h", 72: "3 jours" };
const dt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const DUREES = SHARE_DURATIONS.map((h) => ({ hours: h, label: DURATION[h]! }));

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
  const dated = periodMatters(codes);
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
  const voir = (x: PieceView) => `${file([x.code])}&format=voir${x.consent && !consent ? "&accord=1" : ""}`;
  return (
    <AdminShell
      path={here}
      title={free ? control.label : `Contrôle : ${control.label}`}
      description={
        codes.length
          ? `${pluriel(p.ready, "pièce prête", "pièces prêtes")} sur ${p.total}.${dated ? ` Période : ${PERIOD_CHOICES.find((x) => x.n === n)!.label.toLowerCase()}.` : ""}`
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
      {dated && (
        <FilterChips
          label="Période"
          active={String(n)}
          items={PERIOD_CHOICES.map((x) => ({
            key: String(x.n),
            label: x.label,
            href: `${here}?${query({ p: x.n, choisir: sp.choisir === "1" })}`,
          }))}
        />
      )}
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
      {choosing && <ChoixDesPieces here={here} est={est.id} n={n} all={[...b.pieces, ...b.others]} codes={codes} />}
      {codes.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
          <div className="space-y-5">
            <PiecesDuDossier pieces={pieces} can={can} seen={give ? voir : null} />
            <Card>
              <CardTitle>Pas dans ce dossier</CardTitle>
              <p className="text-sm text-muted">{control.excluded}</p>
            </Card>
          </div>
          {give ? (
            <div id="donner" className="scroll-mt-24 space-y-5">
              {sensitive.length > 0 && (
                <Accord sensitive={sensitive} consent={consent} href={`${here}?${query({ accord: !consent })}`} />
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
                  durations={DUREES}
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

import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronRight,
  BookHeart,
  Landmark,
  Receipt,
  Mail,
  MapPin,
  Share2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { SETTINGS_TONE, type SettingsTone } from "@/components/ui/settings-list";
import { cn } from "@/components/ui/cn";
import { requirePage } from "@/lib/auth/session";
import { viewOf } from "@/lib/modules/packs";
import { comptesARelier } from "@/lib/modules/comptes-a-relier";
import { getGoogleStatus } from "@/lib/services/marketing/google-business";
import { googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { getMailSettings, platformMail } from "@/lib/services/core/mail";
import { getPennylaneSettings } from "@/lib/services/finance/pennylane-connexion";
import { getCashpadSettings } from "@/lib/services/finance/cashpad";
import { GoogleConnectionView } from "@/components/google/google-connection-view";
import { CONNECTIONS_PATH, NetworkConnection } from "@/components/social/network-views";
import { ClubConnectionView, clubStates } from "@/components/groups/club-connection-view";
import { XhsConnectionView, xhsStates } from "@/components/xiaohongshu/connection-view";
import { Alert, Badge, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Connexions" };
export const dynamic = "force-dynamic";

type Tone = "success" | "warning" | "danger" | "neutral";
type State = { label: string; tone: Tone };
const LINKED: State = { label: "Connecté", tone: "success" };
const TO_LINK: State = { label: "À relier", tone: "neutral" };
const ERROR: State = { label: "En erreur", tone: "danger" };

/** « Connecté », « À relier » ou « 1 sur 2 » quand chaque établissement relie son propre compte. */
function countState(linked: number, total: number): State {
  if (!total || !linked) return TO_LINK;
  if (linked === total) return LINKED;
  return { label: `${linked} sur ${total}`, tone: "warning" };
}

/** Pennylane : « En erreur » dès qu'un établissement l'est, sinon nombre d'établissements reliés. */
function tokenState(list: readonly { status: string; hasToken: boolean }[]): State {
  if (list.some((p) => p.hasToken && p.status === "error")) return ERROR;
  return countState(list.filter((p) => p.hasToken && p.status === "connected").length, list.length);
}

/** Une ligne par compte : nom, à quoi il sert, état. Un clic ouvre le détail (relier, fiche, délier). */
function Row({
  id,
  icon: Icon,
  tone,
  title,
  hint,
  state,
  open,
  children,
}: {
  id: string;
  icon: LucideIcon;
  tone: SettingsTone;
  title: string;
  hint: string;
  state: State | null;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details id={`cx-${id}`} data-connection={id} open={open} className="group scroll-mt-24">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span
          className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", SETTINGS_TONE[tone])}
          aria-hidden
        >
          <Icon className="h-5 w-5" />
        </span>
        {/* Au téléphone, l'état passe sous l'explication : le nom garde toute la largeur. */}
        <span className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-fg">{title}</span>
            <span className="line-clamp-3 text-xs text-muted sm:line-clamp-1">{hint}</span>
          </span>
          {state && (
            <Badge tone={state.tone} className="self-start sm:self-center">
              {state.label}
            </Badge>
          )}
        </span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border bg-surface-2/40 px-4 py-5">{children}</div>
    </details>
  );
}

/** Ligne qui mène à la page de réglage du compte (Pennylane, boîte Gmail). */
function LinkRow({
  id,
  icon: Icon,
  tone,
  title,
  hint,
  state,
  href,
}: {
  id: string;
  icon: LucideIcon;
  tone: SettingsTone;
  title: string;
  hint: string;
  state: State | null;
  href: string;
}) {
  return (
    <Link
      id={`cx-${id}`}
      data-connection={id}
      href={href}
      className="flex min-h-16 scroll-mt-24 items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-surface-2"
    >
      <span
        className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", SETTINGS_TONE[tone])}
        aria-hidden
      >
        <Icon className="h-5 w-5" />
      </span>
      {/* Au téléphone, l'état passe sous l'explication : le nom garde toute la largeur. */}
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="line-clamp-3 text-xs text-muted sm:line-clamp-1">{hint}</span>
        </span>
        {state && (
          <Badge tone={state.tone} className="self-start sm:self-center">
            {state.label}
          </Badge>
        )}
      </span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted" />
    </Link>
  );
}

/**
 * Réglages › Connexions : le seul endroit où l'on relie les comptes et les fiches (v0.569, puis v0.634.2 à la demande
 * du porteur du 19/12/2026 : « c'est vraiment sur cette page qu'on lie tout », au plus simple). Une ligne par compte avec
 * son état ; le détail s'ouvre au clic. Le compte du Club des groupes, relié jusqu'ici dans Groupes, est relié ici,
 * établissement par établissement.
 */
export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  const sp = await searchParams;
  const view = viewOf(s.org);
  const { google, meta, xhs, club, gmail, cashpad, pennylane } = comptesARelier(s.ctx, view);
  const flash = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).slice(0, 300) : null);

  const ests = (await loadScope(s.ctx, sp, { allowAll: false })).establishments.map((e) => ({
    id: e.id,
    name: e.name,
  }));
  const [gst, metas, clubs, mail, cashpads, xhsAll, pennylanes] = await Promise.all([
    google ? getGoogleStatus(s.ctx) : null,
    meta ? Promise.all(ests.map((e) => getMetaStatus(s.ctx, e.id))) : null,
    club ? clubStates(s, ests) : null,
    gmail ? getMailSettings(s.ctx) : null,
    cashpad ? Promise.all(ests.map((e) => getCashpadSettings(s.ctx, e.id))) : null,
    xhs ? xhsStates(s, ests) : null,
    pennylane ? Promise.all(ests.map((e) => getPennylaneSettings(s.ctx, e.id))) : null,
  ]);
  // Fiche reliée que Google refuse depuis un jour : jamais « Connecté » dans la liste avec une erreur dans le détail.
  const unread = gst?.connected
    ? await googleReadingProblems(
        s.ctx,
        gst.establishments.map((e) => e.id),
      )
    : [];
  const googleState: State | null = !gst
    ? null
    : unread.length
      ? ERROR
      : gst.connected
        ? countState(gst.establishments.filter((e) => e.location).length, gst.establishments.length)
        : gst.hasToken
          ? ERROR
          : TO_LINK;
  const metaState = metas ? countState(metas.filter((m) => m.state === "connected").length, metas.length) : null;
  const clubState = clubs ? countState(clubs.filter((c) => c.conn.connected).length, clubs.length) : null;
  const mailState: State | null = !mail
    ? null
    : mail.status === "connected"
      ? LINKED
      : mail.status === "error"
        ? ERROR
        : // Sans boîte ALTAIR de secours, rien ne part : ne pas promettre le contraire (C07-104).
          (await platformMail())
          ? { label: "Envoi par ALTAIR", tone: "neutral" }
          : TO_LINK;
  // Cashpad : « En erreur » dès qu'un établissement l'est ; sinon nombre d'établissements reliés (unité confirmée).
  const cashpadState: State | null = !cashpads
    ? null
    : cashpads.some((c) => c.linked && c.status === "error")
      ? ERROR
      : countState(cashpads.filter((c) => c.linked && c.status === "connected").length, cashpads.length);
  const pennylaneState = pennylanes ? tokenState(pennylanes) : null;
  // Retour de Meta ou changement d'établissement dans la ligne Facebook et Instagram : elle reste ouverte.
  const metaFlash = !!(flash("meta_relie") || flash("meta_erreur") || flash("e"));

  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Connexions"
        description="Tous vos comptes se relient ici, une seule fois. Ensuite, ALTAIR lit et publie tout seul."
      />
      {flash("relie") && (
        <div className="mb-4">
          <Alert tone="success" title={flash("relie")!} />
        </div>
      )}
      {flash("erreur") && (
        <div className="mb-4">
          <Alert tone="danger" title={flash("erreur")!} />
        </div>
      )}
      {!google && !meta && !xhs && !club && !gmail && !pennylane && !cashpad ? (
        <EmptyState title="Aucune connexion pour votre accès">
          Demandez à la direction de relier les comptes du restaurant.
        </EmptyState>
      ) : (
        <div className="max-w-2xl divide-y divide-border overflow-hidden rounded-card border border-border bg-surface shadow-xs">
          {google && (
            <Row
              id="google"
              icon={MapPin}
              tone="marketing"
              title="Google"
              hint="Fiche, avis, réponses et actualités"
              state={googleState}
              open={!!(flash("relie") || flash("erreur"))}
            >
              <GoogleConnectionView s={s} back={CONNECTIONS_PATH} />
            </Row>
          )}
          {meta && (
            <Row
              id="meta"
              icon={Share2}
              tone="marketing"
              title="Facebook et Instagram"
              hint="Publications et statistiques, une connexion pour les deux"
              state={metaState}
              open={metaFlash}
            >
              <NetworkConnection s={s} network="instagram" sp={sp} path={CONNECTIONS_PATH} embedded />
            </Row>
          )}
          {xhsAll && (
            <Row
              id="xiaohongshu"
              icon={BookHeart}
              tone="marketing"
              title="Xiaohongshu"
              hint="Le réseau des voyageurs chinois, un compte par établissement"
              state={countState(xhsAll.filter((x) => x.profile.linked).length, xhsAll.length)}
            >
              <XhsConnectionView s={s} states={xhsAll} />
            </Row>
          )}
          {club && clubs && (
            <Row
              id="club"
              icon={Users}
              tone="clients"
              title="Club des groupes"
              hint="Les groupes arrivent tout seuls, un compte par établissement"
              state={clubState}
            >
              <ClubConnectionView s={s} states={clubs} />
            </Row>
          )}
          {gmail && (
            <LinkRow
              id="gmail"
              icon={Mail}
              tone="reglages"
              title="Boîte Gmail d'envoi"
              hint="Plannings, invitations et commandes, depuis votre adresse"
              state={mailState}
              href="/equipe/emails"
            />
          )}
          {cashpad && (
            <LinkRow
              id="cashpad"
              icon={Receipt}
              tone="finance"
              title="Caisse Cashpad"
              hint="Ventes de chaque service, un accès par établissement"
              state={cashpadState}
              href="/ventes/caisse"
            />
          )}
          {pennylane && (
            <LinkRow
              id="pennylane"
              icon={Landmark}
              tone="finance"
              title="Pennylane"
              hint="Comptabilité et banque"
              state={pennylaneState}
              href="/banque/pennylane"
            />
          )}
        </div>
      )}
    </>
  );
}

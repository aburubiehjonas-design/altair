import type { ReactNode } from "react";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  BookUser,
  Calculator,
  CircleCheck,
  CircleSlash,
  ClipboardCheck,
  Clock,
  DoorOpen,
  Eye,
  Flame,
  FolderOpen,
  HandCoins,
  IdCard,
  Landmark,
  Leaf,
  ListChecks,
  Lock,
  Music,
  ReceiptText,
  Scale,
  ShieldCheck,
  Sun,
  Target,
  TriangleAlert,
  Utensils,
  Wine,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { STATE_LABEL, type PieceState, type Progress } from "@/lib/administratif/catalogue";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { SubNav } from "@/components/shell/sub-nav";

const ICONS: Record<string, LucideIcon> = {
  BookUser,
  Calculator,
  ClipboardCheck,
  DoorOpen,
  Eye,
  Flame,
  FolderOpen,
  HandCoins,
  IdCard,
  Landmark,
  Leaf,
  ListChecks,
  Music,
  ReceiptText,
  Scale,
  ShieldCheck,
  Sun,
  Target,
  Utensils,
  Wine,
  Wrench,
};
export function ControlIcon({ name, className }: { name: string; className?: string }) {
  const I = ICONS[name] ?? FolderOpen;
  return <I className={className ?? "h-5 w-5"} aria-hidden />;
}
export function IconTile({ name }: { name: string }) {
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--mod-administratif-soft)] text-[var(--mod-administratif)]">
      <ControlIcon name={name} />
    </span>
  );
}

const STATE: Record<PieceState, { tone: "success" | "warning" | "danger" | "neutral"; icon: LucideIcon }> = {
  pret: { tone: "success", icon: CircleCheck },
  verifier: { tone: "warning", icon: Clock },
  manquant: { tone: "danger", icon: TriangleAlert },
  reserve: { tone: "neutral", icon: Lock },
  na: { tone: "neutral", icon: CircleSlash },
};
export function StateBadge({ state, label }: { state: PieceState; label?: string }) {
  const { tone, icon: I } = STATE[state];
  return (
    <Badge tone={tone}>
      <I className="h-3 w-3" aria-hidden />
      {label ?? STATE_LABEL[state]}
    </Badge>
  );
}
/** Pastille d'un contrôle : le plus grave d'abord. */
export function ProgressBadge({ p }: { p: Progress }) {
  if (p.missing) return <StateBadge state="manquant" label={`${p.missing} manquant${p.missing > 1 ? "s" : ""}`} />;
  if (p.check) return <StateBadge state="verifier" label={`${p.check} à vérifier`} />;
  if (p.reserved) return <StateBadge state="reserve" label={`${p.reserved} réservé${p.reserved > 1 ? "s" : ""}`} />;
  return p.total ? <StateBadge state="pret" /> : <StateBadge state="na" />;
}

const PAGES = [
  { href: "/administratif", label: "Vue d'ensemble", exact: true },
  { href: "/administratif/controles", label: "Contrôles" },
  { href: "/administratif/documents", label: "Documents" },
  { href: "/administratif/affichage", label: "Affichage obligatoire" },
  { href: "/administratif/securite", label: "Registre de sécurité" },
  { href: "/administratif/pannes", label: "Pannes et entretien" },
  { href: "/administratif/annuaire", label: "Annuaire" },
  { href: "/administratif/postes", label: "Fiches de poste" },
  { href: "/administratif/ventes", label: "Étapes de vente" },
  { href: "/administratif/objectif", label: "Objectif et analyses" },
];

/** En-tête commun des pages Administratif : titre, choix du restaurant et liste des pages au téléphone. */
export async function AdminShell({
  path,
  title,
  description,
  est,
  ests,
  actions,
  menu = true,
  children,
}: {
  path: string;
  title: string;
  description: ReactNode;
  est: { id: string };
  ests: { id: string; name: string }[];
  actions?: ReactNode;
  /** Faux pour un compte qui n'ouvre que l'affichage (sans accès aux documents ni aux contrôles). */
  menu?: boolean;
  children: ReactNode;
}) {
  const s = menu ? await currentSession() : null;
  const pages = PAGES.filter(
    (p) => p.href !== "/administratif/pannes" || (s?.ctx && hasPermission(s.ctx, "maintenance.view")),
  );
  return (
    <>
      {/* Page de détail (un contrôle…) : au téléphone, « Contrôles ▾ » nomme déjà la page parente ; le lien « ‹ Contrôles »
          du fil d'Ariane la répétait juste au-dessus (audit du 23/12). Même signal que SubNav quand il inscrit ses pages. */}
      {menu && PAGES.some((p) => !p.exact && path.startsWith(`${p.href}/`)) && <span hidden data-subnav-active />}
      {menu && (
        <SubNav
          register={false}
          label="Pages Administratif"
          items={pages.map((p) => ({ ...p, href: `${p.href}?e=${est.id}`, match: [p.href] }))}
        />
      )}
      <PageHeader
        title={title}
        description={description}
        actions={
          <>
            <EstablishmentPicker action={path} establishments={ests} selected={est.id} />
            {/* Au téléphone, deux ou trois actions se partagent la largeur au lieu de s'empiler une par ligne. */}
            {actions && (
              <div className="contents max-sm:has-[>:nth-child(2)]:flex max-sm:has-[>:nth-child(2)]:w-full max-sm:flex-wrap max-sm:gap-2 max-sm:[&>*:not(:only-child)]:grow max-sm:[&>a]:px-3 max-sm:[&>button]:px-3 max-sm:[&>form>button]:w-full max-sm:[&>form>button]:px-3">
                {actions}
              </div>
            )}
          </>
        }
      />
      {children}
    </>
  );
}

export function ProgressBar({ p, label }: { p: Progress; label: string }) {
  const pct = p.total ? Math.round((100 * p.ready) / p.total) : 0;
  return (
    <div className="flex items-center gap-3">
      <div
        className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className="h-full rounded-full bg-[var(--mod-administratif)]" style={{ width: `${pct}%` }} />
      </div>
      <span className="num shrink-0 text-sm font-semibold">
        {p.ready} / {p.total}
      </span>
    </div>
  );
}

export { linkButton } from "./link-button";

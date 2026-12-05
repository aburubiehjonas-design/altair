import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, LogOut } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Card, PageHeader } from "@/components/ui/primitives";
import { operatorEndAction } from "../../../tablette/actions";
import { CODE_IDLE_MINUTES } from "@/lib/services/tablets";

export const metadata: Metadata = { title: "Paramètres HACCP" };

/** Onglet « Paramètres » de la tablette HACCP (v0.160) : la tablette, le salarié identifié, les listes de référence. */
export default async function HaccpSettingsPage() {
  const s = await requirePage("haccp.view");
  const t = s.tablet;
  const links = [
    { href: "/haccp/equipements", label: "Équipements et températures attendues", hint: "Frigos, chambres froides, congélateurs suivis" },
    { href: "/haccp/actions-correctives", label: "Actions correctives", hint: "Écarts détectés et mesures prises" },
    { href: "/haccp/temperatures-produit", label: "Températures produit", hint: "Refroidissement, remise en température, cœur" },
    { href: "/haccp/receptions", label: "Réceptions", hint: "Livraisons contrôlées" },
    ...(!t && hasPermission(s.ctx, "haccp.manage") ? [{ href: "/haccp/appareils", label: "Tablettes et téléphones HACCP", hint: "Code de l'établissement, ajouter ou retirer un appareil" }] : []),
  ];
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Paramètres" description={t ? "Cette tablette sert uniquement à l'HACCP. Le paramétrage (équipements, plan de nettoyage, listes de contrôle, code d'accès) se fait depuis le compte du responsable." : "Listes de référence de l'HACCP."} />
      <div className="max-w-2xl space-y-4">
        {t && (
          <Card data-tablet-settings>
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
              <dt className="text-muted">Tablette</dt><dd>{t.device.name}</dd>
              <dt className="text-muted">Établissement</dt><dd>{t.device.establishmentName}</dd>
              <dt className="text-muted">Ouvert par</dt><dd>{t.operator && !t.operator.employeeId ? "Code de l'établissement (enregistrements signés par cet appareil)" : t.operator?.name ?? s.user.displayName}</dd>
              <dt className="text-muted">Fermeture</dt><dd>automatique après {t.operator && !t.operator.employeeId ? CODE_IDLE_MINUTES : 3} minutes sans toucher l&apos;écran</dd>
            </dl>
            <form action={operatorEndAction} className="mt-4">
              <button type="submit" className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent text-sm font-semibold text-white touch-manipulation shadow-accent hover:bg-accent-strong"><LogOut className="h-4 w-4" aria-hidden />Verrouiller l'appareil</button>
            </form>
          </Card>
        )}
        <Card className="p-0">
          <ul className="divide-y divide-border">{links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="flex items-center gap-3 px-4 py-4 hover:bg-surface-2 touch-manipulation">
                <span className="min-w-0 flex-1"><span className="block font-medium">{l.label}</span><span className="block text-xs text-muted">{l.hint}</span></span>
                <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
              </Link>
            </li>
          ))}</ul>
        </Card>
      </div>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { HACCP_REGISTER_GROUPS } from "@/lib/haccp/sections";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Registres HACCP" };

/** Registres, suivi et réglages HACCP regroupés hors des onglets de terrain (UX-005). */
export default async function HaccpRegistersPage() {
  const s = await requirePage("haccp.view");
  // Gestion des tablettes, heures et rappels : responsables HACCP seulement (v0.383 : ces liens étaient montrés à tous).
  const manageOnly = new Set(["/haccp/appareils", "/haccp/heures"]);
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const groups = HACCP_REGISTER_GROUPS.map((g) => ({ title: g.title, items: (g.items as readonly { href: string; label: string; hint: string }[]).filter((i) => canManage || !manageOnly.has(i.href)) }));
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Tout le HACCP" />
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map((g) => (
          <Card key={g.title}>
            <CardTitle>{g.title}</CardTitle>
            <ul className="mt-2 space-y-0.5">
              {g.items.map((i) => (
                <li key={i.href}>
                  {/* H-04 : un nom court par ligne, l'explication au survol ; 44 px pour le doigt. */}
                  <Link href={i.href} title={i.hint} className="flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-fg hover:bg-surface-2">{i.label}</Link>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}

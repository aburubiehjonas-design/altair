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
  const groups = [...HACCP_REGISTER_GROUPS.map((g) => ({ title: g.title, items: [...g.items] as { href: string; label: string; hint: string }[] }))];
  // Gestion des tablettes : responsables HACCP seulement.
  if (hasPermission(s.ctx, "haccp.manage")) groups[groups.length - 1]!.items.push({ href: "/tablettes", label: "Tablettes", hint: "Appairer et retirer les tablettes de cuisine." });
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Registres et réglages" description="Tout ce qui ne se fait pas chaque jour en cuisine : registres, suivi, dossier de contrôle et réglages." />
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map((g) => (
          <Card key={g.title}>
            <CardTitle>{g.title}</CardTitle>
            <ul className="mt-3 space-y-2">
              {g.items.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} className="block rounded-lg px-2 py-1.5 hover:bg-surface-2">
                    <span className="block text-sm font-medium text-fg">{i.label}</span>
                    <span className="block text-xs text-muted">{i.hint}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}

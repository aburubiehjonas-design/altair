import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { moduleSettingsFor } from "@/lib/shell/module-settings";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Réglages des modules" };

const DOT = {
  haccp: "bg-[var(--mod-haccp)]",
  achats: "bg-[var(--mod-achats)]",
  rh: "bg-[var(--mod-rh)]",
  marketing: "bg-[var(--mod-marketing)]",
} as const;

/** Réglages des modules (audit Réglages RG-09b, lot 2) : un raccourci vers les réglages de chaque module ouvert. */
export default async function ModuleSettingsPage() {
  const s = await requirePage("structure.view");
  const view = viewOf(s.org);
  const cards = moduleSettingsFor(
    (slug) => moduleVisible(slug, view),
    (p) => hasPermission(s.ctx, p),
  );
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Réglages des modules"
        description="Les réglages de chaque module, au même endroit. Chaque page reste aussi dans son module."
      />
      {cards.length === 0 ? (
        <EmptyState title="Aucun réglage de module pour votre accès" />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2" data-module-settings>
          {cards.map((c) => (
            <Card key={c.module} data-module-settings-card={c.module}>
              <CardTitle>
                <span className="flex items-center gap-2">
                  <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${DOT[c.tone]}`} />
                  {c.label}
                </span>
              </CardTitle>
              <ul className="divide-y divide-border">
                {c.links.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="flex min-h-14 items-center gap-3 py-2 no-underline hover:text-accent"
                    >
                      <span className="flex-1">
                        <span className="block text-body font-semibold text-fg">{l.label}</span>
                        <span className="block text-meta text-muted">{l.hint}</span>
                      </span>
                      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

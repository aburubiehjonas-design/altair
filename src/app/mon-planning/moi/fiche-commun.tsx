/** Mon espace, onglet Moi : ligne et carte communes de « Ma fiche ». */
import { myProfile } from "@/lib/services/team/employee-space";

export type Profil = NonNullable<Awaited<ReturnType<typeof myProfile>>>;
export const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : null);
export const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };
export const card = "rounded-[var(--radius-card)] border border-border bg-surface px-4 py-4";

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">
        {children || <span className="text-muted">Non renseigné</span>}
      </dd>
    </div>
  );
}

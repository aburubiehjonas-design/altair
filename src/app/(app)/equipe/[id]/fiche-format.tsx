import { Input, Label } from "@/components/ui/primitives";
import { dateFr } from "@/lib/format/premier-du-mois";

/** Petits formats et éléments de la fiche salarié (sortis de page.tsx, ARC-03, v0.621). */
export const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
// Onglets de la fiche (demande du porteur, 05/12/2026, mise en page d'après sa capture).
// `short` : jusqu'à la tablette, pour voir les six onglets d'un coup (C02-305).
export const TABS = [
  { key: "informations", label: "Informations personnelles", short: "Infos" },
  { key: "contrats", label: "Contrats", short: "Contrats" },
  { key: "temps", label: "Heures et disponibilités", short: "Heures" },
  { key: "conges", label: "Absences et congés", short: "Congés" },
  { key: "documents", label: "Documents", short: "Documents" },
  { key: "acces", label: "Accès à ALTAIR", short: "Accès" },
] as const;
export type TabKey = (typeof TABS)[number]["key"];
export const LEAD_ROLES = ["owner", "admin", "director", "manager"];
export const longDay = (d: string | null | undefined) =>
  d
    ? dateFr({
        weekday: "long",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${d}T12:00:00Z`))
    : null;
export const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 py-1.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? <span className="text-muted">Non renseigné</span>}</dd>
    </div>
  );
}

/** Mot de passe choisi par le responsable pour le salarié (v0.235). */
export function PasswordField({ hint, required }: { hint: string; required?: boolean }) {
  return (
    <div className="max-w-sm">
      <Label htmlFor="acces-mdp" required={required}>
        Mot de passe du salarié
      </Label>
      <Input
        id="acces-mdp"
        name="password"
        type="text"
        autoComplete="new-password"
        minLength={12}
        maxLength={256}
        required={required}
        spellCheck={false}
      />
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}

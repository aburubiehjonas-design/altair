import { SubNav } from "@/components/shell/sub-nav";

/** Mon compte (v0.569, demande du porteur du 18/12/2026) : identité et mot de passe, puis mes notifications, réglées par chaque utilisateur pour tous ses restaurants. */
export function AccountSubNav() {
  return (
    <SubNav
      label="Sections de mon compte"
      items={[
        { href: "/profil", label: "Mon compte", exact: true },
        { href: "/notifications/preferences", label: "Mes notifications" },
      ]}
    />
  );
}

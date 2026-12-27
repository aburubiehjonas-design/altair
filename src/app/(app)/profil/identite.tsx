import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { MODULE_ACCESS_LABEL, moduleAccessOf } from "@/lib/auth/module-roles";
import { normalizePacks } from "@/lib/modules/packs";
import { getSecurityStatus } from "@/lib/services/account/account";
import { Badge } from "@/components/ui/primitives";
import { Avatar, photoUrl } from "@/components/shell/avatar";
import { pluriel } from "@/lib/format/pluriel";

type Session = Awaited<ReturnType<typeof requirePage>>;
type Security = Awaited<ReturnType<typeof getSecurityStatus>>;

/** Identité en une ligne : pastille, nom, e-mail, rôle, et ce que l'accès ouvre (v0.636.1, demande de Jonas du 19/12). */
export function Identity({ s, st, otherOrgs }: { s: Session; st: Security; otherOrgs: Session["orgs"] }) {
  const myModules = moduleAccessOf(
    s.ctx.permissions ?? new Set(ROLE_PERMISSIONS[s.ctx.role]),
    normalizePacks(s.org.modulePacks),
  ).filter((m) => m.level !== "aucun");
  const initials =
    st.displayName
      .split(/\s+/)
      .map((w) => w.match(/\p{L}/u)?.[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join("") || "?";

  return (
    <section
      className="flex items-start gap-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:items-center sm:p-5 shadow-xs"
      data-identity
    >
      <Avatar initials={initials} photo={photoUrl(s.user.id, s.user.photoAt)} className="h-14 w-14 text-lg" />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold leading-tight text-fg [overflow-wrap:anywhere]">{st.displayName}</p>
        <p className="text-sm text-muted [overflow-wrap:anywhere]">{st.email}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {s.ctx.role !== "module" && (
            <Badge tone="accent" className="max-w-full !whitespace-normal">
              {ROLE_LABEL[s.ctx.role]}
            </Badge>
          )}
          <Badge className="max-w-full !whitespace-normal">{s.org.name}</Badge>
          {s.user.platformAdmin && <Badge tone="info">Administrateur ALTAIR</Badge>}
        </p>
        {/* Audit rôles RO-09 (21/12) : chacun voit ce que son accès lui ouvre, module par module. */}
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted" data-my-access>
          {s.ctx.role === "owner" ? (
            <span>Tous les droits, sur tous les établissements.</span>
          ) : (
            <>
              <span>Mes accès :</span>
              {myModules.length ? (
                myModules.map((m) => (
                  <Badge key={m.code} tone={m.tone} className="max-w-full !whitespace-normal">
                    {m.label} · {MODULE_ACCESS_LABEL[m.level].toLowerCase()}
                  </Badge>
                ))
              ) : (
                <span>aucun module</span>
              )}
              <span>
                {s.ctx.establishmentIds === null
                  ? "· tous les établissements"
                  : `· ${pluriel(s.ctx.establishmentIds.length, "établissement")}`}
              </span>
            </>
          )}
        </p>
        {/* C18-044 : le même compte ouvre plusieurs restaurants ; les accès ci-dessus sont ceux du restaurant ouvert. */}
        {otherOrgs.length > 0 && (
          <p className="mt-1.5 text-xs text-muted [overflow-wrap:anywhere]" data-other-orgs>
            Ce compte ouvre aussi : {otherOrgs.map((o) => o.name).join(", ")}.
          </p>
        )}
      </div>
    </section>
  );
}

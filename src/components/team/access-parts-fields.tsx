import { ACCESS_PART_LABEL, OFFERED_PARTS, formParts, visibleParts, type AccessPart } from "@/lib/team/access-parts";
import { appsForPart } from "@/lib/team/app-install";

/**
 * Modules donnés au salarié, à cocher un par un (v0.337, demande du porteur du 11/12/2026) : HACCP, Mon planning,
 * Pointeuse, Commande, Marketing, RH et planning. Chaque case ouvre exactement ce module et son application (lien à
 * installer à côté, envoyé aussi par e-mail). `hidden` : pages fermées pour l'organisation (packs), non proposées.
 * `origin` (adresse du site) affiche le lien complet, à copier ou à envoyer.
 */
export function AccessPartsFields({
  defaults: given = ["planning"],
  form,
  legend = "Modules donnés",
  origin = "",
  hidden,
}: {
  defaults?: readonly AccessPart[];
  form?: string;
  legend?: string;
  origin?: string;
  hidden?: readonly string[];
}) {
  const defaults = formParts(given);
  const parts = visibleParts(defaults, hidden ? (p) => hidden.includes(p) : undefined);
  const offered = parts.filter((p) => (OFFERED_PARTS as readonly AccessPart[]).includes(p));
  return (
    <fieldset className="w-full text-sm" data-access-parts>
      <legend className="mb-2 text-meta font-medium text-fg">
        {legend}{" "}
        <span className="font-normal text-muted">
          (cochez un ou plusieurs modules : le salarié ne voit que ceux-là)
        </span>
      </legend>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {parts.map((p) => {
          const id = `part-${p}${form ? `-${form}` : ""}`;
          const def = ACCESS_PART_LABEL[p];
          return (
            <label
              key={p}
              htmlFor={id}
              data-part={p}
              className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-surface p-3 shadow-xs transition-colors hover:border-border-strong has-[:checked]:border-[var(--part)] has-[:checked]:bg-[var(--part-soft)]"
              style={{ ["--part" as string]: def.color, ["--part-soft" as string]: def.soft }}
            >
              <input
                type="checkbox"
                id={id}
                name="parts"
                value={p}
                form={form}
                defaultChecked={defaults.includes(p)}
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ accentColor: def.color }}
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold text-fg">
                  <span
                    aria-hidden
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: def.color }}
                  />
                  {def.label}
                </span>
                <span className="mt-0.5 block text-xs text-muted">{def.hint}</span>
                {appsForPart(p).map((a) => (
                  <span key={a.path} className="mt-1 block text-xs text-muted">
                    Appli {a.name.replace(/^ALTAIR /, "")} :{" "}
                    <a
                      href={a.path}
                      target="_blank"
                      rel="noopener"
                      className="break-all text-accent underline underline-offset-2"
                      title={`Lien de l'application ${a.name}`}
                      data-app-link={a.path}
                    >
                      {origin ? `${origin}${a.path}` : a.path}
                    </a>
                  </span>
                ))}
              </span>
            </label>
          );
        })}
      </div>
      {offered.length < OFFERED_PARTS.length && (
        <p className="mt-2 text-xs text-muted">
          Les modules que votre restaurant n&apos;utilise pas, ou que votre compte n&apos;ouvre pas, ne sont pas
          proposés.
        </p>
      )}
    </fieldset>
  );
}

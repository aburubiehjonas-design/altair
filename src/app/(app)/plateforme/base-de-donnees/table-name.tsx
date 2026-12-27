import Link from "next/link";
import { shortRole } from "@/lib/platform/table-roles";

/** Une table nommée dans un relevé : son rôle en français, et sa fiche au clic (C14-228). */
export function TableName({ name, role }: { name: string; role: string | undefined }) {
  return (
    <>
      <Link
        href={`/plateforme/base-de-donnees/${name}`}
        prefetch={false}
        className="inline-flex min-h-8 items-center break-all font-mono text-xs font-semibold text-accent hover:underline pointer-coarse:min-h-11"
      >
        {name}
      </Link>
      {role && <span className="block text-xs text-muted">{shortRole(role)}</span>}
    </>
  );
}

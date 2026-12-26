/** Page Équipe : tris, statuts et présentation communs (voir `page.tsx`). */
import { type Role } from "@/lib/auth/permissions";

export const SORTS = { nom: "Tri par nom", prenom: "Tri par prénom", matricule: "Tri par matricule" } as const;
export const STATUSES = {
  actifs: "Utilisateurs actifs",
  sortis: "Utilisateurs sortis",
  tous: "Tous les utilisateurs",
} as const;
export const LEAD_ROLES: readonly Role[] = ["owner", "admin", "director", "manager"];
export const initials = (a: string, b: string) => `${a.trim()[0] ?? ""}${b.trim()[0] ?? ""}`.toUpperCase() || "?";
export const filterClass = "h-11 w-full rounded-full px-4 text-sm";

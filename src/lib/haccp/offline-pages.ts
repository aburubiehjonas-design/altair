/** Écrans qui gardent une saisie sans réseau : préparés d'avance par public/sw.js (même liste que HACCP_KEPT). */
export const HACCP_OFFLINE_PAGES = [
  "/haccp",
  "/haccp/releves",
  "/haccp/nettoyage",
  "/haccp/huiles",
  "/haccp/refroidissement",
  "/haccp/checklists",
] as const;

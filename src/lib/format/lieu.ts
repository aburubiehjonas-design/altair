/**
 * « à » devant le nom d'un restaurant : « au Bistrot du Port » (Le Bistrot du Port), « aux Halles » (Les Halles), « à La Table »,
 * « à Brasserie Martin ». Les alertes et les e-mails écrivaient « à Le Bistrot » ou « au Le Bistrot ».
 */
export function aLieu(nom: string): string {
  const n = nom.trim();
  const m = /^(le|les)\s+(?=\S)/i.exec(n);
  if (!m) return `à ${n}`;
  return `${m[1]!.toLowerCase() === "le" ? "au" : "aux"} ${n.slice(m[0].length)}`;
}

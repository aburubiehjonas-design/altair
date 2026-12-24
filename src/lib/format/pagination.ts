/** Page demandée dans l'adresse (« ?p=2 »), toujours ramenée entre 1 et la dernière page. */
export function pageDemandee(param: string | string[] | undefined, total: number, taille: number) {
  const pages = Math.max(1, Math.ceil(total / taille));
  const demandee = Number.parseInt((Array.isArray(param) ? param[0] : param) ?? "", 10);
  const page = Math.min(pages, Math.max(1, Number.isFinite(demandee) ? demandee : 1));
  return { page, pages, debut: (page - 1) * taille };
}

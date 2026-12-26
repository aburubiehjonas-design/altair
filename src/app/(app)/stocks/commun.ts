/** Page Stock : date et seuil communs à ses blocs. */
export const day = (d: string) => d.split("-").reverse().join("/");
/** Sans mouvement depuis plus de… jours. */
export const STALE_DAYS = 90;

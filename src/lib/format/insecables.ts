/** Espaces insécables du français : un guillemet ou un deux-points ne se retrouve jamais seul en bout ou en début de ligne. */
export const insecables = (s: string) => s.replace(/([«›]) /g, "$1\u00a0").replace(/ ([»:;!?%€])/g, "\u00a0$1");

/**
 * Petit cache en mémoire avec durée de vie et taille bornée (audit Finance F-23, F-25, v0.460).
 * Les entrées expirées sont retirées à chaque écriture ; au-delà de `max`, les plus anciennes partent.
 * Propre à un processus : deux copies du serveur ont chacune le leur (ADR-277), au pire une lecture de plus.
 */
export class TtlCache<V> {
  private readonly map = new Map<string, { at: number; value: V }>();
  constructor(
    private readonly ttlMs: number,
    private readonly max = 200,
  ) {}

  get(key: string, now = Date.now()): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (now - hit.at >= this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V, now = Date.now()): void {
    for (const [k, v] of this.map) if (now - v.at >= this.ttlMs) this.map.delete(k);
    this.map.delete(key);
    this.map.set(key, { at: now, value });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  get size(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
}

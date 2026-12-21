/** Suite pseudo-aléatoire (xorshift32) : la même graine redonne toujours les mêmes tirages. */
export class Random {
  private state: number;

  constructor(seed: number) {
    // L'état nul ne donnerait que des zéros.
    this.state = seed | 0 || 1;
  }

  /** Entier de 0 à `n` - 1. */
  int(n: number): number {
    this.state ^= this.state << 13;
    this.state ^= this.state >>> 17;
    this.state ^= this.state << 5;
    return (this.state >>> 0) % n;
  }

  /** Vrai une fois sur `n`. */
  oneIn(n: number): boolean {
    return this.int(n) === 0;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)];
  }

  /** De `min` à `max` éléments. */
  list<T>(min: number, max: number, make: () => T): T[] {
    return Array.from({ length: min + this.int(max - min + 1) }, make);
  }

  /** Élément tiré selon son poids. */
  weighted<T extends { weight: number }>(items: readonly T[]): T {
    let left = this.int(items.reduce((sum, item) => sum + item.weight, 0));
    return items.find((item) => (left -= item.weight) < 0)!;
  }
}

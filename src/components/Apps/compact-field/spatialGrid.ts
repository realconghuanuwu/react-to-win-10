/**
 * Lightweight 2D spatial hash grid for O(1) neighborhood queries over static world colliders and plants.
 */
export class SpatialGrid<T extends { x: number; z: number }> {
  private readonly invCell: number;
  private readonly cells = new Map<number, T[]>();

  constructor(cellSize = 12) {
    this.invCell = 1 / cellSize;
  }

  private key(cx: number, cz: number): number {
    // Pack signed integer grid coords (-512..511) into a safe 32-bit key
    return ((cx + 512) << 12) | (cz + 512);
  }

  insert(item: T) {
    const cx = Math.floor(item.x * this.invCell);
    const cz = Math.floor(item.z * this.invCell);
    const k = this.key(cx, cz);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push(item);
  }

  queryRadius(x: number, z: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const minCx = Math.floor((x - radius) * this.invCell);
    const maxCx = Math.floor((x + radius) * this.invCell);
    const minCz = Math.floor((z - radius) * this.invCell);
    const maxCz = Math.floor((z + radius) * this.invCell);

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.cells.get(this.key(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          out.push(bucket[i]);
        }
      }
    }
    return out;
  }

  clear() {
    this.cells.clear();
  }
}

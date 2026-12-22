export interface SparseCSR {
  readonly n: number;
  readonly rowPtr: Int32Array;
  readonly colIdx: Int32Array;
  readonly values: Float64Array;
}

export function fromRows(rows: readonly ReadonlyMap<number, number>[]): SparseCSR {
  const rowPtr = new Int32Array(rows.length + 1);
  for (let i = 0; i < rows.length; i++) rowPtr[i + 1] = rowPtr[i]! + rows[i]!.size;
  const colIdx = new Int32Array(rowPtr[rows.length]!);
  const values = new Float64Array(colIdx.length);
  rows.forEach((row, i) => {
    let at = rowPtr[i]!;
    for (const j of [...row.keys()].sort((a, b) => a - b)) {
      colIdx[at] = j;
      values[at++] = row.get(j)!;
    }
  });
  return { n: rows.length, rowPtr, colIdx, values };
}

export function multiply(a: SparseCSR, x: Float64Array, out: Float64Array = new Float64Array(a.n)): Float64Array {
  const { rowPtr, colIdx, values } = a;
  for (let i = 0; i < a.n; i++) {
    let sum = 0;
    for (let k = rowPtr[i]!, end = rowPtr[i + 1]!; k < end; k++) sum += values[k]! * x[colIdx[k]!]!;
    out[i] = sum;
  }
  return out;
}

/** M + scale K. An isolated vertex also receives its positive mass diagonal. */
export function diffusionMatrix(k: SparseCSR, mass: Float64Array, scale: number): SparseCSR {
  const values = Float64Array.from(k.values, w => w * scale);
  let missing=false;
  for (let i = 0; i < k.n; i++) {
    let found=false;
    for (let j = k.rowPtr[i]!; j < k.rowPtr[i + 1]!; j++) {
      if (k.colIdx[j] === i) { values[j] = values[j]! + mass[i]!;found=true;break; }
    }
    if(!found)missing=true;
  }
  if(missing){
    return fromRows(Array.from({length:k.n},(_,i)=>{
      const row=new Map<number,number>();for(let j=k.rowPtr[i]!;j<k.rowPtr[i+1]!;j++)row.set(k.colIdx[j]!,values[j]!);
      if(!row.has(i))row.set(i,mass[i]!);return row;
    }));
  }
  return { ...k, values };
}

export interface SolveOptions {
  initial?: Float64Array;
  fixed?: Uint8Array;
  tolerance?: number;
  maxIterations?: number;
}

/** IC(0) in unit-lower LDLᵀ form, with the original lower sparsity pattern. */
function incompleteCholesky(a: SparseCSR) {
  const row = new Int32Array(a.n + 1), col: number[] = [], lower: number[] = [];
  const inverse = new Float64Array(a.n);
  for (let i = 0; i < a.n; i++) {
    let diagonal = 0, pivot = 0;
    for (let at = a.rowPtr[i]!; at < a.rowPtr[i + 1]!; at++) {
      const j = a.colIdx[at]!;
      if (j === i) { diagonal = a.values[at]!; break; }
      let v = a.values[at]!, p = row[i]!, q = row[j]!;
      while (p < col.length && q < row[j + 1]!) {
        const u = col[p]!, w = col[q]!;
        if (u === w) { v -= lower[p++]! * lower[q++]! / inverse[u]!; }
        else if (u < w) p++;
        else q++;
      }
      const lij = v * inverse[j]!;
      pivot += v * lij;
      col.push(j);
      lower.push(lij);
    }
    // Only the preconditioner is shifted when a component has an exact null pivot.
    inverse[i] = 1 / Math.max(diagonal - pivot, diagonal * 1e-6);
    row[i + 1] = col.length;
  }
  const columns = Int32Array.from(col), values = Float64Array.from(lower);
  return (r: Float64Array, z: Float64Array) => {
    for (let i = 0; i < a.n; i++) {
      let x = r[i]!;
      for (let k = row[i]!; k < row[i + 1]!; k++) x -= values[k]! * z[columns[k]!]!;
      z[i] = x;
    }
    for (let i = 0; i < a.n; i++) z[i] = z[i]! * inverse[i]!;
    for (let i = a.n - 1; i >= 0; i--) {
      const x = z[i]!;
      for (let k = row[i]!; k < row[i + 1]!; k++) {
        const j = columns[k]!;
        z[j] = z[j]! - values[k]! * x;
      }
    }
  };
}

/** Reusable PCG workspace. Fixed vertices keep the initial Dirichlet data. */
export class PCGSolver {
  private readonly invDiag: Float64Array;
  private readonly r: Float64Array;
  private readonly p: Float64Array;
  private readonly ap: Float64Array;
  private readonly z: Float64Array;
  private readonly factor?: ReturnType<typeof incompleteCholesky>;

  constructor(readonly matrix: SparseCSR, preconditioner: 'jacobi' | 'ic0' | ((r:Float64Array,z:Float64Array)=>void) = 'jacobi') {
    const { n, rowPtr, colIdx, values } = matrix;
    this.invDiag = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let diag = 0;
      for (let j = rowPtr[i]!; j < rowPtr[i + 1]!; j++) if (colIdx[j] === i) diag = values[j]!;
      if (!(diag > 0 && Number.isFinite(diag))) throw new RangeError('PCG requires a finite positive diagonal');
      this.invDiag[i] = 1 / diag;
    }
    this.r = new Float64Array(n);
    this.p = new Float64Array(n);
    this.ap = new Float64Array(n);
    this.z = new Float64Array(n);
    if (typeof preconditioner === 'function') this.factor=preconditioner;
    else if (preconditioner === 'ic0') this.factor = incompleteCholesky(matrix);
  }

  private precondition(fixed?: Uint8Array) {
    const { r, z, invDiag } = this;
    if (this.factor) this.factor(r, z);
    else for (let i = 0; i < r.length; i++) z[i] = r[i]! * invDiag[i]!;
    let rz = 0;
    for (let i = 0; i < r.length; i++) {
      if (fixed?.[i]) z[i] = 0;
      rz += r[i]! * z[i]!;
    }
    return rz;
  }

  solve(rhs: Float64Array, options: SolveOptions = {}) {
    const { matrix, r, p, ap, z } = this;
    const n = matrix.n;
    const { initial, fixed, tolerance = 1e-9, maxIterations = Math.max(64, n) } = options;
    if (rhs.length !== n || (initial && initial.length !== n) || (fixed && fixed.length !== n)) {
      throw new RangeError('PCG vector size mismatch');
    }
    const x = initial?.slice() ?? new Float64Array(n);
    if (initial) multiply(matrix, x, ap);
    let rhsScale = 0;
    for (let i = 0; i < n; i++) {
      r[i] = fixed?.[i] ? 0 : rhs[i]! - (initial ? ap[i]! : 0);
      rhsScale += rhs[i]! * rhs[i]! * this.invDiag[i]!;
    }
    let rz = this.precondition(fixed);
    p.set(z);
    const target = Math.max(rz * tolerance * tolerance, rhsScale * (8 * Number.EPSILON) ** 2);
    let iterations = 0;
    while (rz > target && iterations < maxIterations) {
      multiply(matrix, p, ap);
      let curvature = 0;
      for (let i = 0; i < n; i++) curvature += p[i]! * ap[i]!;
      if (!(curvature > 0)) throw new Error('PCG encountered a non-positive search direction');
      const alpha = rz / curvature;
      for (let i = 0; i < n; i++) {
        x[i] = x[i]! + alpha * p[i]!;
        r[i] = fixed?.[i] ? 0 : r[i]! - alpha * ap[i]!;
      }
      const next = this.precondition(fixed);
      const beta = next / rz;
      for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
      rz = next;
      iterations++;
    }
    if (!(rz <= target)) throw new Error('PCG failed to converge');
    return { x, iterations };
  }
}

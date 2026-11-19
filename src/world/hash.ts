/** 決定性雜湊與 PRNG（B18；純函式、無 import）。
 *
 *  用途：地牢是否生成、中心偏移、高度、生怪磚種類、戰利品。**同 seed＋座標必須
 *  永遠同結果**；不得使用 `Math.random`，也不依賴平台特有的浮點行為。
 *
 *  `hash32` 以 32-bit FNV-1a 依序吃四個整數（各 4 bytes、little-endian），
 *  再做一次 murmur3 的 avalanche finalizer；非有限輸入先轉成 0（NaN 不會汙染
 *  輸出）。負數以 uint32 位模式參與混合，因此 `-1` 與 `1` 會得到不同結果。 */

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const UINT32_RANGE = 2 ** 32;

/** 非有限 → 0；其餘截斷成整數（與設計「四位整數混合」一致）。 */
function toInt(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

/** FNV-1a：吃一個 byte。 */
function mixByte(hash: number, byte: number): number {
  return Math.imul((hash ^ byte) >>> 0, FNV_PRIME) >>> 0;
}

/** FNV-1a：吃一個整數的 4 個 bytes（little-endian）。 */
function mixInt(hash: number, value: number): number {
  const v = toInt(value);
  let h = hash;
  h = mixByte(h, v & 0xff);
  h = mixByte(h, (v >>> 8) & 0xff);
  h = mixByte(h, (v >>> 16) & 0xff);
  h = mixByte(h, (v >>> 24) & 0xff);
  return h;
}

/** 四個整數 → uint32（0..2^32−1）。純函式、對任何 number 輸入都不拋錯。 */
export function hash32(a: number, b: number, c: number, d: number): number {
  let h = FNV_OFFSET_BASIS;
  h = mixInt(h, a);
  h = mixInt(h, b);
  h = mixInt(h, c);
  h = mixInt(h, d);
  // murmur3 finalizer：打散 FNV 的位元相關性（coordinates／seed／salt 彼此分離）。
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** `hash32 / 2^32` → [0, 1)。0 可能出現，1 不可能（uint32 最大值 < 2^32）。 */
export function hashUnit(a: number, b: number, c: number, d: number): number {
  return hash32(a, b, c, d) / UINT32_RANGE;
}

/** 標準 mulberry32 PRNG；回傳 [0, 1) 的決定性序列。 */
export function mulberry32(seed: number): () => number {
  let state = toInt(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t ^= (t + Math.imul(t ^ (t >>> 7), t | 61)) >>> 0;
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  };
}

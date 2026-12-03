import { describe, expect, it } from 'vitest';
import { ALL_ITEM_IDS, maxStack, type ItemId, type ItemStack } from '../core/items';
import { BLOCK } from './blocks';
import { CHUNK_HEIGHT, CHUNK_SIZE, chunkIndex } from './chunk';
import {
  DUNGEON_CHANCE,
  applyDungeon,
  dungeonAt,
  dungeonChestLoot,
  placeDungeonFurniture,
  type Dungeon,
} from './dungeon';
import { spawnerKindAt } from './spawners';
import { surfaceHeight } from './terrain-noise';

// ---- helpers -------------------------------------------------------------

/** 螺旋掃描（半徑 <64 區塊），回傳第一個符合條件的地牢（brief 的 findDungeon）。 */
function findDungeon(seed: number, want: (d: Dungeon) => boolean = () => true): Dungeon {
  for (let r = 0; r < 64; r++) {
    for (let cz = -r; cz <= r; cz++) {
      for (let cx = -r; cx <= r; cx++) {
        if (Math.max(Math.abs(cx), Math.abs(cz)) !== r) continue;
        const d = dungeonAt(seed, cx, cz);
        if (d && want(d)) return d;
      }
    }
  }
  throw new Error('no dungeon found');
}

/** 找一個確定沒有地牢的區塊（機率約 47/48，前幾塊就會中）。 */
function findEmptyChunk(seed: number): { cx: number; cz: number } {
  for (let cz = 0; cz < 64; cz++) {
    for (let cx = 0; cx < 64; cx++) {
      if (!dungeonAt(seed, cx, cz)) return { cx, cz };
    }
  }
  throw new Error('no empty chunk found');
}

/** 測試用區塊資料：全部填 STONE；y=200 的 marker 由各測試自行設定。 */
function stoneChunk(): Uint8Array {
  const data = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT);
  data.fill(BLOCK.STONE);
  return data;
}

const localX = (d: Dungeon, wx: number): number => wx - d.cx * CHUNK_SIZE;
const localZ = (d: Dungeon, wz: number): number => wz - d.cz * CHUNK_SIZE;
const at = (data: Uint8Array, d: Dungeon, wx: number, wy: number, wz: number): number =>
  data[chunkIndex(localX(d, wx), wy, localZ(d, wz))];

const LOOT_RANGES: Partial<Record<ItemId, readonly [number, number]>> = {
  // 稀有（永遠 1 件）
  diamond: [1, 1],
  // gold_ingot 兩邊都可能是：稀有永遠 1 件、普通 1–2（設計 §5 把金錠列入普通表）
  // → 同一箱出現兩疊金錠是合法結果，所以允許區間取聯集 1..2。
  gold_ingot: [1, 2],
  // 普通（設計 §5 的 min..max；iron_ingot／gold_ingot 也可能是稀有 1 件 → 1..2）
  coal: [1, 4],
  bread: [1, 2],
  arrow: [2, 6],
  bone: [1, 3],
  string: [1, 3],
  gunpowder: [1, 2],
  apple: [1, 2],
  leather: [1, 3],
  iron_ingot: [1, 2],
};

// ---- dungeonAt -----------------------------------------------------------

describe('dungeonAt', () => {
  it('is deterministic for the same seed and chunk', () => {
    const d = findDungeon(1337);
    expect(dungeonAt(1337, d.cx, d.cz)).toEqual(d);
    expect(dungeonAt(1337, d.cx, d.cz)).toEqual(dungeonAt(1337, d.cx, d.cz));
    expect(DUNGEON_CHANCE).toBeCloseTo(1 / 48, 12);
  });

  it('returns null for non-finite seeds and non-integer chunk coordinates', () => {
    expect(dungeonAt(Number.NaN, 0, 0)).toBeNull();
    expect(dungeonAt(Number.POSITIVE_INFINITY, 0, 0)).toBeNull();
    expect(dungeonAt(Number.NEGATIVE_INFINITY, 0, 0)).toBeNull();
    expect(dungeonAt(Number.NaN, 3, -2)).toBeNull();
    expect(dungeonAt(1337, 1.5, 0)).toBeNull();
    expect(dungeonAt(1337, 0, 1.5)).toBeNull();
    expect(dungeonAt(1337, Number.NaN, 0)).toBeNull();
    expect(dungeonAt(1337, 0, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('finds at least one dungeon in a 64x64 scan and keeps it inside one chunk', () => {
    for (const seed of [1337, 42, 2026]) {
      const d = findDungeon(seed);
      const baseX = d.cx * CHUNK_SIZE;
      const baseZ = d.cz * CHUNK_SIZE;
      expect(d.x - 3).toBeGreaterThanOrEqual(baseX);
      expect(d.x + 3).toBeLessThanOrEqual(baseX + CHUNK_SIZE - 1);
      expect(d.z - 3).toBeGreaterThanOrEqual(baseZ);
      expect(d.z + 3).toBeLessThanOrEqual(baseZ + CHUNK_SIZE - 1);

      expect(d.y).toBeGreaterThanOrEqual(8);
      expect(d.y).toBeLessThanOrEqual(36);

      // 家具：生怪磚在中心、兩個箱子在對角，且都在房間內部。
      expect(d.spawner).toEqual({ x: d.x, y: d.y + 1, z: d.z });
      expect(d.chests).toHaveLength(2);
      const [c1, c2] = d.chests;
      expect(c1).toEqual({ x: d.x - 2, y: d.y + 1, z: d.z - 2 });
      expect(c2).toEqual({ x: d.x + 2, y: d.y + 1, z: d.z + 2 });
      expect(c1).not.toEqual(c2);
      for (const f of [d.spawner, c1, c2]) {
        expect(Math.abs(f.x - d.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(f.z - d.z)).toBeLessThanOrEqual(2);
        expect(f.y).toBeGreaterThanOrEqual(d.y + 1);
        expect(f.y).toBeLessThanOrEqual(d.y + 3);
      }

      // 種類由生怪磚座標決定，且一定是四種敵對之一。
      expect(d.kind).toBe(spawnerKindAt(seed, d.spawner.x, d.spawner.y, d.spawner.z));
      expect(['zombie', 'skeleton', 'spider', 'creeper']).toContain(d.kind);

      // 房間頂端（y+4）必須低於腳下 7×7 的最低地表至少 2 格。
      let minSurface = Number.POSITIVE_INFINITY;
      for (let wx = d.x - 3; wx <= d.x + 3; wx++) {
        for (let wz = d.z - 3; wz <= d.z + 3; wz++) {
          minSurface = Math.min(minSurface, surfaceHeight(wx, wz, seed));
        }
      }
      expect(d.y + 4).toBeLessThan(minSurface - 1);
    }
  });

  it('returns null for some chunks and bounds every accepted room to y=8..36', () => {
    // 同一個種子平面必須同時出現「無地牢」與「有地牢」；有地牢者 y 一律在界內。
    let sawNull = false;
    let sawDungeon = false;
    for (let cz = 0; cz < 32; cz++) {
      for (let cx = 0; cx < 32; cx++) {
        const d = dungeonAt(12345, cx, cz);
        if (!d) {
          sawNull = true;
          continue;
        }
        sawDungeon = true;
        expect(d.y).toBeGreaterThanOrEqual(8);
        expect(d.y).toBeLessThanOrEqual(36);
      }
    }
    expect(sawNull).toBe(true);
    expect(sawDungeon).toBe(true);
  });
});

// ---- applyDungeon --------------------------------------------------------

describe('applyDungeon', () => {
  it('carves the 7x7x5 cobble shell and 5x5x3 air room with local chunk indices', () => {
    const d = findDungeon(1337);
    const data = stoneChunk();
    const markerIndex = chunkIndex(1, 200, 1);
    data[markerIndex] = BLOCK.GOLD_ORE;

    expect(applyDungeon(data, d.cx, d.cz, 1337)).toEqual(d);

    // 外殼：底面與頂面的對角都是鵝卵石。
    expect(at(data, d, d.x - 3, d.y, d.z - 3)).toBe(BLOCK.COBBLE);
    expect(at(data, d, d.x + 3, d.y + 4, d.z + 3)).toBe(BLOCK.COBBLE);
    expect(at(data, d, d.x + 3, d.y, d.z - 3)).toBe(BLOCK.COBBLE);
    expect(at(data, d, d.x - 3, d.y + 4, d.z + 3)).toBe(BLOCK.COBBLE);

    // 內部：房間 x±2、z±2、y+1..y+3 全是空氣。
    expect(at(data, d, d.x, d.y + 2, d.z)).toBe(BLOCK.AIR);
    expect(at(data, d, d.x - 2, d.y + 1, d.z - 2)).toBe(BLOCK.AIR);
    expect(at(data, d, d.x + 2, d.y + 3, d.z + 2)).toBe(BLOCK.AIR);

    // 外殼以外不受影響；y=200 的 marker 不變。
    expect(at(data, d, d.x, d.y + 5, d.z)).toBe(BLOCK.STONE);
    expect(at(data, d, d.x, d.y - 1, d.z)).toBe(BLOCK.STONE);
    expect(data[markerIndex]).toBe(BLOCK.GOLD_ORE);
  });

  it('returns null and leaves data untouched when the chunk has no dungeon', () => {
    const empty = findEmptyChunk(1337);
    const data = stoneChunk();
    const before = data.slice();
    expect(applyDungeon(data, empty.cx, empty.cz, 1337)).toBeNull();
    expect(data).toEqual(before);
  });
});

// ---- placeDungeonFurniture ----------------------------------------------

describe('placeDungeonFurniture', () => {
  it('writes the spawner and two dungeon chests and floors each with cobble', () => {
    const d = findDungeon(1337);
    const data = stoneChunk();
    placeDungeonFurniture(data, d);

    expect(at(data, d, d.spawner.x, d.spawner.y, d.spawner.z)).toBe(BLOCK.MONSTER_SPAWNER);
    for (const c of d.chests) {
      expect(at(data, d, c.x, c.y, c.z)).toBe(BLOCK.DUNGEON_CHEST);
      // 家具下方（y）一律補鵝卵石地板（原始資料是石頭 → 可分辨）。
      expect(at(data, d, c.x, c.y - 1, c.z)).toBe(BLOCK.COBBLE);
    }
    expect(at(data, d, d.spawner.x, d.spawner.y - 1, d.spawner.z)).toBe(BLOCK.COBBLE);
  });
});

// ---- dungeonChestLoot ----------------------------------------------------

describe('dungeonChestLoot', () => {
  it('returns deterministic 27-slot loot with 4-6 allowed stacks', () => {
    const d = findDungeon(1337);
    for (const c of d.chests) {
      const first = dungeonChestLoot(1337, c.x, c.y, c.z);
      const second = dungeonChestLoot(1337, c.x, c.y, c.z);
      expect(first).not.toBeNull();
      expect(first).toEqual(second);
      expect(first).toHaveLength(27);

      const slots = first as Array<ItemStack | null>;
      const stacks = slots.filter((s): s is ItemStack => s !== null);
      expect(stacks.length).toBeGreaterThanOrEqual(4);
      expect(stacks.length).toBeLessThanOrEqual(6);

      // 每疊佔一格（陣列索引本就不重複，這裡釘住「一格一疊」）。
      const occupied = slots.flatMap((s, index) => (s === null ? [] : [index]));
      expect(new Set(occupied).size).toBe(occupied.length);

      let rare = 0;
      for (const s of stacks) {
        expect(ALL_ITEM_IDS).toContain(s.item);
        expect(s.count).toBeGreaterThanOrEqual(1);
        expect(s.count).toBeLessThanOrEqual(maxStack(s.item));

        // 只允許 brief 指定的戰利品，且數量落在指定區間。
        const range = LOOT_RANGES[s.item];
        expect(range, `unexpected dungeon loot item: ${s.item}`).toBeDefined();
        if (range) {
          expect(s.count).toBeGreaterThanOrEqual(range[0]);
          expect(s.count).toBeLessThanOrEqual(range[1]);
        }
        if (s.item === 'diamond' || s.item === 'gold_ingot' || s.item === 'iron_ingot') {
          rare++;
        }
      }
      expect(rare).toBeGreaterThanOrEqual(1);
    }
  });

  it('uses floor() chunk math for negative world coordinates', () => {
    const d = findDungeon(1337, (candidate) => candidate.cx < 0 && candidate.cz < 0);
    expect(d.x).toBeLessThan(0);
    expect(d.z).toBeLessThan(0);
    for (const c of d.chests) {
      expect(dungeonChestLoot(1337, c.x, c.y, c.z)).not.toBeNull();
    }
  });

  it('offers gold_ingot as a COMMON stack (rare gold is always count 1)', () => {
    // 設計 §5 的 10 種普通物含金錠（1–2）；稀有那一份也可能是金錠但永遠 1 件。
    // → 「數量 > 1 的金錠」只可能來自普通表，這是最直接的判據。
    // 掃描真實地牢箱座標（`dungeonAt`＋`dungeonChestLoot`，無 mock）：5 個種子 ×
    // 半徑 <24 區塊的環狀範圍，找到即提早結束（普通表 10 種 × 每箱 3–5 件，樣本夠大）。
    const seeds = [1337, 42, 2026, 7, 99991];
    let scannedChests = 0;
    let goldStacks = 0;
    let goldCommon: { count: number; seed: number; coord: { x: number; y: number; z: number } } | null = null;
    for (const seed of seeds) {
      outer: for (let r = 0; r < 24; r++) {
        for (let cz = -r; cz <= r; cz++) {
          for (let cx = -r; cx <= r; cx++) {
            if (Math.max(Math.abs(cx), Math.abs(cz)) !== r) continue;
            const d = dungeonAt(seed, cx, cz);
            if (!d) continue;
            for (const c of d.chests) {
              const slots = dungeonChestLoot(seed, c.x, c.y, c.z);
              if (!slots) continue;
              scannedChests++;
              for (const s of slots) {
                if (!s || s.item !== 'gold_ingot') continue;
                goldStacks++;
                if (s.count > 1) {
                  goldCommon = { count: s.count, seed, coord: { x: c.x, y: c.y, z: c.z } };
                  break outer;
                }
              }
            }
          }
        }
      }
    }
    expect(goldCommon).not.toBeNull();
    // 真的抽到才算數：數量必須是普通表的 2（1 的話與稀有那一份無法區分）。
    const found = goldCommon as { count: number; seed: number; coord: { x: number; y: number; z: number } };
    expect(found.count).toBe(2);
    expect(found.coord.y).toBeGreaterThanOrEqual(8);
    // 掃描樣本量記錄（避免有人把斷言改成恆真；找到即提早結束，故只取下限）。
    expect(scannedChests).toBeGreaterThanOrEqual(10);
    expect(goldStacks).toBeGreaterThanOrEqual(1);
    // 掃描結果（vitest stdout）：供人確認這斷言真的踩到金錠，不是空轉。
    console.log(
      `  gold common stack: seed=${found.seed} coord=${JSON.stringify(found.coord)}` +
        ` count=${found.count} (scanned ${scannedChests} chests, ${goldStacks} gold stacks)`,
    );
  });

  it('returns null for every coordinate that is not exactly a chest of that dungeon', () => {
    const d = findDungeon(1337);
    const c = d.chests[0];

    // 生怪磚 → 不是箱子。
    expect(dungeonChestLoot(1337, d.spawner.x, d.spawner.y, d.spawner.z)).toBeNull();
    // 箱子座標但錯 y。
    expect(dungeonChestLoot(1337, c.x, c.y + 1, c.z)).toBeNull();
    expect(dungeonChestLoot(1337, c.x, c.y - 1, c.z)).toBeNull();
    // 同一區塊內、但不在兩個箱子的位置上。
    expect(dungeonChestLoot(1337, d.x, d.y + 1, d.z + 2)).toBeNull();
    // 沒有地牢的區塊。
    const empty = findEmptyChunk(1337);
    expect(dungeonChestLoot(1337, empty.cx * CHUNK_SIZE + 8, 20, empty.cz * CHUNK_SIZE + 8)).toBeNull();
    // 非法／小數座標、非有限 seed。
    expect(dungeonChestLoot(1337, c.x + 0.5, c.y, c.z)).toBeNull();
    expect(dungeonChestLoot(1337, c.x, c.y, c.z + 0.5)).toBeNull();
    expect(dungeonChestLoot(1337, Number.NaN, c.y, c.z)).toBeNull();
    expect(dungeonChestLoot(1337, c.x, Number.POSITIVE_INFINITY, c.z)).toBeNull();
    expect(dungeonChestLoot(Number.NaN, c.x, c.y, c.z)).toBeNull();
    expect(dungeonChestLoot(Number.POSITIVE_INFINITY, c.x, c.y, c.z)).toBeNull();
  });
});

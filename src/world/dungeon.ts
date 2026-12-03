/** 地牢生成與戰利品（B18；純邏輯、無 Three／DOM）。
 *
 *  每個區塊獨立抽一次「是否有地牢」；同 seed＋區塊座標永遠同結果，因此重開遊戲
 *  不需要把地牢寫進存檔。房間是 7×7×5 的鵝卵石外殼、5×5×3 的空氣內部，中心
 *  固定在區塊內 3..12，保證整個外殼落在同一個區塊（`applyDungeon` 只寫 local
 *  座標）。家具（生怪磚／兩個地牢箱）由 Task 4 在洞穴與礦石之後才放，避免被
 *  洞穴挖掉。戰利品只由 seed＋箱子座標決定（`dungeonChestLoot`），開箱後箱子
 *  轉普通箱子，重開不會重骰。
 *
 *  本檔不得 import Three／DOM，也不 import `block-entities`（避免把掉落系統
 *  拉進世界生成）；`ItemStack`／`ItemId` 只做 type import。
 */
import type { ItemId, ItemStack } from '../core/items';
import type { HostileKind } from './b9-spawn';
import { BLOCK } from './blocks';
import { CHUNK_SIZE, chunkIndex } from './chunk';
import { hash32, hashUnit, mulberry32 } from './hash';
import { spawnerKindAt } from './spawners';
import { surfaceHeight } from './terrain-noise';

/** 每區塊生成地牢的機率（設計 §5）。 */
export const DUNGEON_CHANCE = 1 / 48;

/** 外殼半寬（x±3／z±3）與高度（y..y+4）；內部半寬 2、高度 3。 */
const SHELL_HALF = 3;
const SHELL_HEIGHT = 5;
const ROOM_HALF = 2;
const ROOM_HEIGHT = 3;

/** 地牢中心可用的 y 範圍與離地表的最小淨空。 */
const MIN_Y = 8;
const MAX_Y = 36;
const SURFACE_CLEARANCE = 6;

/** 中心在區塊內的偏移範圍（3..12 → 7×7 外殼剛好塞進 16×16 區塊）。 */
const CENTER_OFFSET_MIN = 3;
const CENTER_OFFSET_SPAN = 10;

/** 稀有戰利品：鑽石 40%／金錠 30%／鐵錠 30%，永遠 1 件。 */
const RARE_CHANCE_DIAMOND = 0.4;
const RARE_CHANCE_GOLD = 0.7;

/** 普通戰利品表（設計 §5：煤炭、麵包、箭、骨頭、線、火藥、蘋果、皮革、鐵錠、金錠
 *  —— 共 10 種；均勻抽選，數量為 min..max）。
 *
 *  **金錠同時是可抽的普通物（1–2）**：稀有物那一份也可能是金錠（永遠 1 件），
 *  所以同一箱裡出現兩疊金錠是合法結果。 */
const COMMON_LOOT: ReadonlyArray<{ item: ItemId; min: number; max: number }> = [
  { item: 'coal', min: 1, max: 4 },
  { item: 'bread', min: 1, max: 2 },
  { item: 'arrow', min: 2, max: 6 },
  { item: 'bone', min: 1, max: 3 },
  { item: 'string', min: 1, max: 3 },
  { item: 'gunpowder', min: 1, max: 2 },
  { item: 'apple', min: 1, max: 2 },
  { item: 'leather', min: 1, max: 3 },
  { item: 'iron_ingot', min: 1, max: 2 },
  { item: 'gold_ingot', min: 1, max: 2 },
];

/** 箱子格數（主背包 3×9；`dungeonChestLoot` 回傳固定長度的陣列）。 */
const CHEST_SLOTS = 27;

export interface Dungeon {
  cx: number;
  cz: number;
  /** 房間外殼中心（世界方塊座標）。 */
  x: number;
  y: number;
  z: number;
  /** 生怪磚種類（由生怪磚座標決定）。 */
  kind: HostileKind;
  spawner: { x: number; y: number; z: number };
  /** 固定 2 個（對角）。 */
  chests: Array<{ x: number; y: number; z: number }>;
}

/** 依 seed＋區塊座標產生地牢；沒有地牢或輸入非法時回傳 null。
 *  中心偏移／高度／種類全部由 `hashUnit` 導出，同輸入永遠同結果。 */
export function dungeonAt(seed: number, cx: number, cz: number): Dungeon | null {
  if (!Number.isFinite(seed) || !Number.isInteger(cx) || !Number.isInteger(cz)) return null;
  if (hashUnit(seed, cx, cz, 0xd06e) >= DUNGEON_CHANCE) return null;

  const x =
    cx * CHUNK_SIZE +
    CENTER_OFFSET_MIN +
    Math.floor(hashUnit(seed, cx, cz, 0xd06f) * CENTER_OFFSET_SPAN);
  const z =
    cz * CHUNK_SIZE +
    CENTER_OFFSET_MIN +
    Math.floor(hashUnit(seed, cx, cz, 0xd070) * CENTER_OFFSET_SPAN);

  let minSurface = Number.POSITIVE_INFINITY;
  for (let wx = x - SHELL_HALF; wx <= x + SHELL_HALF; wx++) {
    for (let wz = z - SHELL_HALF; wz <= z + SHELL_HALF; wz++) {
      minSurface = Math.min(minSurface, surfaceHeight(wx, wz, seed));
    }
  }

  const maxY = Math.min(MAX_Y, minSurface - SURFACE_CLEARANCE);
  if (maxY < MIN_Y) return null;
  const y = MIN_Y + Math.floor(hashUnit(seed, cx, cz, 0xd071) * (maxY - MIN_Y + 1));

  return {
    cx,
    cz,
    x,
    y,
    z,
    kind: spawnerKindAt(seed, x, y + 1, z),
    spawner: { x, y: y + 1, z },
    chests: [
      { x: x - 2, y: y + 1, z: z - 2 },
      { x: x + 2, y: y + 1, z: z + 2 },
    ],
  };
}

/** 把地牢外殼（鵝卵石）與房間（空氣）寫進區塊資料；只寫本區塊 local 索引。
 *  回傳同一個 `Dungeon`（沒有地牢 → null，資料不動）。 */
export function applyDungeon(
  data: Uint8Array,
  cx: number,
  cz: number,
  seed: number,
): Dungeon | null {
  const dungeon = dungeonAt(seed, cx, cz);
  if (!dungeon) return null;

  const baseX = cx * CHUNK_SIZE;
  const baseZ = cz * CHUNK_SIZE;
  const { x, y, z } = dungeon;

  for (let wy = y; wy < y + SHELL_HEIGHT; wy++) {
    for (let wz = z - SHELL_HALF; wz <= z + SHELL_HALF; wz++) {
      for (let wx = x - SHELL_HALF; wx <= x + SHELL_HALF; wx++) {
        data[chunkIndex(wx - baseX, wy, wz - baseZ)] = BLOCK.COBBLE;
      }
    }
  }
  for (let wy = y + 1; wy < y + 1 + ROOM_HEIGHT; wy++) {
    for (let wz = z - ROOM_HALF; wz <= z + ROOM_HALF; wz++) {
      for (let wx = x - ROOM_HALF; wx <= x + ROOM_HALF; wx++) {
        data[chunkIndex(wx - baseX, wy, wz - baseZ)] = BLOCK.AIR;
      }
    }
  }
  return dungeon;
}

/** 放家具：先補三處家具下方的鵝卵石地板，再寫生怪磚與兩個地牢箱。
 *  必須在洞穴／礦石之後呼叫，否則家具會被挖掉（設計 §5 的生成順序）。 */
export function placeDungeonFurniture(data: Uint8Array, dungeon: Dungeon): void {
  const baseX = dungeon.cx * CHUNK_SIZE;
  const baseZ = dungeon.cz * CHUNK_SIZE;
  const write = (wx: number, wy: number, wz: number, id: number): void => {
    data[chunkIndex(wx - baseX, wy, wz - baseZ)] = id;
  };

  const furniture = [dungeon.spawner, ...dungeon.chests];
  for (const f of furniture) write(f.x, f.y - 1, f.z, BLOCK.COBBLE);

  write(dungeon.spawner.x, dungeon.spawner.y, dungeon.spawner.z, BLOCK.MONSTER_SPAWNER);
  for (const chest of dungeon.chests) {
    write(chest.x, chest.y, chest.z, BLOCK.DUNGEON_CHEST);
  }
}

/** 地牢箱戰利品：只有「真的是該區塊地牢的兩個箱子之一」才回傳 27 格陣列，
 *  其餘一律 null。內容＝1 件稀有物＋3–5 件普通物（普通表含金錠 1–2，
 *  見 `COMMON_LOOT`），放在不重複的格子。
 *  rng 呼叫順序固定（稀有 → 普通數量 → 每件普通物的種類／數量 → 依序抽格子），
 *  同 seed＋座標永遠同結果。 */
export function dungeonChestLoot(
  seed: number,
  x: number,
  y: number,
  z: number,
): Array<ItemStack | null> | null {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null;

  // 負座標必須用 floor（不是 trunc）才對應到正確的區塊。
  const cx = Math.floor(x / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  const dungeon = dungeonAt(seed, cx, cz);
  if (!dungeon) return null;
  const isChest = dungeon.chests.some((c) => c.x === x && c.y === y && c.z === z);
  if (!isChest) return null;

  // Task 2 的 `hash32` 只吃四個參數；計畫寫的第五個 salt（0x1007）在此以
  // 輸出 XOR 折入，保留 seed／座標完整輸入並把戰利品序列與其他用途分開。
  const rng = mulberry32(hash32(seed, x, y, z) ^ 0x1007);
  const stacks: ItemStack[] = [];

  const rareRoll = rng();
  const rareItem: ItemId =
    rareRoll < RARE_CHANCE_DIAMOND
      ? 'diamond'
      : rareRoll < RARE_CHANCE_GOLD
        ? 'gold_ingot'
        : 'iron_ingot';
  stacks.push({ item: rareItem, count: 1 });

  const commonCount = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < commonCount; i++) {
    const entry = COMMON_LOOT[Math.floor(rng() * COMMON_LOOT.length)];
    const count = entry.min + Math.floor(rng() * (entry.max - entry.min + 1));
    stacks.push({ item: entry.item, count });
  }

  const slots: Array<ItemStack | null> = new Array(CHEST_SLOTS).fill(null);
  for (const stack of stacks) {
    let slot = Math.floor(rng() * CHEST_SLOTS);
    while (slots[slot] !== null) slot = Math.floor(rng() * CHEST_SLOTS);
    slots[slot] = stack;
  }
  return slots;
}

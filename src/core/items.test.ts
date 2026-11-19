import { describe, it, expect } from 'vitest';
import {
  itemFromBlock,
  blockFromItem,
  stackFromBlock,
  stackName,
  maxStack,
  starterSlots,
  sanitizeStack,
  sanitizeSlots,
  sanitizeStackClamped,
  sanitizeSlotsClamped,
  ALL_ITEM_IDS,
  HOTBAR_SLOTS,
  MAIN_SLOTS,
  INVENTORY_SLOTS,
  type ItemId,
} from './items';
import { BLOCK, PLACEABLE, HOTBAR_DEFAULT } from '../world/blocks';
import { maxDurability } from './durability';

// Type-annotated: a missing union member fails `tsc --noEmit`.
const BLOCK_ITEMS: ItemId[] = [
  'grass', 'dirt', 'stone', 'cobblestone', 'oak_log', 'oak_planks',
  'sand', 'gravel', 'glass', 'coal_ore', 'iron_ore',
  'crafting_table', 'furnace', 'chest',
  // B3 Task 3：雲杉／白樺的方塊物品形式（隨三樹種一起補上）
  'spruce_log', 'spruce_leaves', 'birch_log', 'birch_leaves',
  // B3 Task 4：花／草／仙人掌／冰的方塊物品形式（隨 cross 型方塊一起補上）
  'dandelion', 'poppy', 'short_grass', 'cactus', 'ice',
  // B4 Task 1：羊毛的方塊物品形式（隨 BLOCK.WOOL 一起補上 → 羊掉落的羊毛能放回去）
  'wool',
  // B5 Task 1：本批 4 個新方塊物品（礫石 'gravel' 早就在 union 裡（B1 的 dead id）
  // → 本批只是把它接上方塊，不新增 id）
  'gold_ore', 'diamond_ore', 'spruce_planks', 'birch_planks',
  // B6 Task 5：火把的物品形式（隨 BLOCK.TORCH = 32 一起補上 → 挖掉的火把能放回世界）
  'torch',
  // B10 Task 1：床的物品形式（隨 BLOCK.BED = 34 一起補上）
  'bed',
  // B11 Task 2：TNT 的物品形式（隨 BLOCK.TNT = 35 一起補上）
  'tnt',
  // B17 Task 11：附魔台的物品形式（隨 BLOCK.ENCHANTING_TABLE = 49 一起補上）
  'enchanting_table',
  // B18 Task 1：生怪磚的物品形式（隨 BLOCK.MONSTER_SPAWNER = 51 一起補上）
  'monster_spawner',
];
/** B13：耕地與小麥四階段是狀態方塊，刻意沒有物品形式。
 *  B16：流動水 41–48 也是世界模擬產生的狀態方塊，沒有物品形式。
 *  B18：地牢箱 50 也沒有物品形式（開箱後轉成普通箱子）。 */
const BLOCK_ONLY_STATES: ReadonlySet<number> = new Set([
  BLOCK.FARMLAND,
  BLOCK.WHEAT_0,
  BLOCK.WHEAT_1,
  BLOCK.WHEAT_2,
  BLOCK.WHEAT_3,
  BLOCK.WATER_FLOW_1,
  BLOCK.WATER_FLOW_2,
  BLOCK.WATER_FLOW_3,
  BLOCK.WATER_FLOW_4,
  BLOCK.WATER_FLOW_5,
  BLOCK.WATER_FLOW_6,
  BLOCK.WATER_FLOW_7,
  BLOCK.WATER_FALL,
  BLOCK.DUNGEON_CHEST,
]);

/** B5 Task 2：11 把新工具（木／石／鐵鏟 ＋ 金／鑽的鎬斧劍鏟）。 */
const B5_TOOL_ITEMS: ItemId[] = [
  'wooden_shovel', 'stone_shovel', 'iron_shovel',
  'golden_pickaxe', 'golden_axe', 'golden_sword', 'golden_shovel',
  'diamond_pickaxe', 'diamond_axe', 'diamond_sword', 'diamond_shovel',
];
const TOOL_ITEMS: ItemId[] = [
  'wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe',
  'wooden_axe', 'stone_axe', 'iron_axe',
  'wooden_sword', 'stone_sword', 'iron_sword',
  ...B5_TOOL_ITEMS,
];
// B9 Task 1：三個新材料（火藥／線／蜘蛛眼）——它們是生物掉落物，不是方塊、不是工具。
const DROP_ITEMS: ItemId[] = [
  'stick', 'coal', 'iron_ingot', 'raw_iron', 'arrow', 'apple',
  'gunpowder', 'string', 'spider_eye',
];
/** B10 Task 2：燧石（材料，堆疊 64）與弓（耐久武器，堆疊 1）。 */
const B10_ITEM_IDS: ItemId[] = ['flint', 'bow'];
/** B11 Task 2：打火石（耐久工具，堆疊 1）。TNT 是方塊物品（在 BLOCK_ITEMS）。 */
const B11_ITEM_IDS: ItemId[] = ['flint_and_steel'];
/** B12：16 件盔甲（4 材質 × 4 部位；不是方塊、不是食物，耐久裝備）。 */
const ARMOR_ITEMS: ItemId[] = [
  'leather_helmet', 'leather_chestplate', 'leather_leggings', 'leather_boots',
  'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots',
  'golden_helmet', 'golden_chestplate', 'golden_leggings', 'golden_boots',
  'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots',
];
/** B4 Task 1：生／熟肉與腐肉（食物值表在 Task 2；熟牛肉的 id 是 'steak'）。 */
const FOOD_ITEMS: ItemId[] = [
  'raw_chicken', 'cooked_chicken',
  'raw_porkchop', 'cooked_porkchop',
  'raw_mutton', 'cooked_mutton',
  'raw_beef', 'steak',
  'rotten_flesh',
];
/** B5 Task 2：3 個新原料（生金／金錠／鑽石）——不是方塊、也不是工具。 */
const B5_MATERIAL_ITEMS: ItemId[] = ['raw_gold', 'gold_ingot', 'diamond'];
/** B4 Task 1：材料（皮革／羽毛／骨頭）＋ B5 Task 2 的 3 個原料——不是食物、也不是工具。 */
const MATERIAL_ITEMS: ItemId[] = ['leather', 'feather', 'bone', ...B5_MATERIAL_ITEMS];
/** B13：4 個農產／材料（種子／小麥／麵包／骨粉）＋ 5 把鋤。 */
const B13_ITEM_IDS: ItemId[] = [
  'wheat_seeds', 'wheat', 'bread', 'bone_meal',
  'wooden_hoe', 'stone_hoe', 'iron_hoe', 'golden_hoe', 'diamond_hoe',
];
/** B14：釣魚竿（耐久工具）＋ 6 種魚（食用材料；生／熟各兩種 ＋ 河豚 ＋ 熱帶魚）。 */
const B14_ITEM_IDS: ItemId[] = [
  'fishing_rod', 'raw_cod', 'cooked_cod', 'raw_salmon',
  'cooked_salmon', 'pufferfish', 'tropical_fish',
];
/** B16：空桶與水桶。兩者皆堆疊 1（原版桶子 stackable = No）、皆非方塊物品；
 *  水桶不是任何配方的產物——只能右鍵水源裝水得到。 */
const B16_ITEM_IDS = ['bucket', 'water_bucket'] as const;
const ALL_ITEMS: ItemId[] = [...new Set<ItemId>([
  ...BLOCK_ITEMS,
  ...TOOL_ITEMS,
  ...DROP_ITEMS,
  ...B10_ITEM_IDS,
  ...B11_ITEM_IDS,
  ...ARMOR_ITEMS,
  ...FOOD_ITEMS,
  ...MATERIAL_ITEMS,
  ...B13_ITEM_IDS,
  ...B14_ITEM_IDS,
  ...B16_ITEM_IDS,
  'oak_leaves', 'snow_block', 'bedrock',
])];

/** 物品總數（**單一真相**）：動工前讀到的現況值 41 ＝ 36 個既有 ＋ B3 Task 4 補的 5 個物品形式，
 *  B4 Task 1 再補 13 個（9 個食物 ＋ 3 個材料 ＋ 1 個羊毛方塊物品）＝ 54。
 *  B5 Task 1 再補 4 個（本批 5 個新方塊的物品形式；礫石 'gravel' 是 B1 留下的 dead id，
 *  **不新增** id，只是接上方塊）→ 58。
 *  B5 Task 2 再補 14 個（3 個原料 ＋ 11 把工具）→ 72。
 *  B6 Task 5 再補 1 個（火把的物品形式，隨 BLOCK.TORCH = 32 一起落地）→ 73。
 *  B9 Task 1 再補 3 個（火藥／線／蜘蛛眼：生物掉落的新材料，不是方塊、不進配方）→ **76**。
 *  B10 Task 1 再補 1 個（床的物品形式，隨 BLOCK.BED = 34 一起落地）→ 77。
 *  B10 Task 2 再補 2 個（燧石與弓）→ 79。
 *  B11 Task 2 再補 2 個（TNT 的物品形式＋打火石）→ **81**。
 *  B12 再補 16 個（4 材質 × 4 部位盔甲）→ 97。
 *  B13 再補 9 個（4 個農產／材料 ＋ 5 把鋤）→ 106。
 *  B14 再補 7 個（釣魚竿 ＋ 6 種魚）→ **113**。
 *  B16 再補 2 個（空桶／水桶；皆堆疊 1、皆非方塊）→ **115**。
 *  B17 Task 11 再補 1 個（附魔台的方塊物品形式，隨 BLOCK.ENCHANTING_TABLE = 49 落地）→ 116。
 *  B18 Task 1 再補 1 個（生怪磚的方塊物品形式，隨 BLOCK.MONSTER_SPAWNER = 51 落地）→ **117**。
 *  下批再加 id → **只改這一個數字**。 */
const TOTAL_ITEM_COUNT = 117;

/** B4 Task 1 的 13 個新 id（照 brief 逐字）。 */
const B4_ITEM_IDS: readonly ItemId[] = [
  'raw_chicken', 'cooked_chicken',
  'raw_porkchop', 'cooked_porkchop',
  'raw_mutton', 'cooked_mutton',
  'raw_beef', 'steak',
  'leather', 'feather', 'wool', 'rotten_flesh', 'bone',
];

/** 本批新增的 id 數（跟 TOTAL_ITEM_COUNT 的 41 + 13 同一組數字）。 */
const B4_ITEM_COUNT = 13;

describe('items', () => {
  it('ItemId union covers every obtainable block item', () => {
    // 總數 54（36 既有 ＋ B3 Task 4 的 5 ＋ B4 Task 1 的 13）—— TOTAL_ITEM_COUNT 是單一真相
    expect(ALL_ITEMS.length).toBe(TOTAL_ITEM_COUNT);
    expect(new Set(ALL_ITEMS).size).toBe(ALL_ITEMS.length);
    // real guard: every block except air, block-only water and the B13 state
    // blocks (farmland/wheat have no item form by design) maps to an item
    for (const id of Object.values(BLOCK)) {
      if (id === BLOCK.AIR || id === BLOCK.WATER || BLOCK_ONLY_STATES.has(id)) continue;
      expect(itemFromBlock(id), `block ${id} has no item`).not.toBeNull();
    }
  });

  it('B13: the farming state blocks deliberately have no item form', () => {
    for (const id of BLOCK_ONLY_STATES) expect(itemFromBlock(id)).toBeNull();
  });

  it('B16: flowing water has no item form', () => {
    for (let id = BLOCK.WATER_FLOW_1; id <= BLOCK.WATER_FALL; id++) {
      expect(itemFromBlock(id)).toBeNull();
    }
  });

  it('ALL_ITEM_IDS is the canonical list: no dupes, same set as the union', () => {
    expect(ALL_ITEM_IDS.length).toBe(TOTAL_ITEM_COUNT);
    expect(new Set(ALL_ITEM_IDS).size).toBe(ALL_ITEM_IDS.length);
    // Same membership as the test's own hand-maintained union mirror — the
    // Record<ItemId, true> source makes drift a tsc error (Minor 5).
    expect(new Set(ALL_ITEM_IDS)).toEqual(new Set(ALL_ITEMS));
  });

  // ---- B4 Task 1：13 個新物品 id（9 個食物 ＋ 3 個材料 ＋ 1 個羊毛方塊物品）----

  it('every B4 item id is a known, sanitizable id', () => {
    for (const id of B4_ITEM_IDS) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(sanitizeStack({ item: id, count: 2 })).toEqual({ item: id, count: 2 });
      expect(maxStack(id)).toBe(64);
    }
    // 本批新增 13 個 id（清單與計數常數同一組數字）；總數由 TOTAL_ITEM_COUNT 把關
    expect(B4_ITEM_IDS).toHaveLength(B4_ITEM_COUNT);
  });

  it('wool is the item form of the wool block', () => {
    expect(blockFromItem('wool')).toBe(BLOCK.WOOL);
    expect(itemFromBlock(BLOCK.WOOL)).toBe('wool');
    expect(stackFromBlock(BLOCK.WOOL)).toEqual({ item: 'wool', count: 64 });
  });

  // ---- B6 Task 5：火把的物品形式（隨 BLOCK.TORCH = 32 一起落地）----

  it('torch is the item form of the torch block', () => {
    expect(blockFromItem('torch')).toBe(BLOCK.TORCH);
    expect(itemFromBlock(BLOCK.TORCH)).toBe('torch');
    // 火把可堆疊（64）——不進 STACK_ONE
    expect(stackFromBlock(BLOCK.TORCH)).toEqual({ item: 'torch', count: 64 });
    expect(maxStack('torch')).toBe(64);
  });

  // ---- B8 Task 2：箱子的物品形式（隨 BLOCK.CHEST = 33 一起落地）----

  it('the chest has a block form and stacks to 64', () => {
    expect(blockFromItem('chest')).toBe(BLOCK.CHEST);
    expect(itemFromBlock(BLOCK.CHEST)).toBe('chest');
    expect(maxStack('chest')).toBe(64);
  });

  // ---- B10 Task 1：床的物品形式（隨 BLOCK.BED = 34 一起落地）----

  it('the bed has a block form and stacks to 1 (vanilla: not stackable)', () => {
    expect(blockFromItem('bed')).toBe(BLOCK.BED);
    expect(itemFromBlock(BLOCK.BED)).toBe('bed');
    expect(maxStack('bed')).toBe(1);
  });

  // ---- B10 Task 2：燧石與弓 ----

  it('B10: flint stacks to 64 and the bow is a durable stack-1 weapon', () => {
    expect(blockFromItem('flint')).toBeNull();
    expect(maxStack('flint')).toBe(64);
    expect(blockFromItem('bow')).toBeNull();
    expect(maxStack('bow')).toBe(1);
    expect(sanitizeStack({ item: 'bow', count: 1 })).toEqual({ item: 'bow', count: 1, dur: 384 });
  });

  // ---- B11 Task 2：TNT 與打火石 ----

  it('the tnt block form stacks to 64 and keeps the vanilla display name', () => {
    expect(blockFromItem('tnt')).toBe(BLOCK.TNT);
    expect(itemFromBlock(BLOCK.TNT)).toBe('tnt');
    expect(stackFromBlock(BLOCK.TNT)).toEqual({ item: 'tnt', count: 64 });
    expect(maxStack('tnt')).toBe(64);
    expect(stackName('tnt')).toBe('TNT'); // title-case 會變「Tnt」→ 顯示名覆寫
  });

  it('flint and steel is a stack-one durable item (64 uses)', () => {
    expect(blockFromItem('flint_and_steel')).toBeNull();
    expect(maxStack('flint_and_steel')).toBe(1);
    expect(sanitizeStack({ item: 'flint_and_steel', count: 1 })).toEqual({
      item: 'flint_and_steel',
      count: 1,
      dur: 64,
    });
    expect(stackName('flint_and_steel')).toBe('Flint and Steel');
  });

  // ---- B12：16 件盔甲 ----

  it('every armor id is a known, stack-one durable non-block item', () => {
    const durability: Partial<Record<ItemId, number>> = {
      leather_helmet: 55, leather_chestplate: 80, leather_leggings: 75, leather_boots: 65,
      iron_helmet: 165, iron_chestplate: 240, iron_leggings: 225, iron_boots: 195,
      golden_helmet: 77, golden_chestplate: 112, golden_leggings: 105, golden_boots: 91,
      diamond_helmet: 363, diamond_chestplate: 528, diamond_leggings: 495, diamond_boots: 429,
    };
    expect(ARMOR_ITEMS).toHaveLength(16);
    for (const id of ARMOR_ITEMS) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(maxStack(id)).toBe(1);
      expect(blockFromItem(id)).toBeNull();
      expect(maxDurability(id)).toBe(durability[id]);
      expect(sanitizeStack({ item: id, count: 1 })).toEqual({
        item: id,
        count: 1,
        dur: durability[id],
      });
    }
    expect(stackName('golden_chestplate')).toBe('Golden Chestplate');
    expect(stackName('diamond_boots')).toBe('Diamond Boots');
  });

  // ---- B13：種子／小麥／麵包／骨粉與五種鋤 ----

  it('B13: seeds, wheat, bread and bone meal are stackable non-block items', () => {
    for (const id of ['wheat_seeds', 'wheat', 'bread', 'bone_meal'] as const) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(blockFromItem(id)).toBeNull();
      expect(maxStack(id)).toBe(64);
      expect(sanitizeStack({ item: id, count: 3 })).toEqual({ item: id, count: 3 });
    }
    expect(stackName('wheat_seeds')).toBe('Wheat Seeds');
    expect(stackName('bone_meal')).toBe('Bone Meal');
  });

  it('B13: the five hoes are stack-one durable tools', () => {
    const durability: Partial<Record<ItemId, number>> = {
      wooden_hoe: 59, stone_hoe: 131, iron_hoe: 250, golden_hoe: 32, diamond_hoe: 1561,
    };
    for (const [id, max] of Object.entries(durability) as Array<[ItemId, number]>) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(blockFromItem(id)).toBeNull();
      expect(maxStack(id)).toBe(1);
      expect(maxDurability(id)).toBe(max);
      expect(sanitizeStack({ item: id, count: 1 })).toEqual({ item: id, count: 1, dur: max });
    }
  });

  // ---- B14：釣魚竿與六種魚 ----

  it('B14: fish stack to 64 and the fishing rod is stack-one with 64 durability', () => {
    for (const id of ['raw_cod', 'cooked_cod', 'raw_salmon', 'cooked_salmon', 'pufferfish', 'tropical_fish'] as const) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(blockFromItem(id)).toBeNull();
      expect(maxStack(id)).toBe(64);
      expect(maxDurability(id)).toBe(0);
    }
    expect(ALL_ITEM_IDS).toContain('fishing_rod');
    expect(blockFromItem('fishing_rod')).toBeNull();
    expect(maxStack('fishing_rod')).toBe(1);
    expect(maxDurability('fishing_rod')).toBe(64);
    expect(sanitizeStack({ item: 'fishing_rod', count: 1 })).toEqual({
      item: 'fishing_rod', count: 1, dur: 64,
    });
    expect(stackName('raw_cod')).toBe('Raw Cod');
    expect(stackName('tropical_fish')).toBe('Tropical Fish');
  });

  // ---- B16：空桶與水桶 ----

  it('B16: bucket and water bucket are stack-1, sanitizable items', () => {
    for (const id of B16_ITEM_IDS) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(sanitizeStack({ item: id, count: 1 })).toEqual({ item: id, count: 1 });
      expect(maxStack(id)).toBe(1);
      expect(blockFromItem(id)).toBeNull();
    }
    // 沒有 DISPLAY_NAMES 覆寫 → title-case 自動轉出原版名稱
    expect(stackName('bucket')).toBe('Bucket');
    expect(stackName('water_bucket')).toBe('Water Bucket');
  });

  // ---- B17 Task 11：附魔台的方塊物品形式 ----

  it('B17: the enchanting table has a block form and stacks to 64', () => {
    expect(blockFromItem('enchanting_table')).toBe(BLOCK.ENCHANTING_TABLE);
    expect(itemFromBlock(BLOCK.ENCHANTING_TABLE)).toBe('enchanting_table');
    expect(stackFromBlock(BLOCK.ENCHANTING_TABLE)).toEqual({ item: 'enchanting_table', count: 64 });
    expect(maxStack('enchanting_table')).toBe(64);
    expect(stackName('enchanting_table')).toBe('Enchanting Table');
    expect(HOTBAR_DEFAULT).not.toContain(BLOCK.ENCHANTING_TABLE);
  });

  // ---- B18 Task 1：生怪磚的物品形式；地牢箱刻意沒有 ----

  it('B18: monster spawner has an item form, dungeon chest does not', () => {
    expect(itemFromBlock(BLOCK.MONSTER_SPAWNER)).toBe('monster_spawner');
    expect(blockFromItem('monster_spawner')).toBe(BLOCK.MONSTER_SPAWNER);
    expect(maxStack('monster_spawner')).toBe(1);
    expect(itemFromBlock(BLOCK.DUNGEON_CHEST)).toBeNull();
  });

  // ---- B9 Task 1：火藥／線／蜘蛛眼（三個暫無用途的生物掉落材料）----

  it('every B9 item id is a known, sanitizable, stackable item', () => {
    const NEW = ['gunpowder', 'string', 'spider_eye'] as const;
    for (const id of NEW) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(sanitizeStack({ item: id, count: 2 })).toEqual({ item: id, count: 2 });
      expect(maxStack(id)).toBe(64);
      expect(blockFromItem(id)).toBeNull();
      expect(stackName(id)).toBe(
        id === 'gunpowder' ? 'Gunpowder' : id === 'string' ? 'String' : 'Spider Eye',
      );
    }
  });

  // ---- B5 Task 1：本批 5 個新方塊的物品形式（礫石／金礦／鑽石礦／雲杉板材／白樺板材）----
  // 為什麼與方塊同一個 commit：上面兩條守門（`every obtainable block item` 與
  // `every placeable … maps to an item`）會在方塊落地後**立刻**紅 → 方塊與它的
  // 物品形式必須同時落地（B3 Task 3 的註解也是同一條規則）。
  it('the B5 blocks have their item forms in both directions', () => {
    expect(itemFromBlock(BLOCK.GRAVEL)).toBe('gravel');
    expect(itemFromBlock(BLOCK.GOLD_ORE)).toBe('gold_ore');
    expect(itemFromBlock(BLOCK.DIAMOND_ORE)).toBe('diamond_ore');
    expect(itemFromBlock(BLOCK.SPRUCE_PLANKS)).toBe('spruce_planks');
    expect(itemFromBlock(BLOCK.BIRCH_PLANKS)).toBe('birch_planks');
    expect(blockFromItem('gravel')).toBe(BLOCK.GRAVEL); // B1 的 dead id 正式接上方塊
    expect(blockFromItem('gold_ore')).toBe(BLOCK.GOLD_ORE);
    expect(blockFromItem('diamond_ore')).toBe(BLOCK.DIAMOND_ORE);
    expect(blockFromItem('spruce_planks')).toBe(BLOCK.SPRUCE_PLANKS);
    expect(blockFromItem('birch_planks')).toBe(BLOCK.BIRCH_PLANKS);
    // 方塊物品都可堆疊（64）
    expect(stackFromBlock(BLOCK.GRAVEL)).toEqual({ item: 'gravel', count: 64 });
    expect(stackFromBlock(BLOCK.DIAMOND_ORE)).toEqual({ item: 'diamond_ore', count: 64 });
    expect(maxStack('spruce_planks')).toBe(64);
    expect(maxStack('gold_ore')).toBe(64);
  });

  it('the new block items are the item form of their blocks', () => {
    expect(blockFromItem('gravel')).toBe(BLOCK.GRAVEL);
    expect(blockFromItem('gold_ore')).toBe(BLOCK.GOLD_ORE);
    expect(blockFromItem('diamond_ore')).toBe(BLOCK.DIAMOND_ORE);
    expect(blockFromItem('spruce_planks')).toBe(BLOCK.SPRUCE_PLANKS);
    expect(blockFromItem('birch_planks')).toBe(BLOCK.BIRCH_PLANKS);
  });

  // ---- B5 Task 2：3 個原料 ＋ 11 把新工具（物品表 58 → 72）----

  it('the raw materials are not blocks and stack to 64', () => {
    expect(blockFromItem('raw_gold')).toBeNull();
    expect(blockFromItem('gold_ingot')).toBeNull();
    expect(blockFromItem('diamond')).toBeNull();
    expect(maxStack('raw_gold')).toBe(64);
    expect(maxStack('gold_ingot')).toBe(64);
    expect(maxStack('diamond')).toBe(64);
  });

  it('every new tool stacks to 1', () => {
    // 11 個新工具逐一驗證（金／鑽全套 ＋ 木石鐵鏟）
    expect(B5_TOOL_ITEMS).toHaveLength(11);
    for (const tool of B5_TOOL_ITEMS) expect(maxStack(tool)).toBe(1);
  });

  it('the new raw materials and tools are known, sanitizable ids', () => {
    for (const id of B5_MATERIAL_ITEMS) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(sanitizeStack({ item: id, count: 1 })).toEqual({ item: id, count: 1 });
      expect(blockFromItem(id)).toBeNull();
    }
    const durability: Partial<Record<ItemId, number>> = {
      wooden_shovel: 59,
      stone_shovel: 131,
      iron_shovel: 250,
      golden_pickaxe: 32,
      golden_axe: 32,
      golden_sword: 32,
      golden_shovel: 32,
      diamond_pickaxe: 1561,
      diamond_axe: 1561,
      diamond_sword: 1561,
      diamond_shovel: 1561,
    };
    for (const id of B5_TOOL_ITEMS) {
      expect(ALL_ITEM_IDS).toContain(id);
      expect(sanitizeStack({ item: id, count: 1 })).toEqual({ item: id, count: 1, dur: durability[id] });
      expect(blockFromItem(id)).toBeNull();
    }
  });

  it('the cooked beef item id is steak (原版命名)', () => {
    // 'cooked_beef' 不是物品 id → 熟牛肉的 id 是 'steak'（stackName →「Steak」）
    expect(ALL_ITEM_IDS).toContain('steak');
    expect(ALL_ITEM_IDS as readonly string[]).not.toContain('cooked_beef');
    expect(stackName('steak')).toBe('Steak');
  });

  it('every placeable and default hotbar block maps to an item', () => {
    for (const block of [...PLACEABLE, ...HOTBAR_DEFAULT]) {
      expect(itemFromBlock(block), `block ${block} has no item`).not.toBeNull();
    }
  });

  it('itemFromBlock maps grass to the grass stack id', () => {
    expect(itemFromBlock(BLOCK.GRASS)).toBe('grass');
    expect(itemFromBlock(BLOCK.AIR)).toBeNull();
    expect(itemFromBlock(BLOCK.WATER)).toBeNull(); // water is block-only: never an item
    expect(itemFromBlock(999)).toBeNull();
  });

  it('blockFromItem is the inverse of itemFromBlock', () => {
    for (const block of PLACEABLE) {
      const item = itemFromBlock(block);
      expect(item).not.toBeNull();
      expect(blockFromItem(item!)).toBe(block);
    }
    expect(blockFromItem('stick')).toBeNull();
    expect(blockFromItem('crafting_table')).toBe(BLOCK.CRAFTING_TABLE); // Task 11 block
    expect(blockFromItem('furnace')).toBe(BLOCK.FURNACE); // Task 6 block pair
    expect(blockFromItem('chest')).toBe(BLOCK.CHEST); // B8 Task 2：箱子方塊已落地
    expect(blockFromItem('iron_pickaxe')).toBeNull(); // tools are not blocks
  });

  // B3 Task 3：雲杉／白樺方塊的物品形式（隨三樹種一起補上）
  it('the new wood blocks have an item form in both directions', () => {
    expect(itemFromBlock(BLOCK.SPRUCE_LOG)).toBe('spruce_log');
    expect(itemFromBlock(BLOCK.SPRUCE_LEAVES)).toBe('spruce_leaves');
    expect(itemFromBlock(BLOCK.BIRCH_LOG)).toBe('birch_log');
    expect(itemFromBlock(BLOCK.BIRCH_LEAVES)).toBe('birch_leaves');
    expect(blockFromItem('spruce_log')).toBe(BLOCK.SPRUCE_LOG);
    expect(blockFromItem('spruce_leaves')).toBe(BLOCK.SPRUCE_LEAVES);
    expect(blockFromItem('birch_log')).toBe(BLOCK.BIRCH_LOG);
    expect(blockFromItem('birch_leaves')).toBe(BLOCK.BIRCH_LEAVES);
    // 物品可以堆疊（方塊物品都是 64）
    expect(maxStack('spruce_log')).toBe(64);
    expect(maxStack('birch_leaves')).toBe(64);
    expect(stackFromBlock(BLOCK.BIRCH_LOG)).toEqual({ item: 'birch_log', count: 64 });
  });

  // B3 Task 4：花／草／仙人掌／冰的方塊物品形式（隨 cross 型方塊一起補上）
  it('the new plant, cactus and ice blocks have an item form in both directions', () => {
    expect(itemFromBlock(BLOCK.DANDELION)).toBe('dandelion');
    expect(itemFromBlock(BLOCK.POPPY)).toBe('poppy');
    expect(itemFromBlock(BLOCK.SHORT_GRASS)).toBe('short_grass');
    expect(itemFromBlock(BLOCK.CACTUS)).toBe('cactus');
    expect(itemFromBlock(BLOCK.ICE)).toBe('ice');
    expect(blockFromItem('dandelion')).toBe(BLOCK.DANDELION);
    expect(blockFromItem('poppy')).toBe(BLOCK.POPPY);
    expect(blockFromItem('short_grass')).toBe(BLOCK.SHORT_GRASS);
    expect(blockFromItem('cactus')).toBe(BLOCK.CACTUS);
    expect(blockFromItem('ice')).toBe(BLOCK.ICE);
    // 方塊物品都可堆疊（64）
    expect(maxStack('dandelion')).toBe(64);
    expect(maxStack('ice')).toBe(64);
    expect(stackFromBlock(BLOCK.DANDELION)).toEqual({ item: 'dandelion', count: 64 });
  });

  it('stackName title-cases item ids', () => {
    expect(stackName('stick')).toBe('Stick');
    expect(stackName('oak_planks')).toBe('Oak Planks');
  });

  it('maxStack is 64 for stackables like stick', () => {
    expect(maxStack('stick')).toBe(64);
    expect(maxStack('apple')).toBe(64);
    expect(maxStack('furnace')).toBe(64); // block item, stacks like stone
  });

  it('raw_iron is a plain item: not a block, stacks to 64 (Task 6)', () => {
    expect(blockFromItem('raw_iron')).toBeNull();
    expect(maxStack('raw_iron')).toBe(64);
  });

  it('maxStack is 1 for tools and weapons', () => {
    for (const tool of TOOL_ITEMS) expect(maxStack(tool)).toBe(1);
  });

  it('tools still stack to one', () => {
    for (const tool of TOOL_ITEMS) expect(maxStack(tool)).toBe(1);
  });

  it('stackFromBlock builds a full stack by default and honors an explicit count', () => {
    expect(stackFromBlock(BLOCK.GRASS)).toEqual({ item: 'grass', count: 64 });
    expect(stackFromBlock(BLOCK.GRASS, 3)).toEqual({ item: 'grass', count: 3 });
    expect(stackFromBlock(BLOCK.STONE, 1)).toEqual({ item: 'stone', count: 1 });
    expect(stackFromBlock(BLOCK.CRAFTING_TABLE)).toEqual({ item: 'crafting_table', count: 64 });
    expect(stackFromBlock(BLOCK.AIR)).toBeNull();
    expect(stackFromBlock(BLOCK.WATER)).toBeNull(); // no obtainable item form
  });

  // The Critical the live walkthrough found: a survival hotbar starting FULL
  // (64/64 of unrelated blocks) leaves fits() zero slack, so no mined drop can
  // be picked up and no craft result can be taken — the whole loop deadlocks.
  // B5 Task 7：背包是 36 格（前 9 格熱鍵列＋27 格主背包）——生存仍全空，
  // 但留白變多（fits() 的 slack 更大）；形狀變更不是弱化。
  it('starterSlots is a full inventory of nulls in survival (fits() must have slack)', () => {
    const slots = starterSlots('survival');
    expect(slots).toHaveLength(36);
    expect(slots).toHaveLength(INVENTORY_SLOTS);
    expect(slots.every((s) => s === null)).toBe(true);
  });

  it('starterSlots is the default block kit at max stacks in creative', () => {
    const creative = starterSlots('creative');
    expect(creative).toHaveLength(36);
    expect(creative.slice(0, 9)).toEqual(HOTBAR_DEFAULT.map((b) => stackFromBlock(b)));
    expect(creative.slice(9).every((s) => s === null)).toBe(true);
    // 前 9 格（熱鍵列）每一格都是滿堆疊
    for (const s of creative.slice(0, 9)) {
      expect(s).not.toBeNull();
      expect(s!.count).toBe(maxStack(s!.item));
    }
  });

  it('the inventory width constants describe the vanilla layout', () => {
    expect(HOTBAR_SLOTS).toBe(9);
    expect(MAIN_SLOTS).toBe(27);
    expect(INVENTORY_SLOTS).toBe(36);
  });

  it('starterSlots returns a fresh array each call (mutating one cannot alias the next)', () => {
    const a = starterSlots('survival');
    const b = starterSlots('survival');
    expect(a).not.toBe(b);
    a[0] = { item: 'dirt', count: 64 };
    expect(b[0]).toBeNull();

    const c = starterSlots('creative');
    const d = starterSlots('creative');
    expect(c).not.toBe(d);
    expect(c[0]).not.toBe(d[0]);
    c[0]!.count = 1;
    expect(d[0]!.count).toBe(64);
  });

  // ---- Load-path sanitizers (B1.3): save/cloud records are UNTRUSTED input —
  // a removed item id or a junk count must read as "empty slot", never throw.
  it('sanitizeStack accepts real ids with positive finite counts, rejects junk', () => {
    expect(sanitizeStack({ item: 'stone', count: 64 })).toEqual({ item: 'stone', count: 64 });
    // the count passes through unchanged (no rounding) — setSlot floors on write
    expect(sanitizeStack({ item: 'apple', count: 0.5 })).toEqual({ item: 'apple', count: 0.5 });
    expect(sanitizeStack({ item: 'nope', count: 1 })).toBeNull();
    // prototype keys are not item ids (an `in`-style check would let this through)
    expect(sanitizeStack({ item: 'toString', count: 1 })).toBeNull();
    expect(sanitizeStack({ item: 'stone', count: 0 })).toBeNull();
    expect(sanitizeStack({ item: 'stone', count: -1 })).toBeNull();
    expect(sanitizeStack({ item: 'stone', count: Number.NaN })).toBeNull();
    expect(sanitizeStack({ item: 'stone', count: Infinity })).toBeNull();
    expect(sanitizeStack({ item: 'stone' })).toBeNull();
    expect(sanitizeStack(null)).toBeNull();
    expect(sanitizeStack('junk')).toBeNull();
    const source = { item: 'stone' as const, count: 64 };
    expect(sanitizeStack(source)).not.toBe(source); // fresh object, never aliased
  });

  it('sanitizeStack keeps a legal durability and materializes the max when it is missing', () => {
    expect(sanitizeStack({ item: 'wooden_pickaxe', count: 1, dur: 30 })).toEqual({ item: 'wooden_pickaxe', count: 1, dur: 30 });
    expect(sanitizeStack({ item: 'wooden_pickaxe', count: 1 })).toEqual({ item: 'wooden_pickaxe', count: 1, dur: 59 });
    expect(sanitizeStack({ item: 'diamond_sword', count: 1 })).toEqual({ item: 'diamond_sword', count: 1, dur: 1561 });
  });

  it('sanitizeStack clamps an over-max durability and clears a bogus one', () => {
    expect(sanitizeStack({ item: 'wooden_pickaxe', count: 1, dur: 9999 })?.dur).toBe(59);
    expect(sanitizeStack({ item: 'wooden_pickaxe', count: 1, dur: -3 })?.dur).toBe(59);
    expect(sanitizeStack({ item: 'wooden_pickaxe', count: 1, dur: Number.NaN })?.dur).toBe(59);
    expect(sanitizeStack({ item: 'wooden_pickaxe', count: 1, dur: 12.5 })?.dur).toBe(59);
  });

  it('sanitizeStack drops the durability of a non-durable item', () => {
    expect(sanitizeStack({ item: 'stone', count: 1, dur: 5 })).toEqual({ item: 'stone', count: 1 });
    expect(sanitizeStack({ item: 'apple', count: 1, dur: 5 })).toEqual({ item: 'apple', count: 1 });
  });

  it('sanitizeSlots keeps the durability of every slot', () => {
    expect(sanitizeSlots([{ item: 'iron_pickaxe', count: 1, dur: 100 }], 2)).toEqual([
      { item: 'iron_pickaxe', count: 1, dur: 100 },
      null,
    ]);
  });

  it('sanitizeSlots pads and truncates to the requested count', () => {
    // shorter than requested → the tail is null-filled
    expect(sanitizeSlots([{ item: 'stone', count: 3 }], 3)).toEqual([
      { item: 'stone', count: 3 },
      null,
      null,
    ]);
    // longer than requested → the surplus is dropped
    expect(sanitizeSlots([{ item: 'dirt', count: 1 }, { item: 'sand', count: 2 }], 1)).toEqual([
      { item: 'dirt', count: 1 },
    ]);
    // junk is dropped per-slot — the valid neighbours survive
    expect(sanitizeSlots([{ item: 'nope', count: 1 }, { item: 'dirt', count: 4 }], 2)).toEqual([
      null,
      { item: 'dirt', count: 4 },
    ]);
    // a non-array source is all nulls — never a throw
    expect(sanitizeSlots('junk', 2)).toEqual([null, null]);
    expect(sanitizeSlots(undefined, 2)).toEqual([null, null]);
    // the requested count itself is defended: non-finite / negative reads as
    // 0 slots (never an infinite loop), fractional counts floor down
    expect(sanitizeSlots([{ item: 'stone', count: 1 }], Infinity)).toEqual([]);
    expect(sanitizeSlots([{ item: 'stone', count: 1 }], Number.NaN)).toEqual([]);
    expect(sanitizeSlots([{ item: 'stone', count: 1 }], -1)).toEqual([]);
    expect(sanitizeSlots([{ item: 'stone', count: 1 }, { item: 'dirt', count: 2 }], 2.7)).toEqual([
      { item: 'stone', count: 1 },
      { item: 'dirt', count: 2 },
    ]);
  });

  // ---- B8: block-entity slot arrays have no InventoryModel to do the
  // clamping, so the load path needs a model-less variant.
  it('sanitizeStackClamped bounds the count to the max stack size', () => {
    expect(sanitizeStackClamped({ item: 'stone', count: 9999 })).toEqual({ item: 'stone', count: 64 });
    expect(sanitizeStackClamped({ item: 'iron_pickaxe', count: 4 })!.count).toBe(1);
    expect(sanitizeStackClamped({ item: 'stone', count: 0 })).toBeNull();
    expect(sanitizeStackClamped({ item: 'mystery', count: 1 })).toBeNull();
    expect(sanitizeStackClamped({ item: 'stone', count: 64.9 })!.count).toBe(64);
  });

  it('sanitizeStackClamped keeps the durability of a damaged tool', () => {
    expect(sanitizeStackClamped({ item: 'wooden_pickaxe', count: 1, dur: 30 })).toEqual({ item: 'wooden_pickaxe', count: 1, dur: 30 });
  });

  it('sanitizeSlotsClamped bounds every slot count to the max stack size', () => {
    const slots = sanitizeSlotsClamped([{ item: 'stone', count: 9999 }, { item: 'iron_pickaxe', count: 3 }], 3);
    expect(slots[0]).toEqual({ item: 'stone', count: 64 });
    // B7 的 sanitizeStack 會替耐久物品 materialize 合法的 dur，因此只斷言 count。
    expect(slots[1]!.count).toBe(1);
    expect(slots[2]).toBeNull();
  });

  // ---- B17 Task 9：附魔照 `dur` 同一條清洗規則 ----
  it('sanitizeStack keeps a legal compatible enchant (fresh object)', () => {
    const source = {
      item: 'diamond_pickaxe' as const,
      count: 1,
      dur: 100,
      ench: { id: 'efficiency', level: 3 },
    };
    const cleaned = sanitizeStack(source)!;
    expect(cleaned).toEqual(source);
    expect(cleaned.ench).not.toBe(source.ench); // 新物件，不別名輸入
  });

  it('sanitizeStack clamps an out-of-range level instead of dropping the enchant', () => {
    // 修復性清洗（與 sanitizeEnchantFor 同一語意）：形狀對但超範圍 → 夾回上限
    //（合法的 `dur: 10` 原樣保留——清洗只動不合法的欄位）
    expect(
      sanitizeStack({ item: 'iron_sword', count: 1, dur: 10, ench: { id: 'sharpness', level: 99 } }),
    ).toEqual({ item: 'iron_sword', count: 1, dur: 10, ench: { id: 'sharpness', level: 5 } });
  });

  it('sanitizeStack drops junk enchants (unknown id / incompatible item / bad level)', () => {
    // 未知 id
    expect(
      sanitizeStack({ item: 'diamond_pickaxe', count: 1, dur: 1, ench: { id: 'nope', level: 1 } })!.ench,
    ).toBeUndefined();
    // 不相容物品（sharpness 不上鎬）
    expect(
      sanitizeStack({ item: 'diamond_pickaxe', count: 1, dur: 1, ench: { id: 'sharpness', level: 1 } })!.ench,
    ).toBeUndefined();
    // 不可附魔的物品（dirt 根本沒有附魔欄）
    expect(
      sanitizeStack({ item: 'dirt', count: 1, ench: { id: 'efficiency', level: 1 } })!.ench,
    ).toBeUndefined();
    // 髒 level（非有限 → 不可修 → 丟棄）
    expect(
      sanitizeStack({ item: 'iron_sword', count: 1, dur: 1, ench: { id: 'sharpness', level: Number.NaN } })!.ench,
    ).toBeUndefined();
  });

  it('sanitizeStack rejects prototype-key enchants (Set allow-list, not `in`)', () => {
    // `id in ENCHANTMENT_MAX_LEVELS` 型的檢查會讓原型鍵通過；allow-list Set 不會。
    expect(
      sanitizeStack({ item: 'iron_sword', count: 1, dur: 1, ench: { id: '__proto__', level: 1 } })!.ench,
    ).toBeUndefined();
    expect(
      sanitizeStack({ item: 'iron_sword', count: 1, dur: 1, ench: { id: 'toString', level: 1 } })!.ench,
    ).toBeUndefined();
    expect(
      sanitizeStack({ item: 'iron_sword', count: 1, dur: 1, ench: { id: 'constructor', level: 1 } })!.ench,
    ).toBeUndefined();
  });

  it('sanitizeStackClamped keeps the enchant along with the clamped count', () => {
    expect(
      sanitizeStackClamped({ item: 'diamond_pickaxe', count: 9, dur: 5, ench: { id: 'fortune', level: 2 } }),
    ).toEqual({ item: 'diamond_pickaxe', count: 1, dur: 5, ench: { id: 'fortune', level: 2 } });
  });
});

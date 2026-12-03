// Task 11: Minecraft-style advancement rules and state (pure — no Three/DOM).
// The composition root (main.ts) feeds events in and shows toasts for the
// ids returned in `unlocked`; everything here is table-driven data + a pure
// transition function so the rules are testable without a browser.

import type { GameMode } from './inventory';
import type { ItemId } from './items';

export type AdvancementId =
  | 'getting_wood'
  | 'crafting_table'
  | 'wooden_tool'
  | 'stone_tool'
  | 'iron_tool'
  | 'stone_age'
  | 'coal_miner'
  | 'iron_age'
  | 'gold_age'
  | 'diamond_age'
  | 'golden_tool'
  | 'diamond_tool'
  | 'hot_stuff'
  | 'pasture'
  | 'farmer'
  | 'baker'
  | 'angler'
  | 'tasty'
  | 'monster_hunter'
  | 'first_night'
  | 'enchanter'
  | 'experienced'
  | 'dungeon_delver';

export interface AdvancementDef {
  id: AdvancementId;
  title: string;
  description: string;
  icon: ItemId;
}

/** The full progression table (Task 11 brief, treated as the spec). Order is
 *  the intended display order for the toast/progress UI. */
export const ADVANCEMENTS: readonly AdvancementDef[] = [
  { id: 'getting_wood', title: '取得原木', description: '第一次拾取原木', icon: 'oak_log' },
  { id: 'crafting_table', title: '合成台', description: '合成一個工作台', icon: 'crafting_table' },
  { id: 'wooden_tool', title: '木製工具', description: '合成一把木製工具', icon: 'wooden_pickaxe' },
  { id: 'stone_tool', title: '石製工具', description: '合成一把石製工具', icon: 'stone_pickaxe' },
  { id: 'iron_tool', title: '鐵製工具', description: '合成一把鐵製工具', icon: 'iron_pickaxe' },
  { id: 'stone_age', title: '鵝卵石', description: '取得鵝卵石', icon: 'cobblestone' },
  { id: 'coal_miner', title: '煤炭開採', description: '取得煤炭', icon: 'coal' },
  { id: 'iron_age', title: '鐵礦', description: '取得鐵礦', icon: 'iron_ore' },
  { id: 'gold_age', title: '黃金時代', description: '取得金錠', icon: 'gold_ingot' },
  { id: 'diamond_age', title: '鑽石時代', description: '取得鑽石', icon: 'diamond' },
  { id: 'golden_tool', title: '金製工具', description: '合成一把金製工具', icon: 'golden_pickaxe' },
  { id: 'diamond_tool', title: '鑽製工具', description: '合成一把鑽製工具', icon: 'diamond_pickaxe' },
  { id: 'hot_stuff', title: '燃燒吧', description: '從熔爐取出冶煉成品', icon: 'furnace' },
  { id: 'pasture', title: '牧場', description: '取得生肉或羊毛', icon: 'raw_beef' },
  // B13：農業循環的兩個進度（取得小麥 → 農夫；取得麵包 → 麵包師）。
  { id: 'farmer', title: '小麥農夫', description: '收成第一株小麥', icon: 'wheat' },
  { id: 'baker', title: '麵包師', description: '取得麵包', icon: 'bread' },
  // B14：釣魚循環的進度（釣到第一條生魚 → 釣魚翁）。
  { id: 'angler', title: '釣魚翁', description: '釣到第一條魚', icon: 'raw_cod' },
  { id: 'tasty', title: '吃個蘋果', description: '吃掉一個蘋果', icon: 'apple' },
  { id: 'monster_hunter', title: '怪物獵人', description: '擊殺一隻怪物', icon: 'stone_sword' },
  { id: 'first_night', title: '度過第一夜', description: '活著看見黎明', icon: 'grass' },
  // B17 Task 12：附魔台使用 → 附魔師；等級里程碑 → 經驗老到。
  { id: 'enchanter', title: '附魔師', description: '在附魔台附魔一件物品', icon: 'enchanting_table' },
  { id: 'experienced', title: '經驗老到', description: '達到 10 級經驗', icon: 'diamond_pickaxe' },
  // B18：第一次打開地牢戰利品箱。
  { id: 'dungeon_delver', title: '地牢探險家', description: '打開地牢的戰利品箱', icon: 'monster_spawner' },
];

/** Unlock progress: `done` marks unlocked ids (absent = locked); `nightSeen`
 *  records that a night phase was witnessed — the first_night prerequisite. */
export interface AdvancementState {
  done: Partial<Record<AdvancementId, boolean>>;
  nightSeen: boolean;
}

export function emptyAdvancements(): AdvancementState {
  return { done: {}, nightSeen: false };
}

export type AdvancementEvent =
  | { type: 'obtain'; item: ItemId; mode: GameMode }
  | { type: 'mob-killed'; mode: GameMode }
  | { type: 'smelt-take'; mode: GameMode }
  | { type: 'ate'; item: ItemId; mode: GameMode }
  | { type: 'enchanted'; mode: GameMode }
  | { type: 'level'; level: number; mode: GameMode }
  | { type: 'dungeon-loot'; mode: GameMode }
  | { type: 'phase'; phase: 'day' | 'night' };

/** Obtain → advancement map（Task 11 brief ＋ B4 Task 1 ＋ B5 Task 5 ＋ B13 ＋ B14）：
 * 39 個 item 觸發（其中 16 個進度 id 由「取得物品」解鎖；其餘 7 個進度由
 * 冶煉／進食／擊殺／夜晚／附魔／等級／地牢箱事件解鎖 → 進度表共 23 項）。wood/stone/iron tools
 * share one id per tier; the B5 golden/diamond tools do the same. `stone_sword`
 * only triggers stone_tool here — monster_hunter needs the kill event. Both
 * iron inputs map to iron_age: raw_iron is what iron_ore blocks drop now
 * (Task 6); iron_ore stays for legacy saves/creative. Likewise raw_gold/
 * gold_ingot → gold_age and diamond → diamond_age; spruce/birch logs extend
 * getting_wood. B4 Task 1：加 5 個觸發（生肉／羊毛 → pasture，見下）。 */
const OBTAIN_UNLOCKS: Readonly<Partial<Record<ItemId, AdvancementId>>> = {
  oak_log: 'getting_wood',
  spruce_log: 'getting_wood',
  birch_log: 'getting_wood',
  crafting_table: 'crafting_table',
  wooden_pickaxe: 'wooden_tool',
  wooden_axe: 'wooden_tool',
  wooden_sword: 'wooden_tool',
  stone_pickaxe: 'stone_tool',
  stone_axe: 'stone_tool',
  stone_sword: 'stone_tool',
  iron_pickaxe: 'iron_tool',
  iron_axe: 'iron_tool',
  iron_sword: 'iron_tool',
  golden_pickaxe: 'golden_tool',
  golden_axe: 'golden_tool',
  golden_sword: 'golden_tool',
  golden_shovel: 'golden_tool',
  diamond_pickaxe: 'diamond_tool',
  diamond_axe: 'diamond_tool',
  diamond_sword: 'diamond_tool',
  diamond_shovel: 'diamond_tool',
  cobblestone: 'stone_age',
  coal: 'coal_miner',
  iron_ore: 'iron_age',
  raw_iron: 'iron_age',
  raw_gold: 'gold_age',
  gold_ingot: 'gold_age',
  diamond: 'diamond_age',
  // B4 Task 1：牧場——取得任一種生肉或羊毛（熟肉不解鎖：牧場是「開始養」的訊號）
  raw_chicken: 'pasture',
  raw_porkchop: 'pasture',
  raw_mutton: 'pasture',
  raw_beef: 'pasture',
  wool: 'pasture',
  // B13：農業——取得小麥（收成或撿起）→ 農夫；取得麵包（合成）→ 麵包師。
  wheat: 'farmer',
  bread: 'baker',
  // B14：釣魚——取得任一種生魚 → 釣魚翁（熟魚不解鎖：那是烤魚的成果）。
  raw_cod: 'angler',
  raw_salmon: 'angler',
  pufferfish: 'angler',
  tropical_fish: 'angler',
};

/** Apply one game event to the progress state. PURE: the input state is never
 *  mutated — a changed transition returns a FRESH state (unchanged ones return
 *  the original by reference, matching "nothing happened"). Rules:
 *  - obtain/mob-killed/smelt-take/ate/enchanted/level/dungeon-loot in CREATIVE
 *    unlock nothing (infinite blocks are not progression);
 *  - already-done ids never unlock twice (no toast spam);
 *  - smelt-take unlocks hot_stuff; ate unlocks tasty only for apples; enchanted
 *    unlocks enchanter; level ≥ 10 unlocks experienced; dungeon-loot unlocks
 *    dungeon_delver;
 *  - `phase:'night'` only marks `nightSeen`; `phase:'day'` unlocks first_night
 *    once a night has been seen (surviving to dawn). */
export function checkAdvancements(
  state: AdvancementState,
  ev: AdvancementEvent,
): { state: AdvancementState; unlocked: AdvancementId[] } {
  if (ev.type === 'phase') {
    if (ev.phase === 'night') {
      if (state.nightSeen) return { state, unlocked: [] };
      return { state: { done: { ...state.done }, nightSeen: true }, unlocked: [] };
    }
    if (!state.nightSeen || state.done.first_night) return { state, unlocked: [] };
    return {
      state: { done: { ...state.done, first_night: true }, nightSeen: true },
      unlocked: ['first_night'],
    };
  }
  if (ev.mode === 'creative') return { state, unlocked: [] };
  const id =
    ev.type === 'obtain' ? OBTAIN_UNLOCKS[ev.item]
    : ev.type === 'smelt-take' ? 'hot_stuff'
    : ev.type === 'ate' ? (ev.item === 'apple' ? 'tasty' : undefined)
    : ev.type === 'enchanted' ? 'enchanter'
    : ev.type === 'level' ? (ev.level >= 10 ? 'experienced' : undefined)
    : ev.type === 'dungeon-loot' ? 'dungeon_delver'
    : 'monster_hunter';
  if (!id || state.done[id]) return { state, unlocked: [] };
  return { state: { done: { ...state.done, [id]: true }, nightSeen: state.nightSeen }, unlocked: [id] };
}

const ADVANCEMENT_IDS: ReadonlySet<string> = new Set(ADVANCEMENTS.map((a) => a.id));

/** Coerce an untrusted value (IndexedDB record) into a valid state: non-objects
 *  → empty; unknown ids, non-boolean `done` values and a non-boolean
 *  `nightSeen` are dropped. Always returns a fresh object. */
export function sanitizeAdvancements(x: unknown): AdvancementState {
  if (typeof x !== 'object' || x === null) return emptyAdvancements();
  const r = x as { done?: unknown; nightSeen?: unknown };
  const done: Partial<Record<AdvancementId, boolean>> = {};
  if (typeof r.done === 'object' && r.done !== null) {
    for (const [id, value] of Object.entries(r.done)) {
      if (ADVANCEMENT_IDS.has(id) && typeof value === 'boolean') {
        done[id as AdvancementId] = value;
      }
    }
  }
  return { done, nightSeen: r.nightSeen === true };
}

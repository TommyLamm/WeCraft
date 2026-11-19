import { BLOCK } from '../world/blocks';

// B7 Task 5：`tool_break` 是新增的固定音色（group 被忽略）——工具損壞不屬於任何
// 方塊材質，參數不隨材質變化（見下方 `TOOL_BREAK_PARAMS`／`synthParams`）。

/** What a block sounds like (see `materialGroup`). */
export type MaterialGroup =
  | 'dirt'
  | 'grass'
  | 'sand'
  | 'snow'
  | 'stone'
  | 'wood'
  | 'leaves'
  | 'glass'
  | 'water';

/** What the player did to the block. */
export type SoundKind = 'dig' | 'break' | 'place' | 'step' | 'tool_break';

export interface SynthParams {
  filter: 'lowpass' | 'bandpass' | 'highpass';
  freq: number;
  q: number;
  durationSec: number;
  gain: number;
}

/** Block id → material group. Everything unmapped (air, modded ids) is dirt.
 *  **未登錄者 fallback `'dirt'`** → 新增方塊 id 必須同步登錄這張表，否則音效錯
 *  （`sounds.test.ts` 的「表長度 == BLOCK 筆數」斷言就是這條的守門）。 */
const GROUP_BY_BLOCK: Record<number, MaterialGroup> = {
  [BLOCK.GRASS]: 'grass',
  [BLOCK.DIRT]: 'dirt',
  [BLOCK.SAND]: 'sand',
  [BLOCK.SNOW]: 'snow',
  [BLOCK.STONE]: 'stone',
  [BLOCK.COBBLE]: 'stone',
  [BLOCK.COAL_ORE]: 'stone',
  [BLOCK.IRON_ORE]: 'stone',
  [BLOCK.BEDROCK]: 'stone',
  [BLOCK.LOG]: 'wood',
  [BLOCK.PLANKS]: 'wood',
  [BLOCK.CRAFTING_TABLE]: 'wood',
  [BLOCK.FURNACE]: 'stone',
  // B8 Task 2：箱子是木頭聲
  [BLOCK.CHEST]: 'wood',
  [BLOCK.LEAVES]: 'leaves',
  [BLOCK.GLASS]: 'glass',
  [BLOCK.WATER]: 'water',
  // B3 Task 3：雲杉／白樺（未登記者會落到預設 'dirt' 音）
  [BLOCK.SPRUCE_LOG]: 'wood',
  [BLOCK.SPRUCE_LEAVES]: 'leaves',
  [BLOCK.BIRCH_LOG]: 'wood',
  [BLOCK.BIRCH_LEAVES]: 'leaves',
  // B3 Task 4：花／草是草的聲音；原版仙人掌也走草的音色；冰是清脆的玻璃聲
  [BLOCK.DANDELION]: 'grass',
  [BLOCK.POPPY]: 'grass',
  [BLOCK.SHORT_GRASS]: 'grass',
  [BLOCK.CACTUS]: 'grass',
  [BLOCK.ICE]: 'glass',
  // B4 Task 1：羊毛是柔軟質地 → 走既有的 'leaves'（高頻沙沙）音色，
  // 不新增 MaterialGroup 成員（羊毛原版也是柔軟的布料聲）。
  [BLOCK.WOOL]: 'leaves',
  // B5 Task 1：礫石是顆粒質地 → 走 'sand' 的沙沙聲（原版礫石也是顆粒音）；
  // 金礦／鑽石礦是石頭底 → 'stone'；雲杉／白樺板材 → 'wood'。
  [BLOCK.GRAVEL]: 'sand',
  [BLOCK.GOLD_ORE]: 'stone',
  [BLOCK.DIAMOND_ORE]: 'stone',
  [BLOCK.SPRUCE_PLANKS]: 'wood',
  [BLOCK.BIRCH_PLANKS]: 'wood',
  // B6 Task 5：火把是木頭 → 挖掘／腳步／放置音效走 wood 材質
  // （沒有這筆 → materialGroup 落到預設 'dirt'，火把的音效是泥土聲）
  [BLOCK.TORCH]: 'wood',
  // B10 Task 1：床的木框 → 原版床的 sound type 是 wood。
  [BLOCK.BED]: 'wood',
  // B11 Task 1：TNT → 原版 TNT 的 sound type 就是 grass（minecraft.wiki/TNT infobox）。
  [BLOCK.TNT]: 'grass',
  // B13：耕地是泥土聲；小麥四階段是草的聲音（原版 crops 的 sound type 也是 grass）。
  [BLOCK.FARMLAND]: 'dirt',
  [BLOCK.WHEAT_0]: 'grass',
  [BLOCK.WHEAT_1]: 'grass',
  [BLOCK.WHEAT_2]: 'grass',
  [BLOCK.WHEAT_3]: 'grass',
  // B16：流動水（41–48）全部走水源的 water 音色（未登錄會落到預設 'dirt'）。
  [BLOCK.WATER_FLOW_1]: 'water',
  [BLOCK.WATER_FLOW_2]: 'water',
  [BLOCK.WATER_FLOW_3]: 'water',
  [BLOCK.WATER_FLOW_4]: 'water',
  [BLOCK.WATER_FLOW_5]: 'water',
  [BLOCK.WATER_FLOW_6]: 'water',
  [BLOCK.WATER_FLOW_7]: 'water',
  [BLOCK.WATER_FALL]: 'water',
  // B17 Task 11：附魔台是石頭音色（原版 sound type 也是 stone）。
  [BLOCK.ENCHANTING_TABLE]: 'stone',
  // B18：地牢箱木頭聲；生怪磚石頭聲（籠子／鐵框）；不新增 MaterialGroup。
  [BLOCK.DUNGEON_CHEST]: 'wood',
  [BLOCK.MONSTER_SPAWNER]: 'stone',
};

export function materialGroup(blockId: number): MaterialGroup {
  return GROUP_BY_BLOCK[blockId] ?? 'dirt';
}

/** Distance (blocks) at which a sound is still at full volume. */
const NEAR_DIST = 3;
/** Distance (blocks) past which a sound is inaudible. */
const FAR_DIST = 20;

/** Volume by listener distance: 1 within 3 blocks, 0 at 20+, linear between.
 *  Non-finite distance (NaN/±Infinity) → 0 — never a NaN gain. */
export function gainForDistance(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  if (distance <= NEAR_DIST) return 1;
  if (distance >= FAR_DIST) return 0;
  return (FAR_DIST - distance) / (FAR_DIST - NEAR_DIST);
}

/** Step cadence (seconds between footstep sounds) for a horizontal speed in
 *  blocks/s: one step per 1.35 blocks travelled, clamped to [0.3, 0.55].
 *  Standing still (≤0.1) or a non-finite speed → Infinity (never step). */
export function footstepInterval(horSpeed: number): number {
  if (!Number.isFinite(horSpeed) || horSpeed <= 0.1) return Infinity;
  return Math.min(0.55, Math.max(0.3, 1.35 / horSpeed));
}

interface GroupBase {
  filter: SynthParams['filter'];
  freq: number;
  q: number;
}

/** Per-material filter bed the kind modulation scales (Task 9 table). */
const GROUP_BASE: Record<MaterialGroup, GroupBase> = {
  dirt: { filter: 'lowpass', freq: 700, q: 0.7 },
  grass: { filter: 'lowpass', freq: 900, q: 0.7 },
  sand: { filter: 'lowpass', freq: 1200, q: 0.7 },
  snow: { filter: 'lowpass', freq: 600, q: 0.7 },
  stone: { filter: 'bandpass', freq: 1100, q: 1.2 },
  wood: { filter: 'bandpass', freq: 800, q: 1.0 },
  leaves: { filter: 'highpass', freq: 1800, q: 0.8 },
  glass: { filter: 'highpass', freq: 3000, q: 1.0 },
  water: { filter: 'lowpass', freq: 500, q: 0.6 },
};

interface KindMod {
  durationSec: number;
  gain: number;
  /** Frequency scale applied to the material base frequency. */
  scale: number;
}

/** 工具損壞音（近似原版 `entity.item.break`：音量 0.8、pitch 0.8–1.2）。
 *  固定參數——工具損壞不隨方塊材質變化。 */
export const TOOL_BREAK_PARAMS: SynthParams = {
  filter: 'lowpass', freq: 500, q: 0.7, durationSec: 0.25, gain: 0.8,
};

/** Per-action envelope/loudness/pitch modulation (Task 9 table). */
const KIND_MOD: Record<SoundKind, KindMod> = {
  dig: { durationSec: 0.12, gain: 0.5, scale: 1 },
  break: { durationSec: 0.18, gain: 0.6, scale: 0.85 },
  place: { durationSec: 0.09, gain: 0.5, scale: 0.7 },
  step: { durationSec: 0.08, gain: 0.25, scale: 0.9 },
  // B7 Task 5：`tool_break` 的實際參數來源是 `TOOL_BREAK_PARAMS`（`synthParams`
  // 先 early-return）；這裡只為了滿足 `Record<SoundKind, KindMod>` 的型別，
  // **改動時兩邊要同步**。
  tool_break: { durationSec: 0.25, gain: 0.8, scale: 1 },
};

/** Material × action → synthesis parameters for `playOneShot`. */
export function synthParams(group: MaterialGroup, kind: SoundKind): SynthParams {
  // B7 Task 5：工具損壞音是固定音色（`group` 被忽略）→ 在讀 `GROUP_BASE[group]`
  // 之前就回傳，避免無謂的材質查表（回傳拷貝——呼叫端不共用同一個物件）。
  if (kind === 'tool_break') return { ...TOOL_BREAK_PARAMS };
  const base = GROUP_BASE[group];
  const mod = KIND_MOD[kind];
  return {
    filter: base.filter,
    freq: Math.round(base.freq * mod.scale),
    q: base.q,
    durationSec: mod.durationSec,
    gain: mod.gain,
  };
}

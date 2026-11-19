import {
  MAX_CREEPERS,
  type HostileKind,
  type HostileSpawn,
} from './b9-spawn';
import { createCreeper } from './creeper';
import { hashUnit } from './hash';
import { MAX_MOBS, createMob } from './mobs';
import { canSpawnHostile, type SpawnLight } from './spawn-rules';
import { createSpider } from './spider';

// ---- 生怪磚純邏輯（B18 Task 2）----
//
// 世界讀取一律由呼叫端注入（`SpawnerCtx`），本檔不 import Three／DOM，也不碰
// 存檔。生怪磚種類由 seed＋座標決定（`spawnerKindAt`），冷卻與場上清單是暫態。
//
// 規則（設計 §6）：
// - 玩家三維距離 ≤ 16 → 啟動；範圍外回**同一個 state 參考**、不倒數。
// - 冷卻剩餘 > dt → 只倒數；到 0 才嘗試生成。
// - 全域上限（三條敵對清單相加 ≥ 12）、附近 ≥ 6、苦力怕子上限（4，只對苦力怕
//   生怪磚）→ 2 秒後重試。
// - 每次最多 4 個候選：水平 −3..3（不含 (0,0)）、與玩家三維距離 < 1.5 跳過；
//   腳／頭必須非固體、腳下必須固體、腳部非水、`canSpawnHostile`。
// - 成功 → 8–20 秒冷卻；4 次都失敗 → 2 秒後重試。

/** 啟動半徑（三維距離；玩家剛好在 16 格上仍算啟動）。 */
export const SPAWNER_ACTIVATION_RADIUS = 16;
/** 生怪磚 8 格內的敵對總數上限（由呼叫端算好傳入 `nearby`）。 */
export const SPAWNER_MAX_NEARBY = 6;
/** 成功生成後的冷卻下限（秒）。 */
export const SPAWNER_COOLDOWN_MIN_SEC = 8;
/** 成功生成後的冷卻上限（秒，不含）。 */
export const SPAWNER_COOLDOWN_MAX_SEC = 20;
/** 失敗（環境不符／上限／候選全失敗）後的重試秒數。 */
export const SPAWNER_RETRY_SEC = 2;
/** 每次嘗試的候選數。 */
export const SPAWNER_ATTEMPTS = 4;

/** 候選實體與玩家的最小三維距離（嚴格小於 → 跳過）。 */
const MIN_PLAYER_DIST = 1.5;

/** 生怪磚的暫態狀態（不進存檔；重開遊戲由座標重建）。 */
export interface SpawnerState {
  x: number;
  y: number;
  z: number;
  kind: HostileKind;
  /** 距離下次嘗試生成的秒數；成功 8–20、失敗 2。 */
  cooldownSec: number;
}

/** 生成嘗試所需的世界資訊（全部注入，維持純函式）。 */
export interface SpawnerCtx {
  playerPos: { x: number; y: number; z: number };
  /** 三條敵對清單的現在數量（總上限＝三者相加）。 */
  counts: { mobs: number; creepers: number; spiders: number };
  /** 生怪磚 8 格內的敵對總數。 */
  nearby: number;
  lightAt: (x: number, y: number, z: number) => SpawnLight;
  isSolidAt: (x: number, y: number, z: number) => boolean;
  isWaterAt: (x: number, y: number, z: number) => boolean;
  rng?: () => number;
}

/** 一次步進的結果：新狀態（早退時可能是同參考）與這次生成的實體。 */
export interface SpawnerStep {
  state: SpawnerState;
  spawn: HostileSpawn | null;
}

/** 位置 hash → 種類：殭屍 35%／骷髏 30%／蜘蛛 25%／苦力怕 10%。
 *  同 seed＋座標永遠同結果（拆下重放會依新座標換種類）。 */
export function spawnerKindAt(
  seed: number,
  x: number,
  y: number,
  z: number,
): HostileKind {
  const roll = hashUnit(seed, x, y, z);
  if (roll < 0.35) return 'zombie';
  if (roll < 0.65) return 'skeleton';
  if (roll < 0.9) return 'spider';
  return 'creeper';
}

/** 建立生怪磚狀態：種類由座標決定，初始冷卻 2 秒（重開遊戲亦同）。 */
export function createSpawnerState(
  seed: number,
  x: number,
  y: number,
  z: number,
): SpawnerState {
  return { x, y, z, kind: spawnerKindAt(seed, x, y, z), cooldownSec: SPAWNER_RETRY_SEC };
}

/** 三維歐氏距離。 */
function distance3D(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** 失敗路徑：只重設冷卻，回新物件（不 mutate 輸入）。 */
function retry(state: SpawnerState): SpawnerStep {
  return { state: { ...state, cooldownSec: SPAWNER_RETRY_SEC }, spawn: null };
}

/** 依種類建立實體（其餘兩欄為 null，與 `HostileSpawn` 的約定一致）。 */
function spawnFor(
  kind: HostileKind,
  pos: { x: number; y: number; z: number },
  rng: () => number,
): HostileSpawn {
  if (kind === 'creeper') {
    return { kind, mob: null, creeper: createCreeper(pos, rng), spider: null };
  }
  if (kind === 'spider') {
    return { kind, mob: null, creeper: null, spider: createSpider(pos, rng) };
  }
  return { kind, mob: createMob(kind, pos), creeper: null, spider: null };
}

/** 一步生怪磚：倒數／上限／候選／生成。回傳新 state（早退的同參考除外），
 *  不 mutate 輸入。 */
export function stepSpawner(
  state: SpawnerState,
  dt: number,
  ctx: SpawnerCtx,
): SpawnerStep {
  if (!Number.isFinite(dt) || dt <= 0) return { state, spawn: null };
  if (distance3D(state, ctx.playerPos) > SPAWNER_ACTIVATION_RADIUS) {
    return { state, spawn: null };
  }

  const cooldownSec = state.cooldownSec - dt;
  if (cooldownSec > 0) {
    return { state: { ...state, cooldownSec }, spawn: null };
  }

  // 上限先擋：這一幀不消耗任何候選 rng。
  const { counts, nearby } = ctx;
  if (counts.mobs + counts.creepers + counts.spiders >= MAX_MOBS) return retry(state);
  if (nearby >= SPAWNER_MAX_NEARBY) return retry(state);
  if (state.kind === 'creeper' && counts.creepers >= MAX_CREEPERS) return retry(state);

  const rng = ctx.rng ?? Math.random;
  for (let attempt = 0; attempt < SPAWNER_ATTEMPTS; attempt++) {
    const dx = Math.floor(rng() * 7) - 3;
    const dz = Math.floor(rng() * 7) - 3;
    if (dx === 0 && dz === 0) continue; // 生怪磚自己的格子

    const bx = state.x + dx;
    const bz = state.z + dz;
    // 實體站在候選方塊中心；玩家距離用實體位置量（三維）。
    const pos = { x: bx + 0.5, y: state.y, z: bz + 0.5 };
    if (distance3D(pos, ctx.playerPos) < MIN_PLAYER_DIST) continue;

    // 腳部同一 y；腳／頭要非固體、腳下要有地板、腳部不能是水。
    if (ctx.isSolidAt(bx, state.y, bz) || ctx.isSolidAt(bx, state.y + 1, bz)) continue;
    if (!ctx.isSolidAt(bx, state.y - 1, bz)) continue;
    if (ctx.isWaterAt(bx, state.y, bz)) continue;
    if (!canSpawnHostile(ctx.lightAt(bx, state.y, bz))) continue;

    const spawn = spawnFor(state.kind, pos, rng);
    const cooldown =
      SPAWNER_COOLDOWN_MIN_SEC +
      rng() * (SPAWNER_COOLDOWN_MAX_SEC - SPAWNER_COOLDOWN_MIN_SEC);
    return { state: { ...state, cooldownSec: cooldown }, spawn };
  }

  return retry(state);
}

# WeCraft B18 地牢與生怪磚設計（0.21.0）

> 本文件是 B18 批次的設計與需求來源。母規格：
> `docs/superpowers/specs/2026-10-18-wecraft-parity-design.md`。
> 批次範圍由使用者 2026-11-19 指示「繼續下一步工作、內容由實作者決定、完成 plan 後直接執行」
> → 內容由實作者決定。

## 1. 動機

B17（0.20.0）補完經驗與附魔後，規格清單上仍缺一個能讓玩家**主動探索地下**的循環：
目前洞穴只有礦石與黑暗，沒有值得深入的地標。本批加入**地牢（dungeon）＋生怪磚
（monster spawner）＋戰利品箱**，把既有系統接成一个完整的探索循環：

- 地下隨機生成小型地牢（鵝卵石房間）；
- 房間中央有生怪磚，靠近時會持續生成敵對生物；
- 房間角落有兩個戰利品箱，第一次打開時擲出確定性的戰利品；
- 玩家可拆走生怪磚回基地布置（本作沒有絲綢之觸，這是明示偏離原版）。

## 2. 目標與非目標

**目標**
1. 世界生成加入罕見地下地牢：7×7×5 鵝卵石外殼、5×5×3 空氣房間，完整落在一个區塊內。
2. 地牢中心有 `MONSTER_SPAWNER`，兩個角落有 `DUNGEON_CHEST`。
3. 生怪磚純邏輯：玩家 16 格內啟動、8–20 秒週期、附近上限 6、全域上限沿用 12、
   四種敵對生物依位置決定性抽選。
4. 地牢箱第一次右鍵時以 seed＋座標決定性擲出 4–6 疊戰利品（含至少一件稀有物），
   並把方塊轉成普通箱子；內容進既有塊實體存檔鏈。
5. 新方塊 id／tile／物品形式、貼圖、掉落、創造清單、進度（地牢探險家，22 → 23）。
6. `WORLDGEN_VERSION` 2 → 3（地形外觀改變，舊存檔第一次載入跳既有提示）。
7. 誠實文件：README、發布說明、母規格同步；本機 v6／雲端 format 4 **不升版**。

**非目標（明示不做，寫進發布說明）**
- 原版生怪磚的 NBT／生怪蛋／絲綢之觸／火焰粒子／生怪磚音效。
- 原版地牢的礦車箱、蜘蛛網、苔石、刷怪籠變體、地牢互相連通或礦坑。
- 村莊、紅石、新維度、新敵對生物。
- 手機裝置（`devices` 維持 `["desktop"]`）。
- 可自選生怪磚種類（種類由 seed＋座標決定；拆下重放會依新座標換種類）。

## 3. 約束（平台與 repo 規範）

- 本機 `SavePayload` 維持 **v6**、雲端維持 **format 4**、`game.json` 的 `cloudSave` 一字不動。
  新方塊 id、箱子內容、生怪磚狀態都不新增存檔欄位；生怪磚種類由 seed＋座標重算。
- 方塊 id append-only：`DUNGEON_CHEST = 50`、`MONSTER_SPAWNER = 51`。
- tile append-only：`T.SPAWNER_TOP = 52`、`T.SPAWNER_SIDE = 53`、`TILE_COUNT = 54`。
- 新物品 `monster_spawner`（第 117 個 ItemId，堆疊 1）；**不新增配方**（RECIPES 維持 70）。
- 進度 22 → 23；新進度 `dungeon_delver`（地牢探險家）。
- 純邏輯模組不得 import Three／DOM；`main.ts` 的接線一律用 `main.wiring.test.ts` 釘住。
- 遊戲仍須在跨來源 sandbox iframe 內可玩；新互動沿用既有 pointer-lock 釋放／重鎖流程。
- 版本 0.21.0；**不推 tag、不建 Release、不呼叫平台 API**（未獲發布授權）。

## 4. 決定性雜湊（`src/world/hash.ts`）

```ts
export function hash32(a: number, b: number, c: number, d: number): number; // uint32
export function hashUnit(a: number, b: number, c: number, d: number): number; // 0..1
export function mulberry32(seed: number): () => number; // 0..1 PRNG
```

- 四位整數混合（FNV-1a ＋ 一次 avalanche）；負座標、0、非有限輸入都安全（非有限 → 0）。
- `hashUnit` 是 `hash32 / 2^32`，可為 0、不可為 1。
- 用途：地牢是否生成、中心偏移、高度、生怪磚種類、戰利品。**同 seed＋座標必須永遠同結果**。

## 5. 地牢生成（`src/world/dungeon.ts`）

```ts
export interface Dungeon {
  cx: number; cz: number;            // 區塊
  x: number; y: number; z: number;   // 房間外殼中心（世界方塊座標）
  kind: HostileKind;                 // 生怪磚種類
  spawner: { x: number; y: number; z: number };
  chests: Array<{ x: number; y: number; z: number }>; // 固定 2 個
}
export function dungeonAt(seed: number, cx: number, cz: number): Dungeon | null;
export function applyDungeon(data: Uint8Array, cx: number, cz: number, seed: number): Dungeon | null;
export function placeDungeonFurniture(data: Uint8Array, dungeon: Dungeon): void;
export function dungeonChestLoot(seed: number, x: number, y: number, z: number): Array<ItemStack | null> | null;
```

- 生成機率：`DUNGEON_CHANCE = 1 / 48`（每區塊一次 hash 抽選）。
- 中心：`cx*16 + 3..12`、`cz*16 + 3..12` → 7×7 外殼**完全落在同一個區塊**。
- 高度：`y = 8..min(36, 腳下 7×7 最低 surfaceHeight − 6)`；太低（< 8）就跳過。
  房間頂端 `y+4` 保證至少離地表 2 格，不會破到水面或地表。
- 外殼：`x±3, z±3, y..y+4` 全部鵝卵石；內部 `x±2, z±2, y+1..y+3` 空氣。
- 家具：生怪磚 `(x, y+1, z)`；箱子 `(x−2, y+1, z−2)` 與 `(x+2, y+1, z+2)`；
  家具下方 `y` 一律補鵝卵石地板。
- 生成順序（`terrain.ts`）：填地形 → 套地牢外殼／房間 → 切洞穴 → 放礦 → 放家具
  → 樹木／裝飾。洞穴可以自然打穿地牢牆，形成入口；家具在洞穴之後才放，不會被挖掉。
- 戰利品：`dungeonChestLoot` 只對「真的是該區塊地牢箱」的座標回傳 27 格陣列；
  否則 `null`。內容＝**1 件稀有物**（鑽石／金錠／鐵錠）＋ **3–5 件普通物**
  （煤炭、麵包、箭、骨頭、線、火藥、蘋果、皮革、鐵錠、金錠），共 4–6 疊，
  隨機但不重複的 27 格位置。同 seed＋座標永遠同內容。

## 6. 生怪磚（`src/world/spawners.ts`）

```ts
export interface SpawnerState { x: number; y: number; z: number; kind: HostileKind; cooldownSec: number }
export interface SpawnerCtx {
  playerPos: { x: number; y: number; z: number };
  counts: { mobs: number; creepers: number; spiders: number };
  nearby: number; // 生怪磚 8 格內敵對總數
  lightAt: (x: number, y: number, z: number) => SpawnLight;
  isSolidAt: (x: number, y: number, z: number) => boolean;
  isWaterAt: (x: number, y: number, z: number) => boolean;
  rng?: () => number;
}
export function spawnerKindAt(seed: number, x: number, y: number, z: number): HostileKind;
export function createSpawnerState(seed: number, x: number, y: number, z: number): SpawnerState;
export function stepSpawner(state: SpawnerState, dt: number, ctx: SpawnerCtx): { state: SpawnerState; spawn: HostileSpawn | null };
```

- 種類權重：殭屍 35%／骷髏 30%／蜘蛛 25%／苦力怕 10%（位置 hash，不是每輪重抽）。
- 啟動半徑 **16**（三維距離）；玩家不在範圍內 → 同參考、不倒數。
- 冷卻：成功 8–20 秒；全域上限（`MAX_MOBS = 12`）、附近 ≥6、苦力怕上限（4）、
  光照不足、沒有地板、水、玩家太近、4 次候選都失敗 → 2 秒後重試。
- 候選：水平偏移 −3..3（不含 0,0）、腳部同一 y；腳／頭非固體、腳下固體、非水、
  與玩家距離 ≥1.5、`canSpawnHostile(lightAt)`。
- `createSpawnerState` 初始冷卻 2 秒；種類由 `spawnerKindAt` 決定。
- 不在存檔：冷卻與場上生怪磚清單是暫態；重開遊戲後重新掃描，冷卻重新開始。

## 7. 接線（`src/main.ts`）

- 新增 `spawners: Map<string, SpawnerState>`、每秒掃描玩家 16 格內的
  `BLOCK.MONSTER_SPAWNER`；每幀 `stepSpawner` 推進，成功時 push 到
  `mobs`／`creepers`／`spiders` 並發 `mobs-changed`。
- `resetSessionEntities()` 清空 spawners（新局／讀檔／雲端套用）。
- `openChestAt(x,y,z)`：若方塊是 `DUNGEON_CHEST` → 用 `dungeonChestLoot` 建立
  27 格箱子實體、`world.setBlock(... BLOCK.CHEST)`、發 `dungeon-loot` 進度事件；
  否則沿用既有空箱子／既有實體邏輯。
- 挖除／爆炸的箱子濆出與塊實體刪除同時涵蓋 `DUNGEON_CHEST`（防孤兒實體）。
- `dropItemFor(DUNGEON_CHEST)` → `chest`；`MONSTER_SPAWNER` 走
  `itemFromBlock` → `monster_spawner`。
- debug hook 補 `blockAt(x,y,z)`、`spawnerStates()`（純唯讀，供批末瀏覽器驗收）。

## 8. 存檔與回退

- 沒有新存檔欄位；箱子內容走既有 `blockEntities`，本機 v6／雲端 format 4 不變。
- 新方塊 id append-only：0.20.0 讀 0.21.0 存檔時，地牢箱／生怪磚顯示為空氣；
  箱子內容仍在 `blockEntities`（暫時不可達）。回退不新增阻擋，寫進發布說明。
- 地牢地形由 `WORLDGEN_VERSION = 3` 標記；舊存檔第一次載入跳一次「地形已改變」。
- 生怪磚種類、地牢戰利品都由 seed＋座標重算；重開遊戲不會重骰（除非箱子已開過，
  此時讀既有塊實體）。

## 9. 驗收

- 單元：`hash.test.ts`、`spawners.test.ts`、`dungeon.test.ts`、`terrain.test.ts`、
  `blocks.test.ts`、`items.test.ts`、`textures.test.ts`、`advancements.test.ts`、
  `drops.test.ts`、`main.wiring.test.ts`。
- 全套：`npm run typecheck`、`npm test`、`npm run lint`、`npm run test:perf`、`npm run build`。
- 固定工具：pinned ZIP＋lock 解壓到 repo 外，`pack-game.mjs dist`＋`validate-game.mjs`。
- 真實瀏覽器 smoke（repo 外探針）：種子 1337 找一個最近地牢 → 存檔注入玩家到房間
  → `blockAt` 驗證生怪磚／地牢箱 → 右鍵開箱（面板、方塊轉 CHEST、pointer lock 回復）
  → 等生怪磚生成（`spawnerStates`／`mobStates`）→ 0 console error。
- 台灣平台層組合（跨來源 iframe＋頂層原生全螢幕＋Keyboard Lock）維持未驗證，
  不宣稱通過。

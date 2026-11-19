# WeCraft B18 地牢與生怪磚 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 0.21.0 加入地下地牢、生怪磚與戰利品箱，形成「探索 → 戰鬥 → 收穫 → 拆回生怪磚」的循環。

**Architecture:** 純邏輯世界生成（`world/dungeon`、`world/spawners`、`world/hash`）＋既有塊實體／掉落／進度接線；`terrain.ts` 依「地形 → 地牢 → 洞穴 → 礦 → 家具 → 樹」順序生成；`main.ts` 只做掃描、步進、開箱與 debug hook。

**Tech Stack:** TypeScript strict、Three.js 0.170、Vite 5、Vitest 2（jsdom）、既有 pinned Playroom 工具鏈（1.2.0）。

**Spec:** `docs/superpowers/specs/2026-11-19-wecraft-dungeons-spawners-design.md`（母規格：`docs/superpowers/specs/2026-10-18-wecraft-parity-design.md`）

## Global Constraints

- 本機 `SavePayload` 維持 **v6**、雲端維持 **format 4**、`game.json` 的 `cloudSave` 一字不動；**不新增存檔欄位**。
- 方塊 id append-only：`DUNGEON_CHEST = 50`、`MONSTER_SPAWNER = 51`。
- tile append-only：`T.SPAWNER_TOP = 52`、`T.SPAWNER_SIDE = 53`、`TILE_COUNT = 54`（< 64）。
- 新 `ItemId`：`monster_spawner`（第 117 個）；**不新增配方**（`RECIPES` 維持 70）。
- 進度 **22 → 23**：`dungeon_delver`（地牢探險家，打開地牢箱）。
- `WORLDGEN_VERSION` **2 → 3**（地牢改變地形；舊存檔第一次載入跳既有「地形已改變」提示）。
- 地牢：機率 **1/48**、外殼 **7×7×5**、內部 **5×5×3**、`y = 8..min(36, 最低地表−6)`；房間完全在同一個區塊內。
- 生怪磚：啟動半徑 **16**、附近上限 **6**、全域上限沿用 `MAX_MOBS = 12`、冷卻 **8–20 秒**、失敗重試 **2 秒**、每次最多 **4** 個候選；種類權重殭屍 35%／骷髏 30%／蜘蛛 25%／苦力怕 10%。
- 戰利品：每箱 **4–6 疊**，其中 **1 件稀有物**（鑽石／金錠／鐵錠）＋ 3–5 件普通物；同 seed＋座標永遠同內容。
- 純邏輯模組不得 import Three／DOM；`main.ts` 的改動一律要 `main.wiring.test.ts` 釘子。
- 提交訊息格式：`feat(b18): …`／`fix(b18): …`／`test(b18): …`／`docs(b18): …`。
- 每個 Task 完成前必跑：受影響測試檔＋`npm run typecheck`；控制器在批次末跑全套 `npm test`、`npm run lint`、`npm run build`、`npm run test:perf`、pinned pack＋validate。
- 版本 0.21.0；**不推 tag、不建 Release、不呼叫平台 API**。

## Review Focus

1. **極端／惡意座標**（`dungeonAt` 收 `NaN`、`Infinity`、小數、極大負數；`dungeonChestLoot` 收非箱座標）— 期待：回 `null`／不拋錯、不產生越界索引。測試在 Task 2／3。
2. **地形安全**（地牢破到地表／水面、跨越區塊、覆蓋基岩、家具懸空）— 期待：房間頂端至少離地表 2 格、完全在同區塊、y ≥ 8、家具下方有地板。測試在 Task 3／4。
3. **戰利品確定性與合法性**（同座標重算兩次不同、空箱、重複格、數量超過堆疊上限、未知 item id）— 期待：同結果、4–6 疊、27 格、所有 item 都是 `ALL_ITEM_IDS`。測試在 Task 3。
4. **生怪磚邊界**（玩家不在 16 格、dt NaN/0、燈光照亮、腳下無地板、水、全域滿 12、附近滿 6、苦力怕滿 4、候選撞玩家）— 期待：不生成、冷卻正確、不拋錯。測試在 Task 2。
5. **箱子生命週期**（未開箱就被挖／炸、開箱後轉普通箱、重開面板不重骰、方塊實體孤兒）— 期待：掉落 `chest`、內容只擲一次、塊實體與方塊一致。測試在 Task 5（wiring）＋ Task 8（瀏覽器）。

---

### Task 1: 方塊／tile／物品形式與貼圖

**Files:**
- Modify: `src/world/blocks.ts`
- Modify: `src/core/items.ts`
- Modify: `src/render/textures.ts`
- Modify: `src/audio/sounds.ts`
- Test: `src/world/blocks.test.ts`
- Test: `src/core/items.test.ts`
- Test: `src/render/textures.test.ts`
- Test: `src/audio/sounds.test.ts`

**Interfaces:**
- Consumes: 無。
- Produces（後續 Task 依賴，名稱不得再改）：
  - `BLOCK.DUNGEON_CHEST = 50`、`BLOCK.MONSTER_SPAWNER = 51`
  - `T.SPAWNER_TOP = 52`、`T.SPAWNER_SIDE = 53`、`TILE_COUNT = 54`
  - `ItemId` 新增 `'monster_spawner'`；`itemFromBlock(51) === 'monster_spawner'`、`blockFromItem('monster_spawner') === 51`
  - `PLACEABLE` 含 `BLOCK.MONSTER_SPAWNER`；`HOTBAR_DEFAULT` 不含它

- [ ] **Step 1: 在 `blocks.ts` 追加 id、tile 與 BlockDef**

在 `BLOCK` 尾端追加：
```ts
  // B18：地牢箱（append-only 50；沒有物品形式，開箱後轉普通箱子）
  DUNGEON_CHEST: 50,
  // B18：生怪磚（append-only 51；有物品形式，可拆回基地）
  MONSTER_SPAWNER: 51,
```
在 `T` 尾端追加：
```ts
  // B18：生怪磚 top／side（tile 52、53 → TILE_COUNT = 54）
  SPAWNER_TOP: 52, SPAWNER_SIDE: 53,
```
把 `TILE_COUNT` 改成 `T.SPAWNER_SIDE + 1`。在 `DEFS` 尾端追加：
```ts
  // B18：地牢箱——外觀與普通箱子相同，開箱時轉成 CHEST。
  50: { id: 50, name: 'dungeon_chest', hardness: 2.5, blastResistance: 2.5, solid: true, transparent: false, shape: 'cube', top: T.CHEST, side: T.CHEST, bottom: T.CHEST, requiredTool: null, fastTool: 'axe' },
  // B18：生怪磚——原版硬度 5、鎬可挖；本作沒有絲綢之觸，直接掉自身（明示偏離）。
  51: { id: 51, name: 'monster_spawner', hardness: 5, blastResistance: 5, solid: true, transparent: false, shape: 'cube', top: T.SPAWNER_TOP, side: T.SPAWNER_SIDE, bottom: T.SPAWNER_TOP, requiredTool: { kind: 'pickaxe', level: 0 }, fastTool: 'pickaxe' },
```
`PLACEABLE` 尾端加 `BLOCK.MONSTER_SPAWNER`；**不要**加 `DUNGEON_CHEST`。

- [ ] **Step 2: 在 `items.ts` 補物品形式**

- `ItemId` union 尾端加 `| 'monster_spawner'`（註解寫 B18 第 117 個）。
- `ITEM_IDS` 加 `monster_spawner: true`。
- `ALL_ITEM_IDS` 上方註解把 116 改成 117，補「B18 的 1 個生怪磚」。
- `BLOCK_PAIRS` 尾端加 `['monster_spawner', BLOCK.MONSTER_SPAWNER]`。
- `STACK_ONE` 加 `'monster_spawner'`（方塊帶狀態，堆疊 1）。
- `DISPLAY_NAMES` 不用改（自動得到 `Monster Spawner`）。

- [ ] **Step 3: 在 `textures.ts` 畫兩張生怪磚 tile**

在 `T.ENCHANTING_SIDE` 的 `put` 之後追加（全部 alpha 255，不可留洋紅）：
```ts
  // B18：生怪磚（tile 52／53）——深鐵灰底、外框、直欄籠子與中央微光。
  const SPAWNER_BASE: RGBA = [44, 46, 52, 255];
  const SPAWNER_BAR: RGBA = [112, 118, 126, 255];
  put(T.SPAWNER_SIDE, (x, y, r) => {
    const frame = y <= 1 || y >= 14;
    const bar = x === 2 || x === 5 || x === 8 || x === 11 || x === 14;
    if (bar) return vary(SPAWNER_BAR, r, 12);
    if (frame) return vary([70, 72, 80, 255], r, 10);
    const glow = x >= 6 && x <= 9 && y >= 6 && y <= 9 ? 14 : 0;
    const c = vary(SPAWNER_BASE, r, 12);
    return [clamp255(c[0] + glow), clamp255(c[1] + glow * 0.7), clamp255(c[2] + glow), 255];
  });
  put(T.SPAWNER_TOP, (x, y, r) => {
    const frame = x <= 1 || x >= 14 || y <= 1 || y >= 14;
    if (frame) return vary([70, 72, 80, 255], r, 10);
    const rivet = (x === 3 || x === 12) && (y === 3 || y === 12);
    if (rivet) return vary(SPAWNER_BAR, r, 10);
    const glow = x >= 6 && x <= 9 && y >= 6 && y <= 9 ? 18 : 0;
    const c = vary(SPAWNER_BASE, r, 12);
    return [clamp255(c[0] + glow), clamp255(c[1] + glow * 0.7), clamp255(c[2] + glow), 255];
  });
```

- [ ] **Step 3b: 補 `sounds.ts` 的材質表**

`GROUP_BY_BLOCK` 尾端加（**不新增音色**，只讓新方塊走既有材質）：
```ts
  // B18：地牢箱是木頭聲；生怪磚是石頭聲（籠子／鐵框）。
  [BLOCK.DUNGEON_CHEST]: 'wood',
  [BLOCK.MONSTER_SPAWNER]: 'stone',
```
`sounds.test.ts` 的手動對照表同步加這兩筆（表長度必須等於 `Object.keys(BLOCK).length`）。

- [ ] **Step 4: 更新測試**

`blocks.test.ts` 新增：
```ts
it('B18: dungeon chest and monster spawner use appended ids and tiles', () => {
  expect(BLOCK.DUNGEON_CHEST).toBe(50);
  expect(BLOCK.MONSTER_SPAWNER).toBe(51);
  expect(T.SPAWNER_TOP).toBe(52);
  expect(T.SPAWNER_SIDE).toBe(53);
  expect(TILE_COUNT).toBe(54);
  const chest = getBlockDef(BLOCK.DUNGEON_CHEST);
  expect(chest).toMatchObject({ name: 'dungeon_chest', top: T.CHEST, side: T.CHEST, requiredTool: null });
  const spawner = getBlockDef(BLOCK.MONSTER_SPAWNER);
  expect(spawner).toMatchObject({ name: 'monster_spawner', hardness: 5, blastResistance: 5, top: T.SPAWNER_TOP, side: T.SPAWNER_SIDE, requiredTool: { kind: 'pickaxe', level: 0 }, fastTool: 'pickaxe' });
  expect(PLACEABLE).toContain(BLOCK.MONSTER_SPAWNER);
  expect(PLACEABLE).not.toContain(BLOCK.DUNGEON_CHEST);
  expect(HOTBAR_DEFAULT).not.toContain(BLOCK.MONSTER_SPAWNER);
});
```
把既有 `T.ENCHANTING_SIDE === TILE_COUNT - 1` 改成 `T.SPAWNER_SIDE === TILE_COUNT - 1`，並保留 `T.SPAWNER_TOP === T.SPAWNER_SIDE - 1`；所有寫死 `TILE_COUNT === 52` 的地方改 54；`Math.max(...Object.values(BLOCK))` 改 51。
`items.test.ts`：`TOTAL_ITEM_COUNT = 117`；`BLOCK_ITEMS` 加 `'monster_spawner'`；`BLOCK_ONLY_STATES` 加 `BLOCK.DUNGEON_CHEST`；新增
```ts
it('B18: monster spawner has an item form, dungeon chest does not', () => {
  expect(itemFromBlock(BLOCK.MONSTER_SPAWNER)).toBe('monster_spawner');
  expect(blockFromItem('monster_spawner')).toBe(BLOCK.MONSTER_SPAWNER);
  expect(maxStack('monster_spawner')).toBe(1);
  expect(itemFromBlock(BLOCK.DUNGEON_CHEST)).toBeNull();
});
```
`textures.test.ts` 新增：兩張 spawner tile 全不透明、非洋紅、side 至少 5 欄比底色亮（`tileStats` 或逐像素平均）。

- [ ] **Step 5: 跑測試**

Run: `npx vitest run src/world/blocks.test.ts src/core/items.test.ts src/render/textures.test.ts`
Expected: PASS。

- [ ] **Step 6: Commit**

```bash
git add src/world/blocks.ts src/core/items.ts src/render/textures.ts src/world/blocks.test.ts src/core/items.test.ts src/render/textures.test.ts
git commit -m "feat(b18): 地牢箱與生怪磚方塊／物品／貼圖（id 50-51、tile 52-53）"
```

---

### Task 2: 決定性雜湊與生怪磚純邏輯

**Files:**
- Create: `src/world/hash.ts`
- Create: `src/world/spawners.ts`
- Test: `src/world/hash.test.ts`
- Test: `src/world/spawners.test.ts`

**Interfaces:**
- Consumes: `HostileKind`／`HostileSpawn`（`world/b9-spawn`）、`MAX_MOBS`／`createMob`（`world/mobs`）、`createCreeper`、`createSpider`、`canSpawnHostile`／`SpawnLight`。
- Produces（後續 Task 依賴）：
  - `hash32(a,b,c,d): number`、`hashUnit(a,b,c,d): number`、`mulberry32(seed): () => number`
  - `SpawnerState`、`SpawnerCtx`、`SpawnerStep`
  - `SPAWNER_ACTIVATION_RADIUS = 16`、`SPAWNER_MAX_NEARBY = 6`、`SPAWNER_COOLDOWN_MIN_SEC = 8`、`SPAWNER_COOLDOWN_MAX_SEC = 20`、`SPAWNER_RETRY_SEC = 2`、`SPAWNER_ATTEMPTS = 4`
  - `spawnerKindAt(seed,x,y,z): HostileKind`
  - `createSpawnerState(seed,x,y,z): SpawnerState`
  - `stepSpawner(state, dt, ctx): { state: SpawnerState; spawn: HostileSpawn | null }`

- [ ] **Step 1: 寫 `hash.test.ts` 的失敗測試**

```ts
import { describe, expect, it } from 'vitest';
import { hash32, hashUnit, mulberry32 } from './hash';

describe('hash32', () => {
  it('is deterministic and uint32', () => {
    const a = hash32(1337, 3, -7, 42);
    expect(a).toBe(hash32(1337, 3, -7, 42));
    expect(Number.isInteger(a)).toBe(true);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(2 ** 32);
  });
  it('separates coordinates/seed/salt', () => {
    expect(hash32(1, 2, 3, 4)).not.toBe(hash32(1, 2, 3, 5));
    expect(hash32(1, 2, 3, 4)).not.toBe(hash32(-1, 2, 3, 4));
  });
  it('never throws on non-finite input', () => {
    expect(Number.isFinite(hash32(NaN, Infinity, -Infinity, 1))).toBe(true);
  });
});
describe('hashUnit', () => {
  it('stays in [0, 1)', () => {
    for (let i = 0; i < 100; i++) {
      const v = hashUnit(1337, i, -i, 9);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
describe('mulberry32', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = mulberry32(7); const b = mulberry32(7);
    for (let i = 0; i < 20; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run src/world/hash.test.ts`
Expected: FAIL（`Cannot find module './hash'`）。

- [ ] **Step 3: 實作 `hash.ts`**

用 32-bit FNV-1a 混合四個整數（非有限 → 0），再做一次 avalanche；`hashUnit = hash32 / 2^32`；`mulberry32` 用標準常數。所有函式純、無 import。

- [ ] **Step 4: 寫 `spawners.test.ts` 的失敗測試**

至少涵蓋：
```ts
const light = (over = {}) => ({ sky: 0, internalSky: 0, block: 0, lit: true, ...over });
const ctx = (over: Partial<SpawnerCtx> = {}): SpawnerCtx => ({
  playerPos: { x: 0.5, y: 10, z: 0.5 },
  counts: { mobs: 0, creepers: 0, spiders: 0 },
  nearby: 0,
  lightAt: () => light(),
  isSolidAt: (x, y, z) => y === 9, // floor only
  isWaterAt: () => false,
  rng: () => 0.5,
  ...over,
});
```
測試：種類決定性與四種都抽得到；`createSpawnerState` 冷卻 2；玩家 16 格外不變；dt 0/NaN 不變；冷卻倒數到 0 才嘗試；成功生成時 `spawn.kind === state.kind`、實體型別正確、冷卻 8–20；腳下無地板／腳部固體／水／亮處／總上限／nearby ≥6／苦力怕上限 → 回 `SPAWNER_RETRY_SEC` 且 `spawn === null`；4 次候選都撞玩家 → 重試；候選不會生成在玩家 1.5 格內。

- [ ] **Step 5: 實作 `spawners.ts`**

嚴格照設計 §6：
- `spawnerKindAt`：`hashUnit(seed,x,y,z)` → `<0.35 zombie`、`<0.65 skeleton`、`<0.90 spider`、`else creeper`。
- `createSpawnerState`：`cooldownSec = SPAWNER_RETRY_SEC`。
- `stepSpawner`：
  - `dt` 非有限或 ≤0 → 同參考。
  - 三維距離 > 16 → 同參考。
  - `cooldownSec - dt > 0` → 回新 state（只減冷卻）。
  - 上限／nearby／苦力怕子上限 → 冷卻 2 秒、無生成。
  - 4 次：`dx = floor(rng()*7)-3`、`dz = floor(rng()*7)-3`；跳過 `(0,0)`；候選點與玩家距離 <1.5 跳過；腳／頭固體、腳下非固體、水、`!canSpawnHostile` 跳過；成功則用 `createMob`／`createCreeper`／`createSpider` 建實體，冷卻 `8 + rng()*12`。
  - 4 次都失敗 → 冷卻 2 秒。
- 回傳 state 一律是新物件（除了早退的同參考）；不 mutate 輸入。

- [ ] **Step 6: 跑測試**

Run: `npx vitest run src/world/hash.test.ts src/world/spawners.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 7: Commit**

```bash
git add src/world/hash.ts src/world/spawners.ts src/world/hash.test.ts src/world/spawners.test.ts
git commit -m "feat(b18): 決定性雜湊與生怪磚純邏輯（種類／冷卻／生成條件）"
```

---

### Task 3: 地牢生成與戰利品

**Files:**
- Create: `src/world/dungeon.ts`
- Test: `src/world/dungeon.test.ts`

**Interfaces:**
- Consumes: `hash32`／`hashUnit`／`mulberry32`、`spawnerKindAt`、`surfaceHeight`、`BLOCK`、`CHUNK_SIZE`／`chunkIndex`、`ItemStack`／`ALL_ITEM_IDS`／`maxStack`。
- Produces（Task 4／5 依賴）：
  - `Dungeon`、`DUNGEON_CHANCE = 1/48`
  - `dungeonAt(seed,cx,cz): Dungeon | null`
  - `applyDungeon(data,cx,cz,seed): Dungeon | null`
  - `placeDungeonFurniture(data,dungeon): void`
  - `dungeonChestLoot(seed,x,y,z): Array<ItemStack | null> | null`

- [ ] **Step 1: 寫 `dungeon.test.ts` 的失敗測試**

用 helper 掃描找地牢：
```ts
function findDungeon(seed: number): Dungeon {
  for (let r = 0; r < 64; r++) {
    for (let cz = -r; cz <= r; cz++) {
      for (let cx = -r; cx <= r; cx++) {
        if (Math.max(Math.abs(cx), Math.abs(cz)) !== r) continue;
        const d = dungeonAt(seed, cx, cz);
        if (d) return d;
      }
    }
  }
  throw new Error('no dungeon found');
}
```
測試：
- `dungeonAt(1337, ...)` 同輸入同結果；`NaN`／`Infinity`／小數 → `null`。
- 掃描 64×64 區塊至少找到 1 個；所有 `Dungeon` 的房間 `x±3`／`z±3` 都在 `cx*16..cx*16+15` 內；`y >= 8`、`y <= 36`；`spawner` 與 2 個 chests 都在內部；chests 不重疊；`kind` 是四種之一。
- 房間頂端 `y+4` < 腳下 7×7 的 `surfaceHeight` 最小值 − 1。
- `applyDungeon` 用全 `STONE` 的 `Uint8Array`：外殼角是 `COBBLE`、內部是 `AIR`、`y=200` 的 marker 不變。
- `placeDungeonFurniture`：生怪磚／兩個 `DUNGEON_CHEST` 就位，家具下方是 `COBBLE`。
- `dungeonChestLoot`：同座標同結果；長度 27；4–6 個非 null；索引不重複；item 都在 `ALL_ITEM_IDS`；count 1..`maxStack(item)`；至少 1 個 `diamond`／`gold_ingot`／`iron_ingot`；非箱座標／錯 y／非法座標 → `null`。

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run src/world/dungeon.test.ts`
Expected: FAIL（`Cannot find module './dungeon'`）。

- [ ] **Step 3: 實作 `dungeon.ts`**

照設計 §5：
- `dungeonAt`：整數檢查 → `hashUnit(seed,cx,cz,0xd06e) >= 1/48` → 算中心／最低地表 → y 範圍 → 種類 → 回傳。
- `applyDungeon`：7×7×5 填 `COBBLE`，內部 5×5×3 填 `AIR`；只寫本區塊 local 座標。
- `placeDungeonFurniture`：先補家具下方地板 `COBBLE`，再放 `MONSTER_SPAWNER`／`DUNGEON_CHEST`。
- `dungeonChestLoot`：用 `dungeonAt` 找本區塊地牢並比對 chest 座標；`mulberry32(hash32(seed,x,y,z,0x1007))`；1 件稀有物（鑽石 40%／金錠 30%／鐵錠 30%）＋ 3–5 件普通物；普通物從 `coal 1-4`、`bread 1-2`、`arrow 2-6`、`bone 1-3`、`string 1-3`、`gunpowder 1-2`、`apple 1-2`、`leather 1-3`、`iron_ingot 1-2` 均勻抽；放進不重複的 27 格索引。
- 不 import DOM／Three；不得 import `block-entities`（避免把掉落系統拉進世界生成）。

- [ ] **Step 4: 跑測試**

Run: `npx vitest run src/world/dungeon.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/world/dungeon.ts src/world/dungeon.test.ts
git commit -m "feat(b18): 地牢生成、家具與決定性戰利品表"
```

---

### Task 4: 世界生成接線與 `WORLDGEN_VERSION` 3

**Files:**
- Modify: `src/world/terrain.ts`
- Modify: `src/world/worldgen.ts`
- Test: `src/world/terrain.test.ts`
- Test: `src/world/worldgen.test.ts`

**Interfaces:**
- Consumes: `applyDungeon`／`placeDungeonFurniture`（Task 3）。
- Produces: `generateChunk` 產出的區塊含地牢；`WORLDGEN_VERSION = 3`。

- [ ] **Step 1: 改 `worldgen.test.ts`**

把「the worldgen version is 2」改成 3，註解寫「B18：地牢改變地形」。其餘 `needsWorldgenNotice` 測試不需改（用常數相對值）。

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run src/world/worldgen.test.ts`
Expected: FAIL（expected 2 to be 3）。

- [ ] **Step 3: 重構 `generateChunk` 為五段**

保持既有地形／洞穴／礦物條件**逐字不變**，只改順序：
1. 既有逐柱填地形（含水面）。
2. `const dungeon = applyDungeon(data, cx, cz, seed);`
3. 既有洞穴切挖改成獨立的逐柱／逐 y 迴圈（條件仍是 `y > 3 && y < h - 2 && id !== BEDROCK && id !== WATER`，讀 `data[chunkIndex(...)]`）。
4. `placeOres(...)`。
5. `if (dungeon) placeDungeonFurniture(data, dungeon);`
6. `plantTrees(...)`、`plantDecorations(...)`（順序不變）。
`worldgen.ts` 的 `WORLDGEN_VERSION` 改 3 並更新檔頭註解。

- [ ] **Step 4: 加 `terrain.test.ts` 的地牢測試**

```ts
it('B18: a generated dungeon has a spawner, two dungeon chests and solid floors', () => {
  const d = findDungeon(1337); // 同 Task 3 helper，或直接掃描
  const c = generateChunk(d.cx, d.cz, 1337);
  const at = (x: number, y: number, z: number) =>
    c[chunkIndex(x - d.cx * 16, y, z - d.cz * 16)];
  expect(at(d.spawner.x, d.spawner.y, d.spawner.z)).toBe(BLOCK.MONSTER_SPAWNER);
  for (const chest of d.chests) {
    expect(at(chest.x, chest.y, chest.z)).toBe(BLOCK.DUNGEON_CHEST);
    expect(at(chest.x, chest.y - 1, chest.z)).toBe(BLOCK.COBBLE);
  }
  expect(at(d.spawner.x, d.spawner.y - 1, d.spawner.z)).toBe(BLOCK.COBBLE);
});
```
（若該區塊的洞穴剛好切掉外殼，測試只釘家具與地板，不釘每個外殼格。）

- [ ] **Step 5: 跑世界生成測試＋全套地形**

Run: `npx vitest run src/world/terrain.test.ts src/world/worldgen.test.ts src/world/worldgen-stats.test.ts src/world/ores-stats.test.ts`
Expected: PASS（效能在 500 ms／16 區塊內）。

- [ ] **Step 6: Commit**

```bash
git add src/world/terrain.ts src/world/worldgen.ts src/world/terrain.test.ts src/world/worldgen.test.ts
git commit -m "feat(b18): 地牢接入世界生成並升 worldgenVersion 3"
```

---

### Task 5: 地牢箱互動、掉落與「地牢探險家」進度

**Files:**
- Modify: `src/main.ts`
- Modify: `src/core/advancements.ts`
- Modify: `src/world/drops.ts`
- Test: `src/main.wiring.test.ts`
- Test: `src/core/advancements.test.ts`
- Test: `src/world/drops.test.ts`

**Interfaces:**
- Consumes: `dungeonChestLoot`（Task 3）、`BLOCK.DUNGEON_CHEST`（Task 1）。
- Produces:
  - `AdvancementId` 新增 `'dungeon_delver'`；`AdvancementEvent` 新增 `{ type: 'dungeon-loot'; mode: GameMode }`
  - `dropItemFor(BLOCK.DUNGEON_CHEST) === 'chest'`
  - `openChestAt` 首次開地牢箱時填入戰利品並把方塊轉 `BLOCK.CHEST`

- [ ] **Step 1: 改 `advancements.ts` 與測試**

`AdvancementId` 加 `'dungeon_delver'`；`ADVANCEMENTS` 尾端加：
```ts
  // B18：第一次打開地牢戰利品箱。
  { id: 'dungeon_delver', title: '地牢探險家', description: '打開地牢的戰利品箱', icon: 'monster_spawner' },
```
`AdvancementEvent` 加 `| { type: 'dungeon-loot'; mode: GameMode }`；`checkAdvancements` 的 id 三元式加 `: ev.type === 'dungeon-loot' ? 'dungeon_delver'`（排在 `enchanted`／`level` 之後）。更新測試：`ADVANCEMENTS` 長度 23、最後一項是 `dungeon_delver`、survival 事件解鎖、creative 不解鎖、重複事件不解鎖。

- [ ] **Step 2: 改 `drops.ts` 與測試**

`dropItemFor` 在 `STONE` override 附近加：
```ts
  // B18：地牢箱挖掉掉普通箱子（未開箱就挖＝沒有戰利品）。
  if (blockId === BLOCK.DUNGEON_CHEST) return 'chest';
```
`drops.test.ts` 加 `expect(dropItemFor(BLOCK.DUNGEON_CHEST)).toBe('chest')`、`expect(dropItemFor(BLOCK.MONSTER_SPAWNER)).toBe('monster_spawner')`。

- [ ] **Step 3: 改 `main.ts` 的開箱與破壞路徑**

- import `dungeonChestLoot`；`world/block-entities` 的 import 加 `CHEST_SLOTS`。
- `openChestAt` 開頭：
```ts
  const dungeonChest = world.getBlock(x, y, z) === BLOCK.DUNGEON_CHEST;
  const existing = blockEntities.get(key);
  if (dungeonChest) {
    const chest = emptyChestEntity(x, y, z);
    chest.slots = dungeonChestLoot(settings.seed, x, y, z)
      ?? new Array<ItemStack | null>(CHEST_SLOTS).fill(null);
    blockEntities.set(key, chest);
    world.setBlock(x, y, z, BLOCK.CHEST);
    applyAdvancement({ type: 'dungeon-loot', mode: currentMode });
  } else if (!existing || existing.kind !== 'chest') {
    blockEntities.set(key, emptyChestEntity(x, y, z));
  }
```
（照既有 `openChestAt` 的變數與 `CHEST_SLOTS` import 調整；不要重複 `const existing`。）
- 右鍵分支：`hitBlock === BLOCK.CHEST || hitBlock === BLOCK.DUNGEON_CHEST`。
- 挖除路徑：`if (id === BLOCK.CHEST || id === BLOCK.DUNGEON_CHEST)`。
- `runExplosion`：`b.blockId === BLOCK.CHEST || b.blockId === BLOCK.DUNGEON_CHEST || b.blockId === BLOCK.FURNACE`。
- `applyAdvancement` 的 `dungeon-loot` 事件只發一次（方塊已轉 CHEST，重開不會再進 dungeonChest 分支）。

- [ ] **Step 4: 加 `main.wiring.test.ts` 釘子**

```ts
describe('main.ts 接線（B18：地牢箱）', () => {
  it('the dungeon chest is opened through the shared chest panel and converted to a normal chest', () => {
    const body = functionBody('openChestAt');
    expect(body).toContain('dungeonChestLoot(');
    expect(body).toContain('world.setBlock(x, y, z, BLOCK.CHEST)');
    expect(body).toContain('blockEntities.set(key, chest)');
    expect(body).toContain("applyAdvancement({ type: 'dungeon-loot'");
  });
  it('right-click and break/explosion paths include DUNGEON_CHEST', () => {
    expect(blockAfter('if (wantPlace) {')).toContain('hitBlock === BLOCK.DUNGEON_CHEST');
    expect(functionBody('runExplosion')).toContain('BLOCK.DUNGEON_CHEST');
    expect(playingBranchBody()).toContain('id === BLOCK.DUNGEON_CHEST');
  });
});
```

- [ ] **Step 5: 跑測試**

Run: `npx vitest run src/core/advancements.test.ts src/world/drops.test.ts src/main.wiring.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 6: Commit**

```bash
git add src/main.ts src/core/advancements.ts src/world/drops.ts src/main.wiring.test.ts src/core/advancements.test.ts src/world/drops.test.ts
git commit -m "feat(b18): 地牢箱開箱／掉落／地牢探險家進度"
```

---

### Task 6: 生怪磚執行期接線與 debug hook

**Files:**
- Modify: `src/main.ts`
- Test: `src/main.wiring.test.ts`

**Interfaces:**
- Consumes: `SpawnerState`／`createSpawnerState`／`stepSpawner`／`SPAWNER_*`（Task 2）、`BLOCK.MONSTER_SPAWNER`。
- Produces:
  - `spawners: Map<string, SpawnerState>`（模組內）
  - `scanSpawners()`、`spawnersTick(dt)`
  - `WecraftDebug.blockAt(x,y,z)`、`WecraftDebug.spawnerStates()`
  - 新局／讀檔／雲端套用時 `spawners.clear()`

- [ ] **Step 1: 加狀態與函式**

先 import `type HostileKind`（`world/b9-spawn`）與 Task 2 的 spawner 介面。在 `spawnAcc` 附近加：
```ts
const spawners = new Map<string, SpawnerState>();
let spawnerScanAcc = 0;
const SPAWNER_SCAN_INTERVAL_SEC = 1;
```
`scanSpawners()`：掃玩家所在格 ±16（y 夾在 0..255），把 `world.getBlock(...) === BLOCK.MONSTER_SPAWNER` 的格子加入 map（缺就用 `createSpawnerState(settings.seed,x,y,z)`），並移除「方塊不再是生怪磚／距離 > 32」的舊項目。
`spawnersTick(dt)`：
- 每秒掃一次。
- 對每個 state：方塊不是生怪磚 → delete；算 8 格內敵對總數 `nearby`；呼叫 `stepSpawner`；寫回 state；有 `spawn` 就 push 到 `mobs`／`creepers`／`spiders`（同 `spawnTick` 的形狀）並在最後發一次 `mobs-changed`。
- `lightAt` 用 `spawnLightAt(world,x,y,z,clock.t)`，`isSolidAt`／`isWaterAt` 用 `world.isSolid`／`isWaterBlock(world.getBlock(...))`。
- 不要在 `spawnersTick` 內 import Three／DOM。

- [ ] **Step 2: 接到主迴圈與 session 邊界**

- 在 `if (state === 'playing') {` 的 `spawnTick` 附近呼叫 `spawnersTick(dt);`（每幀，內建掃描節流）。
- `resetSessionEntities()` 加 `spawners.clear(); spawnerScanAcc = 0;`。
- `WecraftDebug` 加：
```ts
  blockAt: (x: number, y: number, z: number) => number;
  spawnerStates: () => Array<{ x: number; y: number; z: number; kind: HostileKind; cooldownSec: number }>;
```
`window.__wecraft` 對應加唯讀映射（`blockAt` 回 `world.getBlock`；`spawnerStates` 回新陣列）。

- [ ] **Step 3: 加 `main.wiring.test.ts` 釘子**

```ts
describe('main.ts 接線（B18：生怪磚）', () => {
  it('spawners are scanned and stepped from the playing loop', () => {
    expect(countOf('spawnersTick(dt)')).toBe(1);
    const scan = functionBody('scanSpawners');
    expect(scan).toContain('BLOCK.MONSTER_SPAWNER');
    expect(scan).toContain('createSpawnerState(');
    const tick = functionBody('spawnersTick');
    expect(tick).toContain('stepSpawner(');
    expect(tick).toContain('spawnLightAt(');
    expect(tick).toContain('mobs-changed');
  });
  it('a session reset clears the spawner registry', () => {
    expect(functionBody('resetSessionEntities')).toContain('spawners.clear()');
  });
  it('the debug hook exposes read-only block/spawner state', () => {
    expect(mainSource).toContain('blockAt: (x, y, z)');
    expect(mainSource).toContain('spawnerStates: ()');
  });
});
```

- [ ] **Step 4: 跑測試**

Run: `npx vitest run src/main.wiring.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/main.ts src/main.wiring.test.ts
git commit -m "feat(b18): 生怪磚掃描／步進／生成接線與 debug hook"
```

---

### Task 7: 版本、README、發布說明與母規格同步

**Files:**
- Modify: `game.json`
- Modify: `package.json`
- Modify: `README.md`
- Create: `docs/releases/v0.21.0.md`
- Modify: `docs/superpowers/specs/2026-10-18-wecraft-parity-design.md`

**Interfaces:**
- Consumes: Task 1–6 的實際行為。
- Produces: 0.21.0 文件與版本一致。

- [ ] **Step 1: 版本**

`game.json` 與 `package.json` 的 `version` 改 `0.21.0`。`game.json` 的 `instructions` 尾端追加一句：
「地下藏有地牢與生怪磚：地牢箱第一次打開會出現戰利品，靠近生怪磚會持續生成怪物；生怪磚可用鎬拆下帶走。」
`cloudSave` 一字不動。

- [ ] **Step 2: README**

- 檔頭／Description／特色：加「地牢與生怪磚（0.21.0）」，目前版本改 0.21.0。
- 新增「地牢與生怪磚（0.21.0）」條目：1/48 區塊、7×7×5、生怪磚種類與生成規則、地牢箱 4–6 疊、拆生怪磚、`dungeon_delver`（累計 23 項）。
- 存檔段落：新方塊 id 50/51 append-only；0.20.0 讀 0.21.0 顯示空氣；回退不新增阻擋；本機 v6／雲端 format 4 不變；`WORLDGEN_VERSION` 3 與地形提示。
- 「與原版的差異」新增 **0.21.0（B18 地牢與生怪磚）新增的簡化**：無生怪蛋／絲綢之觸／NBT／火焰粒子／音效；種類由座標決定；地牢固定 7×7×5、無礦車箱／蜘蛛網／苔石／礦坑；戰利品表簡化；生怪磚可拆（偏離原版）。
- 專案狀態尾端加 B18 段落與驗證數字（Task 8 回填）。

- [ ] **Step 3: 發布說明 `docs/releases/v0.21.0.md`**

照 0.20.0 格式：新增／修正／存檔格式與相容性提示／已知問題／驗證。驗證區塊先留 `Task 8 回填` 的標記，Task 8 完成後填入實際數字；明確寫「未推 tag、未建 Release、未平台上架」。

- [ ] **Step 4: 母規格**

- §B18 新增「地牢與生怪磚（版本 0.21.0）」：目標、規則、存檔、驗收。
- §5.2 狀態加 B18；§6 已知簡化加 B18 段；§7 決策記錄加「B18 由使用者 2026-11-19 指示續作、內容由實作者決定；未獲發布授權」。
- 保持既有 B1–B17 文字不重寫。

- [ ] **Step 5: 跑文件與型別檢查**

Run: `npm run typecheck`
Expected: PASS。

- [ ] **Step 6: Commit**

```bash
git add game.json package.json README.md docs/releases/v0.21.0.md docs/superpowers/specs/2026-10-18-wecraft-parity-design.md
git commit -m "docs(b18): 0.21.0 版本、README、發布說明與母規格同步"
```

---

### Task 8: 批次驗證與真實瀏覽器 smoke

**Files:**
- Modify: `docs/releases/v0.21.0.md`（回填驗證數字）
- Modify: `README.md`（回填驗證數字）
- Test: repo 外 `/tmp/opencode/wecraft-b18-smoke.mjs`（不進版控）

**Interfaces:**
- Consumes: 全部 Task 的成品。
- Produces: 可引用的驗證證據與最終回報。

- [ ] **Step 1: 全套本地驗證**

Run:
```bash
npm run typecheck
npm test
npm run lint
npm run test:perf
npm run build
```
Expected: 全部 exit 0；記下 test 檔數／項數、build 大小、perf 數字。

- [ ] **Step 2: pinned 工具 pack＋validate**

```bash
sha256sum .playroom/tools/playroom-game-tools-1.2.0.zip
cat .playroom/game-tools.lock.json
rm -rf /tmp/opencode/wc-b18-tools /tmp/opencode/wc-b18-release
mkdir -p /tmp/opencode/wc-b18-tools /tmp/opencode/wc-b18-release
unzip -q .playroom/tools/playroom-game-tools-1.2.0.zip -d /tmp/opencode/wc-b18-tools
cd /tmp/opencode/wc-b18-tools
node pack-game.mjs /home/tommy/.local/share/opencode/worktree/cf10c4/b18-dungeons-spawners/dist /tmp/opencode/wc-b18-release/game.zip
node validate-game.mjs /tmp/opencode/wc-b18-release/game.zip
```
Expected: `Packed wecraft v0.21.0`、`Valid: wecraft v0.21.0 (tools 1.2.0)`；SHA-256 與 lock 相符。

- [ ] **Step 3: 找種子 1337 的最近地牢**

在 repo 外寫 `/tmp/opencode/wc-b18-find-dungeon.mts`，用 `vite-node` 或測試執行：
```ts
import { dungeonAt } from '/home/tommy/.local/share/opencode/worktree/cf10c4/b18-dungeons-spawners/src/world/dungeon.ts';
for (let r = 0; r < 32; r++) {
  for (let cz = -r; cz <= r; cz++) for (let cx = -r; cx <= r; cx++) {
    if (Math.max(Math.abs(cx), Math.abs(cz)) !== r) continue;
    const d = dungeonAt(1337, cx, cz);
    if (d && d.kind !== 'creeper') { console.log(JSON.stringify(d)); process.exit(0); }
  }
}
throw new Error('no non-creeper dungeon');
```
記下 `x,y,z`、`spawner`、`chests`、`kind`。若最近的是苦力怕，往後找下一個非苦力怕。

- [ ] **Step 4: 啟動靜態伺服與瀏覽器探針**

```bash
npm run preview -- --host 127.0.0.1 --port 4173
```
另開：
```bash
xvfb-run -a node /tmp/opencode/wecraft-b18-smoke.mjs
```
探針（repo 外）沿用 B17 的 Playwright 驅動（`playwright-core`、headful、`--no-sandbox`）：
1. 清除 IndexedDB、載入遊戲、生存新局、讀存檔。
2. 把 `player.pos` 設到地牢內安全格（例如 spawner 旁 2 格、腳部 y = dungeon.y+1）、`yaw` 對準箱子；`worldgenVersion` 設 3；寫回存檔 → 重新載入 → 繼續遊戲。
3. `__wecraft.blockAt(spawner)` 應為 51；兩個 chest 應為 50；`__wecraft.spawnerStates()` 應含該座標與 `kind`。
4. 右鍵箱子（真實滑鼠事件）→ `.ui-container` 可見、pointer lock 釋放；`blockAt(chest)` 變 33；關閉面板 → pointer lock 回復。重開同一箱 → 不再重骰（可比較 `__wecraft` 的容器內容或只驗證不當機）。
5. 站在 spawner 16 格內等待最多 30 秒 → `mobStates()`／`creeperStates()`／`spiderStates()` 至少增加 1，且種類等於 `spawnerStates()[0].kind`。
6. 全程 0 `console.error`／`pageerror`；截圖可存 `/tmp/opencode/b18-dungeon.png`。

- [ ] **Step 5: 回填驗證數字**

把 Step 1–4 的實際數字寫回 `docs/releases/v0.21.0.md` 與 README 的 B18 段落；若某項未執行（例如平台層跨來源 iframe＋原生全螢幕＋Keyboard Lock），明確列為「未驗證」，不推測通過。

- [ ] **Step 6: Commit**

```bash
git add README.md docs/releases/v0.21.0.md
git commit -m "docs(b18): 回填 0.21.0 發布說明的批次驗證數字"
```

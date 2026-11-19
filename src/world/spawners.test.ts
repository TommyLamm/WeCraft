import { describe, expect, it } from 'vitest';
import { MAX_CREEPERS, type HostileKind } from './b9-spawn';
import { MAX_MOBS } from './mobs';
import type { SpawnLight } from './spawn-rules';
import {
  SPAWNER_ACTIVATION_RADIUS,
  SPAWNER_ATTEMPTS,
  SPAWNER_COOLDOWN_MAX_SEC,
  SPAWNER_COOLDOWN_MIN_SEC,
  SPAWNER_MAX_NEARBY,
  SPAWNER_RETRY_SEC,
  createSpawnerState,
  spawnerKindAt,
  stepSpawner,
  type SpawnerCtx,
  type SpawnerState,
} from './spawners';

// ---- helpers -------------------------------------------------------------

const light = (over: Partial<SpawnLight> = {}): SpawnLight => ({
  sky: 0,
  internalSky: 0,
  block: 0,
  lit: true,
  ...over,
});

/** 預設情境：生怪磚在 (0,10,0)，玩家站在 (0.5,10,0.5) 的方塊中心，
 *  唯一實心的是整層 y=9 地板；rng 0.5 → 每個候選都是 (0,0)（跳過）→ 失敗重試。 */
const ctx = (over: Partial<SpawnerCtx> = {}): SpawnerCtx => ({
  playerPos: { x: 0.5, y: 10, z: 0.5 },
  counts: { mobs: 0, creepers: 0, spiders: 0 },
  nearby: 0,
  lightAt: () => light(),
  isSolidAt: (_x, y, _z) => y === 9, // floor only
  isWaterAt: () => false,
  rng: () => 0.5,
  ...over,
});

/** 冷卻 0 → 這一幀就會嘗試生成；預設種類 zombie。 */
const spawner = (over: Partial<SpawnerState> = {}): SpawnerState => ({
  x: 0,
  y: 10,
  z: 0,
  kind: 'zombie',
  cooldownSec: 0,
  ...over,
});

/** 依序回傳陣列值的 rng；用完後重複最後一個值。 */
const seq = (values: number[]): (() => number) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

/** 上限／環境閘門：冷卻重設為 2 秒、無生成。 */
const expectRetry = (state: SpawnerState, over: Partial<SpawnerCtx>): void => {
  const res = stepSpawner(state, 0.1, ctx(over));
  expect(res.spawn).toBeNull();
  expect(res.state).not.toBe(state);
  expect(res.state.cooldownSec).toBe(SPAWNER_RETRY_SEC);
};

describe('spawnerKindAt', () => {
  it('is deterministic and can roll all four hostile kinds', () => {
    const kinds = new Set<HostileKind>();
    for (let i = 0; i < 200; i++) {
      const kind = spawnerKindAt(1337, i, 12, -i);
      expect(kind).toBe(spawnerKindAt(1337, i, 12, -i));
      kinds.add(kind);
    }
    // 四種都抽得到（權重 35/30/25/10，不是只有其中一兩種）。
    expect([...kinds].sort()).toEqual(['creeper', 'skeleton', 'spider', 'zombie']);
  });
});

describe('createSpawnerState', () => {
  it('starts with the retry cooldown and the position-derived kind', () => {
    const state = createSpawnerState(42, 7, 20, -9);
    expect(state).toEqual({
      x: 7,
      y: 20,
      z: -9,
      kind: spawnerKindAt(42, 7, 20, -9),
      cooldownSec: SPAWNER_RETRY_SEC,
    });
  });
});

describe('stepSpawner timing', () => {
  it('exposes the designed constants', () => {
    expect(SPAWNER_ACTIVATION_RADIUS).toBe(16);
    expect(SPAWNER_MAX_NEARBY).toBe(6);
    expect(SPAWNER_COOLDOWN_MIN_SEC).toBe(8);
    expect(SPAWNER_COOLDOWN_MAX_SEC).toBe(20);
    expect(SPAWNER_RETRY_SEC).toBe(2);
    expect(SPAWNER_ATTEMPTS).toBe(4);
  });

  it('does nothing when the player is outside the activation radius', () => {
    const state = spawner({ cooldownSec: 1 });
    const res = stepSpawner(
      state,
      0.5,
      ctx({ playerPos: { x: SPAWNER_ACTIVATION_RADIUS + 0.01, y: 10, z: 0 } }),
    );
    expect(res.state).toBe(state); // 同參考、不倒數
    expect(res.spawn).toBeNull();
  });

  it('deactivates by vertical distance too (3D radius)', () => {
    const state = spawner({ cooldownSec: 1 });
    const res = stepSpawner(
      state,
      0.5,
      ctx({ playerPos: { x: 0.5, y: 10 + SPAWNER_ACTIVATION_RADIUS + 1, z: 0.5 } }),
    );
    expect(res.state).toBe(state);
  });

  it('stays active at exactly the activation radius', () => {
    const state = spawner({ cooldownSec: 1 });
    const res = stepSpawner(
      state,
      0.5,
      ctx({ playerPos: { x: SPAWNER_ACTIVATION_RADIUS, y: 10, z: 0 } }),
    );
    expect(res.state).not.toBe(state);
    expect(res.state.cooldownSec).toBe(0.5);
  });

  it('ignores non-positive or non-finite dt', () => {
    const state = spawner({ cooldownSec: 2 });
    for (const dt of [0, -1, NaN, Infinity, -Infinity]) {
      const res = stepSpawner(state, dt, ctx());
      expect(res.state).toBe(state);
      expect(res.spawn).toBeNull();
    }
  });

  it('only ticks the cooldown while it is above zero', () => {
    const state = spawner({ cooldownSec: 2 });
    const res = stepSpawner(state, 0.75, ctx());
    expect(res.spawn).toBeNull();
    expect(res.state).not.toBe(state);
    expect(res.state.cooldownSec).toBe(1.25);
    expect(state.cooldownSec).toBe(2); // 不 mutate 輸入
  });

  it('tries to spawn once the cooldown reaches zero', () => {
    const state = spawner({ cooldownSec: 0.5 });
    const res = stepSpawner(state, 0.5, ctx({ rng: () => 0.9 }));
    expect(res.spawn).not.toBeNull();
  });
});

describe('stepSpawner success', () => {
  it.each([
    ['zombie', 'mob'],
    ['skeleton', 'mob'],
    ['creeper', 'creeper'],
    ['spider', 'spider'],
  ] as const)('spawns the spawner kind: %s', (kind, slot) => {
    const state = spawner({ kind, cooldownSec: 0 });
    const res = stepSpawner(state, 0.1, ctx({ rng: () => 0.9 }));
    const spawn = res.spawn;
    expect(spawn).not.toBeNull();
    expect(spawn!.kind).toBe(kind);

    expect(spawn!.mob === null).toBe(slot !== 'mob');
    expect(spawn!.creeper === null).toBe(slot !== 'creeper');
    expect(spawn!.spider === null).toBe(slot !== 'spider');
    if (kind === 'zombie' || kind === 'skeleton') {
      expect(spawn!.mob!.kind).toBe(kind);
    }

    // rng 0.9 → dx = dz = 3；實體位置是候選方塊中心。
    const pos = spawn!.mob?.pos ?? spawn!.creeper?.pos ?? spawn!.spider?.pos;
    expect(pos).toEqual({ x: 3.5, y: 10, z: 3.5 });

    expect(res.state.cooldownSec).toBeGreaterThanOrEqual(SPAWNER_COOLDOWN_MIN_SEC);
    expect(res.state.cooldownSec).toBeLessThanOrEqual(SPAWNER_COOLDOWN_MAX_SEC);
    expect(state.cooldownSec).toBe(0); // 不 mutate 輸入
  });
});

describe('stepSpawner retry gates', () => {
  it('retries when the candidate has no floor', () => {
    expectRetry(spawner(), { isSolidAt: () => false, rng: () => 0.9 });
  });

  it('retries when the candidate feet are solid', () => {
    expectRetry(spawner(), {
      isSolidAt: (_x, y) => y === 9 || y === 10,
      rng: () => 0.9,
    });
  });

  it('retries when the candidate head is solid', () => {
    expectRetry(spawner(), {
      isSolidAt: (_x, y) => y === 9 || y === 11,
      rng: () => 0.9,
    });
  });

  it('retries when the candidate feet are in water', () => {
    expectRetry(spawner(), { isWaterAt: () => true, rng: () => 0.9 });
  });

  it('retries when the candidate is too bright for a hostile spawn', () => {
    expectRetry(spawner(), {
      lightAt: () => light({ internalSky: 8 }),
      rng: () => 0.9,
    });
  });

  it('retries when the candidate light is unknown', () => {
    expectRetry(spawner(), {
      lightAt: () => light({ lit: false }),
      rng: () => 0.9,
    });
  });

  it('retries at the global hostile cap without rolling candidates', () => {
    let calls = 0;
    expectRetry(spawner(), {
      counts: { mobs: MAX_MOBS, creepers: 0, spiders: 0 },
      rng: () => {
        calls += 1;
        return 0.9;
      },
    });
    expect(calls).toBe(0);
  });

  it('retries when the nearby hostile cap is reached', () => {
    expectRetry(spawner(), { nearby: SPAWNER_MAX_NEARBY, rng: () => 0.9 });
  });

  it('retries a creeper spawner when the creeper sub-cap is reached', () => {
    expectRetry(spawner({ kind: 'creeper' }), {
      counts: { mobs: 0, creepers: MAX_CREEPERS, spiders: 0 },
      rng: () => 0.9,
    });
  });

  it('does not apply the creeper sub-cap to other spawner kinds', () => {
    const res = stepSpawner(
      spawner({ kind: 'zombie' }),
      0.1,
      ctx({
        counts: { mobs: 0, creepers: MAX_CREEPERS, spiders: 0 },
        rng: () => 0.9,
      }),
    );
    expect(res.spawn).not.toBeNull();
    expect(res.spawn!.kind).toBe('zombie');
  });

  it('retries after all four candidates land within 1.5 blocks of the player', () => {
    let calls = 0;
    const res = stepSpawner(
      spawner(),
      0.1,
      ctx({
        // rng 0.9 的候選方塊中心 (3.5,10,3.5) 正好是玩家位置。
        playerPos: { x: 3.5, y: 10, z: 3.5 },
        rng: () => {
          calls += 1;
          return 0.9;
        },
      }),
    );
    expect(res.spawn).toBeNull();
    expect(res.state.cooldownSec).toBe(SPAWNER_RETRY_SEC);
    expect(calls).toBe(SPAWNER_ATTEMPTS * 2); // 4 次 × (dx, dz)
  });
});

describe('stepSpawner player proximity', () => {
  it('skips a candidate within 1.5 blocks of the player and uses a farther one', () => {
    const res = stepSpawner(
      spawner({ kind: 'zombie' }),
      0.1,
      ctx({
        playerPos: { x: 1.5, y: 10, z: 1.5 },
        // 候選①(1,1) 正好是玩家（<1.5 → 跳過）；候選②(3,3) 距離 2.83 → 成功。
        rng: seq([0.6, 0.6, 0.9, 0.9, 0.5]),
      }),
    );
    const spawn = res.spawn;
    expect(spawn).not.toBeNull();
    expect(spawn!.mob!.pos).toEqual({ x: 3.5, y: 10, z: 3.5 });
    expect(Math.hypot(3.5 - 1.5, 10 - 10, 3.5 - 1.5)).toBeGreaterThanOrEqual(1.5);
  });

  it('measures player proximity in 3D, not just XZ', () => {
    // 玩家在候選點正上方 10 格：XZ 距離 0 但 3D 距離 10 > 1.5 → 可以生成。
    const res = stepSpawner(
      spawner(),
      0.1,
      ctx({ playerPos: { x: 3.5, y: 20, z: 3.5 }, rng: () => 0.9 }),
    );
    expect(res.spawn).not.toBeNull();
  });
});

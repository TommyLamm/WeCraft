import { describe, it, expect } from 'vitest';
import {
  MAX_BLOCK_ENTITIES,
  blockEntityKey,
  dungeonChestForOpen,
  emptyChestEntity,
  normalizeBlockEntity,
  normalizeBlockEntities,
  serializeBlockEntities,
  furnaceStateToEntity,
  entityToFurnaceState,
  sameFurnaceState,
  spillBlockEntity,
  type BlockEntity,
} from './block-entities';
import { SMELT_TIME_SEC, type FurnaceState } from './furnace';

describe('block entities', () => {
  it('emptyChestEntity has 27 empty slots at the given coordinates', () => {
    const e = emptyChestEntity(1, 2, 3);
    expect(e.kind).toBe('chest');
    expect(e.slots).toHaveLength(27);
    expect(e.slots!.every((s) => s === null)).toBe(true);
    expect(e.input).toBeNull();
    expect(e.fuel).toBeNull();
    expect(e.output).toBeNull();
    expect(e.progressSec).toBe(0);
    expect(e.fuelUnits).toBe(0);
  });

  it('B18: a cloud-restored dungeon chest reuses its contents without rolling again', () => {
    const existing = emptyChestEntity(-29, 32, -91);
    existing.slots![11] = { item: 'gold_ingot', count: 1 };
    let rolls = 0;
    const rollLoot = (): BlockEntity['slots'] => {
      rolls++;
      const slots = emptyChestEntity(-29, 32, -91).slots;
      slots![25] = { item: 'diamond', count: 1 };
      return slots;
    };
    const actual = dungeonChestForOpen(existing, -29, 32, -91, rollLoot);
    expect(actual).toBe(existing);
    expect(actual.slots![11]).toEqual({ item: 'gold_ingot', count: 1 });
    expect(actual.slots![25]).toBeNull();
    expect(rolls).toBe(0);
  });

  it('B18: a first dungeon chest opening rolls its contents once', () => {
    const loot = emptyChestEntity(-29, 32, -91).slots;
    loot![25] = { item: 'diamond', count: 1 };
    let rolls = 0;
    const actual = dungeonChestForOpen(undefined, -29, 32, -91, () => {
      rolls++;
      return loot;
    });
    expect(actual.kind).toBe('chest');
    expect(actual.slots).toBe(loot);
    expect(actual.slots![25]).toEqual({ item: 'diamond', count: 1 });
    expect(rolls).toBe(1);
  });

  it('blockEntityKey matches the world modified-key format', () => {
    expect(blockEntityKey(5, 70, -3)).toBe('5,70,-3');
  });

  it('normalizeBlockEntity drops an entry with an unknown kind', () => {
    expect(normalizeBlockEntity({ kind: 'barrel', x: 1, y: 2, z: 3 })).toBeNull();
  });

  it('normalizeBlockEntity drops an entry with non-integer or out-of-range coordinates', () => {
    expect(normalizeBlockEntity({ kind: 'chest', x: 1.5, y: 2, z: 3 })).toBeNull();
    expect(normalizeBlockEntity({ kind: 'chest', x: 1, y: 256, z: 3 })).toBeNull();
    expect(normalizeBlockEntity({ kind: 'chest', x: 1, y: -1, z: 3 })).toBeNull();
  });

  it('normalizeBlockEntity pads and truncates a chest to exactly 27 slots', () => {
    const short = normalizeBlockEntity({ kind: 'chest', x: 0, y: 1, z: 0, slots: [{ item: 'stone', count: 1 }] })!;
    expect(short.slots).toHaveLength(27);
    expect(short.slots![0]).toEqual({ item: 'stone', count: 1 });
    const long = normalizeBlockEntity({ kind: 'chest', x: 0, y: 1, z: 0, slots: new Array(40).fill({ item: 'stone', count: 1 }) })!;
    expect(long.slots).toHaveLength(27);
  });

  it('normalizeBlockEntity drops an unknown item id but keeps the other slots', () => {
    const e = normalizeBlockEntity({ kind: 'chest', x: 0, y: 1, z: 0, slots: [{ item: 'mystery', count: 3 }, { item: 'stone', count: 2 }] })!;
    expect(e.slots![0]).toBeNull();
    expect(e.slots![1]).toEqual({ item: 'stone', count: 2 });
  });

  it('normalizeBlockEntity clamps a stack count to the max stack size', () => {
    const e = normalizeBlockEntity({ kind: 'chest', x: 0, y: 1, z: 0, slots: [{ item: 'stone', count: 9999 }] })!;
    expect(e.slots![0]).toEqual({ item: 'stone', count: 64 });
  });

  it('normalizeBlockEntity clamps the furnace progress and fuel units', () => {
    const e = normalizeBlockEntity({ kind: 'furnace', x: 0, y: 1, z: 0, progressSec: 999, fuelUnits: -5 })!;
    expect(e.progressSec).toBe(SMELT_TIME_SEC);
    expect(e.fuelUnits).toBe(0);
  });

  it('normalizeBlockEntities drops only the bad entries and never the whole package', () => {
    const list = normalizeBlockEntities([
      { kind: 'chest', x: 1, y: 2, z: 3, slots: [] },
      { kind: 'nope', x: 0, y: 0, z: 0 },
      'garbage',
      { kind: 'furnace', x: 4, y: 5, z: 6, input: { item: 'raw_iron', count: 2 } },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0].kind).toBe('chest');
    expect(list[1].input).toEqual({ item: 'raw_iron', count: 2 });
    expect(normalizeBlockEntities('not an array')).toEqual([]);
  });

  it('normalizeBlockEntities keeps the first record of a duplicated coordinate', () => {
    const list = normalizeBlockEntities([
      { kind: 'chest', x: 1, y: 2, z: 3, slots: [{ item: 'stone', count: 1 }] },
      { kind: 'chest', x: 1, y: 2, z: 3, slots: [{ item: 'dirt', count: 1 }] },
    ]);
    expect(list).toHaveLength(1);
    expect(list[0].slots![0]).toEqual({ item: 'stone', count: 1 });
  });

  it('normalizeBlockEntities caps the number of block entities', () => {
    const many = Array.from({ length: MAX_BLOCK_ENTITIES + 10 }, (_, i) => ({ kind: 'chest', x: i, y: 1, z: 0, slots: [] }));
    expect(normalizeBlockEntities(many)).toHaveLength(MAX_BLOCK_ENTITIES);
  });

  it('serializeBlockEntities deep-copies and caps', () => {
    const src = [emptyChestEntity(1, 1, 1)];
    src[0].slots![0] = { item: 'stone', count: 1 };
    const out = serializeBlockEntities(src);
    src[0].slots![0]!.count = 99;
    expect(out[0].slots![0]).toEqual({ item: 'stone', count: 1 });
  });

  it('furnaceStateToEntity and entityToFurnaceState round-trip the furnace fields', () => {
    const st: FurnaceState = { input: { item: 'raw_iron', count: 3 }, fuel: { item: 'coal', count: 2 }, output: { item: 'iron_ingot', count: 1 }, progressSec: 4, fuelUnits: 5 };
    expect(entityToFurnaceState(furnaceStateToEntity(st, 1, 2, 3))).toEqual(st);
  });

  it('sameFurnaceState compares the progress, the fuel units and the three stacks', () => {
    const a: FurnaceState = { input: { item: 'raw_iron', count: 3 }, fuel: null, output: null, progressSec: 4, fuelUnits: 5 };
    expect(sameFurnaceState(a, { ...a })).toBe(true);
    expect(sameFurnaceState(a, { ...a, progressSec: 4.5 })).toBe(false);
    expect(sameFurnaceState(a, { ...a, fuelUnits: 6 })).toBe(false);
    expect(sameFurnaceState(a, { ...a, input: { item: 'raw_iron', count: 2 } })).toBe(false);
    expect(sameFurnaceState(a, { ...a, input: null })).toBe(false);
  });

  // ---- B17 Task 9：sameStack 把附魔差異視為不同堆疊；灑出保留附魔 ----
  it('sameFurnaceState treats stacks with different enchants as different', () => {
    const a: FurnaceState = {
      input: { item: 'diamond_pickaxe', count: 1, dur: 100, ench: { id: 'efficiency', level: 3 } },
      fuel: null,
      output: null,
      progressSec: 0,
      fuelUnits: 0,
    };
    // 同附魔（不同物件、同 id 同 level）→ 視為同一疊
    expect(sameFurnaceState(a, { ...a, input: { ...a.input!, ench: { id: 'efficiency', level: 3 } } })).toBe(true);
    // 不同附魔 → 不同疊
    expect(sameFurnaceState(a, { ...a, input: { ...a.input!, ench: { id: 'unbreaking', level: 1 } } })).toBe(false);
    // 有附魔 vs 沒附魔 → 不同疊
    expect(sameFurnaceState(a, { ...a, input: { item: 'diamond_pickaxe', count: 1, dur: 100 } })).toBe(false);
  });

  it('spillBlockEntity drops one item entity per non-empty chest slot', () => {
    const chest = emptyChestEntity(1, 2, 3);
    chest.slots![0] = { item: 'stone', count: 5 };
    chest.slots![1] = { item: 'dirt', count: 2 };
    const out = spillBlockEntity([], chest, { x: 1.5, y: 2.5, z: 3.5 }, 'survival');
    expect(out).toHaveLength(2);
    expect(out.map((d) => [d.item, d.count])).toEqual([['stone', 5], ['dirt', 2]]);
  });

  it('spillBlockEntity drops the furnace contents and nothing in creative', () => {
    const furnace = furnaceStateToEntity({ input: { item: 'raw_iron', count: 1 }, fuel: { item: 'coal', count: 1 }, output: null, progressSec: 0, fuelUnits: 0 }, 0, 0, 0);
    expect(spillBlockEntity([], furnace, { x: 0, y: 0, z: 0 }, 'survival')).toHaveLength(2);
    expect(spillBlockEntity([], furnace, { x: 0, y: 0, z: 0 }, 'creative')).toHaveLength(0);
  });

  it('spillBlockEntity keeps the durability of a damaged tool', () => {
    const chest = emptyChestEntity(1, 2, 3);
    chest.slots![0] = { item: 'iron_pickaxe', count: 1, dur: 77 };
    const out = spillBlockEntity([], chest, { x: 1.5, y: 2.5, z: 3.5 }, 'survival');
    expect(out[0].dur).toBe(77);
  });

  it('spillBlockEntity keeps the enchant of an enchanted tool', () => {
    const chest = emptyChestEntity(1, 2, 3);
    chest.slots![0] = {
      item: 'diamond_pickaxe',
      count: 1,
      dur: 100,
      ench: { id: 'efficiency', level: 3 },
    };
    const out = spillBlockEntity([], chest, { x: 1.5, y: 2.5, z: 3.5 }, 'survival');
    expect(out[0]).toMatchObject({
      item: 'diamond_pickaxe',
      dur: 100,
      ench: { id: 'efficiency', level: 3 },
    });
  });

  it('spillBlockEntity drops one stack per slot from a full chest', () => {
    const chest = emptyChestEntity(0, 0, 0);
    for (let i = 0; i < 27; i++) chest.slots![i] = { item: 'stone', count: 64 };
    const out = spillBlockEntity([], chest, { x: 0.5, y: 0.5, z: 0.5 }, 'survival');
    expect(out).toHaveLength(27);
    expect(out.reduce((n, d) => n + d.count, 0)).toBe(27 * 64);
  });
});

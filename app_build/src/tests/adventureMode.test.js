import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createSeededRng,
  generateAdventureWorld,
} from '../utils/proceduralWorldGenerator.js';
import { processCommand } from '../engine/roomEngine.js';
import { calculateAdventureRunRewards } from '../engine/gameRules.js';
import { getDefaultProfile } from '../firebase/profilePersistence.js';
import staticItems from '../data/items.json' with { type: 'json' };

const ADVENTURE_ITEMS = {
  ...staticItems,
  item_portal_key: {
    name: 'Portal Key',
    description:
      'A glowing, starchy golden key pulsating with cosmic energy. Defeat the Keeper of the Key to loot it and unlock the victory portal!',
    type: 'quest',
  },
};

const DIRS = [
  { dx: 0, dy: -1, name: 'north' },
  { dx: 0, dy: 1, name: 'south' },
  { dx: -1, dy: 0, name: 'west' },
  { dx: 1, dy: 0, name: 'east' },
];

function getEngineEntryPosition(fromDirection, width = 5, height = 5) {
  switch (fromDirection) {
    case 'north':
      return { x: Math.floor(width / 2), y: height - 1 };
    case 'south':
      return { x: Math.floor(width / 2), y: 0 };
    case 'east':
      return { x: 0, y: Math.floor(height / 2) };
    case 'west':
      return { x: width - 1, y: Math.floor(height / 2) };
    default:
      return { x: 2, y: 2 };
  }
}

/**
 * BFS across a 5-room Adventure world matching roomEngine movement & world-edge transitions.
 * Returns the exact list of 'move <dir>' commands from (startRoomId, startPos) to the first
 * state satisfying isGoal(roomId, x, y, room), or null if unreachable.
 */
function findAdventurePath(rooms, startRoomId, startPos, isGoal) {
  const queue = [{ roomId: startRoomId, x: startPos.x, y: startPos.y, commands: [] }];
  const visited = new Set([`${startRoomId},${startPos.x},${startPos.y}`]);

  while (queue.length > 0) {
    const current = queue.shift();
    const room = rooms[current.roomId];
    if (!room) continue;

    if (isGoal(current.roomId, current.x, current.y, room)) {
      return current.commands;
    }

    const tileType = room.grid[current.y][current.x];

    for (const d of DIRS) {
      const nx = current.x + d.dx;
      const ny = current.y + d.dy;

      if (ny >= 0 && ny < room.grid.length && nx >= 0 && nx < room.grid[0].length) {
        const nextTileType = room.grid[ny][nx];
        const nextTileData = room.tiles[nextTileType] || {};
        if (nextTileType !== 'wall' && nextTileData.passable !== false) {
          const key = `${current.roomId},${nx},${ny}`;
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({
              roomId: current.roomId,
              x: nx,
              y: ny,
              commands: [...current.commands, `move ${d.name}`],
            });
          }
        }
      } else if (tileType === `exit_${d.name}`) {
        const [cx, cy, cz = 0] = room.world_coord.split(',').map(Number);
        const targetCoord = `${cx + d.dx},${cy + d.dy},${cz}`;
        const targetRoomId = Object.keys(rooms).find(
          (rId) => rooms[rId].world_coord === targetCoord
        );
        if (targetRoomId && rooms[targetRoomId]) {
          const targetRoom = rooms[targetRoomId];
          const nextPos = getEngineEntryPosition(
            d.name,
            targetRoom.grid[0].length,
            targetRoom.grid.length
          );
          const key = `${targetRoomId},${nextPos.x},${nextPos.y}`;
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({
              roomId: targetRoomId,
              x: nextPos.x,
              y: nextPos.y,
              commands: [...current.commands, `move ${d.name}`],
            });
          }
        }
      }
    }
  }

  return null;
}

function findKeeper(rooms) {
  for (const [roomId, room] of Object.entries(rooms)) {
    const keeper = (room.entities || []).find((e) => e.loot === 'item_portal_key');
    if (keeper) {
      return { roomId, keeper };
    }
  }
  return null;
}

function createAdventureState(world, overrides = {}) {
  return {
    room: world.rooms.gen_start,
    playerPosition: { x: 2, y: 2 },
    playerHP: 10,
    maxHP: 10,
    inventory: [],
    stateFlags: {},
    npcStages: {},
    enemyHP: {},
    entities: (world.rooms.gen_start.entities || []).map((e) => ({ ...e })),
    turnCount: 0,
    discoveredRooms: ['0,0,0'],
    abilities: [],
    activeEffects: [],
    generatedWorld: world.rooms,
    activeCharacter: 'fred',
    characterLevel: 1,
    ...overrides,
  };
}

describe('Adventure Mode — Deterministic Seeding & Procedural Generation', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('produces identical PRNG sequences for the same seed and distinct sequences for different seeds', () => {
    const rngA = createSeededRng(42);
    const rngB = createSeededRng(42);
    const rngC = createSeededRng(43);

    const seqA = Array.from({ length: 10 }, () => rngA());
    const seqB = Array.from({ length: 10 }, () => rngB());
    const seqC = Array.from({ length: 10 }, () => rngC());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    seqA.forEach((v) => {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    });
  });

  it('generates identical rooms, grids, entities, theme, and victoryRoomKey for the same seed', () => {
    const runA = generateAdventureWorld('fred', 1, 0, { seed: 42 });
    const runB = generateAdventureWorld('fred', 1, 0, { seed: 42 });

    expect(runA.theme).toBe(runB.theme);
    expect(runA.victoryRoomKey).toBe(runB.victoryRoomKey);
    expect(runA.rooms).toEqual(runB.rooms);

    for (const roomId of Object.keys(runA.rooms)) {
      expect(runA.rooms[roomId].grid).toEqual(runB.rooms[roomId].grid);
      expect(runA.rooms[roomId].entities).toEqual(runB.rooms[roomId].entities);
    }
  });

  it('validates 100 deterministic seeds across all 3 characters and levels 1-3 for layout, coordinates, victory portal, Keeper, and 100% BFS solvability', () => {
    const characters = ['fred', 'freddista', 'willy'];

    for (let seed = 1; seed <= 100; seed++) {
      const char = characters[(seed - 1) % characters.length];
      const level = ((seed - 1) % 3) + 1;

      const { rooms, theme, victoryRoomKey } = generateAdventureWorld(char, level, 0, { seed });

      expect(typeof theme).toBe('string');
      expect(['north', 'south', 'east', 'west']).toContain(victoryRoomKey);

      // Exactly 5 rooms with exact coordinates
      expect(Object.keys(rooms).sort()).toEqual([
        'gen_east',
        'gen_north',
        'gen_south',
        'gen_start',
        'gen_west',
      ]);
      expect(rooms.gen_start.world_coord).toBe('0,0,0');
      expect(rooms.gen_north.world_coord).toBe('0,-1,0');
      expect(rooms.gen_south.world_coord).toBe('0,1,0');
      expect(rooms.gen_east.world_coord).toBe('1,0,0');
      expect(rooms.gen_west.world_coord).toBe('-1,0,0');

      // Exactly one victory_portal tile across the entire world, inside gen_<victoryRoomKey>
      let portalCount = 0;
      let portalRoomId = null;
      for (const [roomId, room] of Object.entries(rooms)) {
        for (const row of room.grid) {
          for (const tile of row) {
            if (tile === 'victory_portal') {
              portalCount++;
              portalRoomId = roomId;
            }
          }
        }
      }
      expect(portalCount, `Seed ${seed} portal count`).toBe(1);
      expect(portalRoomId, `Seed ${seed} portal room`).toBe(`gen_${victoryRoomKey}`);

      // Guaranteed Keeper of the Key with loot: "item_portal_key"
      const allKeyHolders = Object.entries(rooms).flatMap(([roomId, room]) =>
        (room.entities || [])
          .filter((e) => e.loot === 'item_portal_key')
          .map((e) => ({ roomId, entity: e }))
      );
      expect(allKeyHolders, `Seed ${seed} Keeper count`).toHaveLength(1);
      const { roomId: keeperRoomId, entity: keeper } = allKeyHolders[0];
      expect(keeper.name).toContain('Keeper of the Key');
      expect(keeperRoomId).not.toBe('gen_start');
      expect(keeperRoomId).not.toBe(`gen_${victoryRoomKey}`);

      // BFS solvability from gen_start (2,2) to Keeper's position
      const pathToKeeper = findAdventurePath(
        rooms,
        'gen_start',
        { x: 2, y: 2 },
        (rId, x, y) => rId === keeperRoomId && x === keeper.x && y === keeper.y
      );
      expect(pathToKeeper, `Seed ${seed} BFS path to Keeper`).not.toBeNull();

      // BFS solvability from gen_start (2,2) to victory_portal
      const pathToPortal = findAdventurePath(
        rooms,
        'gen_start',
        { x: 2, y: 2 },
        (rId, x, y, room) => rId === `gen_${victoryRoomKey}` && room.grid[y][x] === 'victory_portal'
      );
      expect(pathToPortal, `Seed ${seed} BFS path to Victory Portal`).not.toBeNull();
    }
  });
});

describe('Adventure Mode — Full Integrated Run, Defeat Flow & Rewards', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('completes a full seeded Adventure run: portal fails without key, combat loots key from Keeper, portal wins with key, and rewards pay XP + refund unused packed items', () => {
    const seed = 42;
    const world = generateAdventureWorld('fred', 1, 0, { seed, theme: 'Shoebox Forest' });
    const keeperInfo = findKeeper(world.rooms);
    expect(keeperInfo).not.toBeNull();

    const packedItem = { ...ADVENTURE_ITEMS.food_breadroll, itemId: 'food_breadroll' };
    let state = createAdventureState(world, {
      playerHP: 10,
      maxHP: 10,
      inventory: [packedItem],
      startingItemsRefundPool: ['food_breadroll'],
    });

    // Confirm key is NOT pre-injected
    expect(state.inventory.some((i) => i.itemId === 'item_portal_key')).toBe(false);

    // 1. Walk to the Victory Portal WITHOUT the key and verify entry is blocked
    const pathToPortalWithoutKey = findAdventurePath(
      world.rooms,
      state.room.room_id,
      state.playerPosition,
      (rId, x, y, room) =>
        rId === `gen_${world.victoryRoomKey}` && room.grid[y][x] === 'victory_portal'
    );
    expect(pathToPortalWithoutKey).not.toBeNull();

    let lastMessages = [];
    for (const cmd of pathToPortalWithoutKey) {
      const res = processCommand(state, cmd, ADVENTURE_ITEMS);
      state = res.state;
      lastMessages = res.messages;
    }

    expect(state.room.room_id).toBe(`gen_${world.victoryRoomKey}`);
    expect(state.adventureCompleted).toBeFalsy();
    expect(state.adventureOutcome).toBeUndefined();
    expect(
      lastMessages.some((m) => m.type === 'warning' && m.text.includes('Portal Key'))
    ).toBe(true);

    // 2. Travel to the Keeper's room
    const pathToKeeperRoom = findAdventurePath(
      world.rooms,
      state.room.room_id,
      state.playerPosition,
      (rId) => rId === keeperInfo.roomId
    );
    expect(pathToKeeperRoom).not.toBeNull();

    for (const cmd of pathToKeeperRoom) {
      const res = processCommand(state, cmd, ADVENTURE_ITEMS);
      state = res.state;
    }
    expect(state.room.room_id).toBe(keeperInfo.roomId);

    // 3. Engage and defeat the Keeper in combat to loot item_portal_key
    const keeperDefeatFlag = `${keeperInfo.keeper.id}_defeated`;
    for (let turn = 0; turn < 20 && !state.stateFlags[keeperDefeatFlag]; turn++) {
      const liveKeeper = state.entities.find((e) => e.id === keeperInfo.keeper.id);
      expect(liveKeeper).toBeDefined();

      if (state.playerPosition.x === liveKeeper.x && state.playerPosition.y === liveKeeper.y) {
        const res = processCommand(state, 'scream', ADVENTURE_ITEMS);
        state = res.state;
      } else {
        const stepToKeeper = findAdventurePath(
          world.rooms,
          state.room.room_id,
          state.playerPosition,
          (rId, x, y) =>
            rId === keeperInfo.roomId && x === liveKeeper.x && y === liveKeeper.y
        );
        expect(stepToKeeper).not.toBeNull();
        const res = processCommand(state, stepToKeeper[0], ADVENTURE_ITEMS);
        state = res.state;
      }
    }

    expect(state.stateFlags[keeperDefeatFlag]).toBe(true);
    expect(state.inventory.some((i) => i.itemId === 'item_portal_key')).toBe(true);

    // 4. Walk back to the Victory Portal WITH the key to win
    const pathToPortalWithKey = findAdventurePath(
      world.rooms,
      state.room.room_id,
      state.playerPosition,
      (rId, x, y, room) =>
        rId === `gen_${world.victoryRoomKey}` && room.grid[y][x] === 'victory_portal'
    );
    expect(pathToPortalWithKey).not.toBeNull();

    for (const cmd of pathToPortalWithKey) {
      const res = processCommand(state, cmd, ADVENTURE_ITEMS);
      state = res.state;
    }

    expect(state.adventureCompleted).toBe(true);
    expect(state.adventureOutcome).toBe('victory');
    expect(state.playerHP).toBeGreaterThan(0);

    // 5. Calculate run rewards & verify XP payout + unused packed item refund
    const initialProfile = getDefaultProfile();
    const rewardResult = calculateAdventureRunRewards(state, initialProfile, 'victory', {
      now: 1700000000000,
      isoTimestamp: '2023-11-14T22:13:20.000Z',
      seed,
    });

    const defeatedCount = Object.keys(state.stateFlags).filter(
      (k) => k.endsWith('_defeated') && state.stateFlags[k] === true
    ).length;

    expect(defeatedCount).toBeGreaterThanOrEqual(1);
    expect(rewardResult.refundedCount).toBe(1);
    expect(rewardResult.updatedProfile.startingItemsPool.food_breadroll).toBe(1);
    expect(rewardResult.breakdown.baseXP).toBe(10);
    expect(rewardResult.breakdown.enemyXP).toBe(defeatedCount * 2);
    expect(rewardResult.breakdown.lootXP).toBe(1); // Only Portal Key remains after refunding packed breadroll
    expect(rewardResult.breakdown.totalXPGained).toBe(10 + defeatedCount * 2 + 1);
    expect(rewardResult.updatedProfile.totalEXP).toBe(rewardResult.breakdown.totalXPGained);
    expect(rewardResult.runSummary.outcome).toBe('victory');
    expect(rewardResult.runSummary.theme).toBe('Shoebox Forest');
    expect(rewardResult.runSummary.finalInventory).toEqual(['Portal Key']);
  });

  it('handles defeat flow on fatal damage in Adventure Mode and pays defeat XP (baseXP=3, lootXP=0)', () => {
    const world = generateAdventureWorld('fred', 1, 0, { seed: 9, theme: 'Shoebox Forest' });
    const lethalEnemy = {
      id: 'lethal_snake_2_2',
      name: 'Ascended Shoelace Snake',
      x: 2,
      y: 2,
      hp: 20,
      maxHP: 20,
      damage: 5,
      behavior: 'stalk',
    };

    const packedItem = { ...ADVENTURE_ITEMS.food_potato, itemId: 'food_potato' };
    const scavengedLoot = { ...ADVENTURE_ITEMS.item_berries, itemId: 'item_berries' };

    let state = createAdventureState(world, {
      playerHP: 2,
      maxHP: 10,
      inventory: [packedItem, scavengedLoot],
      startingItemsRefundPool: ['food_potato'],
      entities: [lethalEnemy],
    });

    // Attack survives enemy (20 -> 19 HP), enemy counter-attacks for 5 dmg -> player HP 0
    const res = processCommand(state, 'attack', ADVENTURE_ITEMS);
    state = res.state;

    expect(state.playerHP).toBe(0);
    expect(state.adventureCompleted).toBe(true);
    expect(state.adventureOutcome).toBe('defeat');
    expect(res.messages.some((m) => m.type === 'defeat')).toBe(true);

    // Further movement while dead is rejected
    const deadMove = processCommand(state, 'move north', ADVENTURE_ITEMS);
    expect(deadMove.messages.some((m) => m.type === 'danger' && m.text.includes('fallen'))).toBe(
      true
    );

    const profile = getDefaultProfile();
    const rewardResult = calculateAdventureRunRewards(state, profile, 'defeat', {
      now: 1700000001000,
      isoTimestamp: '2023-11-14T22:13:21.000Z',
      seed: 9,
    });

    expect(rewardResult.breakdown.baseXP).toBe(3);
    expect(rewardResult.breakdown.enemyXP).toBe(0);
    expect(rewardResult.breakdown.lootXP).toBe(0);
    expect(rewardResult.breakdown.totalXPGained).toBe(3);
    expect(rewardResult.updatedProfile.totalEXP).toBe(3);
    expect(rewardResult.refundedCount).toBe(1);
    expect(rewardResult.updatedProfile.startingItemsPool.food_potato).toBe(1);
    expect(rewardResult.runSummary.outcome).toBe('defeat');
  });
});

describe('Adventure Mode — Character Scaling & Story Mode Isolation', () => {
  const combatRoom = {
    room_id: 'test_arena',
    room_name: 'Test Arena',
    grid: [
      ['floor', 'floor', 'floor', 'floor', 'floor'],
      ['floor', 'floor', 'floor', 'floor', 'floor'],
      ['floor', 'floor', 'floor', 'floor', 'floor'],
      ['floor', 'floor', 'floor', 'floor', 'floor'],
      ['floor', 'floor', 'floor', 'floor', 'floor'],
    ],
    tiles: {
      floor: { passable: true, description: 'Open floor.' },
      wall: { passable: false, description: 'Solid wall.' },
    },
    entities: [],
    state_flags: {},
  };

  it('scales Fred scream damage across levels 1-3 (with Lvl 2/3 splash) while keeping Story Mode isolated at base damage 2', () => {
    const makeState = (extra = {}) => ({
      room: combatRoom,
      playerPosition: { x: 2, y: 2 },
      playerHP: 10,
      maxHP: 10,
      inventory: [],
      stateFlags: {},
      enemyHP: {},
      entities: [
        { id: 'main_mob', name: 'Main Dummy', x: 2, y: 2, hp: 10, maxHP: 10, damage: 1 },
        { id: 'adj_mob', name: 'Adjacent Dummy', x: 2, y: 1, hp: 10, maxHP: 10, damage: 1 },
      ],
      turnCount: 0,
      ...extra,
    });

    // Story Mode (no activeCharacter / characterLevel): base 2 damage, no splash
    const storyRes = processCommand(makeState(), 'scream', ADVENTURE_ITEMS);
    expect(storyRes.state.enemyHP.main_mob).toBe(8);
    expect(storyRes.state.enemyHP.adj_mob).toBeUndefined();

    // Adventure Mode Fred Level 1: 2 damage, no splash
    const lvl1Res = processCommand(
      makeState({ activeCharacter: 'fred', characterLevel: 1 }),
      'scream',
      ADVENTURE_ITEMS
    );
    expect(lvl1Res.state.enemyHP.main_mob).toBe(8);
    expect(lvl1Res.state.enemyHP.adj_mob).toBeUndefined();

    // Adventure Mode Fred Level 2: 4 direct damage + 1 adjacent splash
    const lvl2Res = processCommand(
      makeState({ activeCharacter: 'fred', characterLevel: 2 }),
      'scream',
      ADVENTURE_ITEMS
    );
    expect(lvl2Res.state.enemyHP.main_mob).toBe(6);
    expect(lvl2Res.state.enemyHP.adj_mob).toBe(9);

    // Adventure Mode Fred Level 3: 6 direct damage + 3 adjacent splash
    const lvl3Res = processCommand(
      makeState({ activeCharacter: 'fred', characterLevel: 3 }),
      'scream',
      ADVENTURE_ITEMS
    );
    expect(lvl3Res.state.enemyHP.main_mob).toBe(4);
    expect(lvl3Res.state.enemyHP.adj_mob).toBe(7);

    // Non-Fred character cannot scream
    const willyScream = processCommand(
      makeState({ activeCharacter: 'willy', characterLevel: 3 }),
      'scream',
      ADVENTURE_ITEMS
    );
    expect(willyScream.state.enemyHP.main_mob).toBeUndefined();
    expect(
      willyScream.messages.some((m) => m.type === 'warning' && m.text.includes('Only Fred'))
    ).toBe(true);
  });

  it('scales Freddista directional stare range (1/2/3) and damage (2/4/6) across levels 1-3 and respects walls', () => {
    const makeStareState = (level, enemyY, room = combatRoom) => ({
      room,
      playerPosition: { x: 2, y: 4 },
      playerHP: 12,
      maxHP: 12,
      inventory: [],
      stateFlags: {},
      enemyHP: {},
      entities: [{ id: 'target_mob', name: 'Target Dummy', x: 2, y: enemyY, hp: 10, maxHP: 10, damage: 1 }],
      turnCount: 0,
      activeCharacter: 'freddista',
      characterLevel: level,
    });

    // Level 1: range 1, damage 2
    expect(processCommand(makeStareState(1, 2), 'stare north', ADVENTURE_ITEMS).state.enemyHP.target_mob).toBeUndefined();
    expect(processCommand(makeStareState(1, 3), 'stare north', ADVENTURE_ITEMS).state.enemyHP.target_mob).toBe(8);

    // Level 2: range 2, damage 4
    expect(processCommand(makeStareState(2, 1), 'stare north', ADVENTURE_ITEMS).state.enemyHP.target_mob).toBeUndefined();
    expect(processCommand(makeStareState(2, 2), 'stare north', ADVENTURE_ITEMS).state.enemyHP.target_mob).toBe(6);

    // Level 3: range 3, damage 6
    expect(processCommand(makeStareState(3, 1), 'stare north', ADVENTURE_ITEMS).state.enemyHP.target_mob).toBe(4);

    // Wall blocks line of sight at (2, 3) when enemy is at (2, 2)
    const walledRoom = {
      ...combatRoom,
      grid: combatRoom.grid.map((row, y) =>
        row.map((cell, x) => (x === 2 && y === 3 ? 'wall' : cell))
      ),
    };
    const blockedRes = processCommand(
      makeStareState(3, 2, walledRoom),
      'stare north',
      ADVENTURE_ITEMS
    );
    expect(blockedRes.state.enemyHP.target_mob).toBeUndefined();
    expect(blockedRes.messages.some((m) => m.text.includes('solid wall'))).toBe(true);

    // Non-Freddista cannot stare
    const fredStare = processCommand(
      { ...makeStareState(1, 3), activeCharacter: 'fred' },
      'stare north',
      ADVENTURE_ITEMS
    );
    expect(fredStare.state.enemyHP.target_mob).toBeUndefined();
    expect(fredStare.messages.some((m) => m.text.includes('Only Freddista'))).toBe(true);
  });

  it('scales Willy deduce intel across levels 1-3 including Lvl 3 Victory room localization', () => {
    const deduceRoom = {
      room_id: 'gen_start',
      room_name: 'Start Room',
      grid: [
        ['wall', 'wall', 'exit_north', 'wall', 'wall'],
        ['wall', 'floor', 'item_chest', 'floor', 'wall'],
        ['floor', 'floor', 'floor', 'floor', 'floor'],
        ['wall', 'floor', 'floor', 'floor', 'wall'],
        ['wall', 'wall', 'floor', 'wall', 'wall'],
      ],
      tiles: {
        wall: { passable: false },
        floor: { passable: true },
        exit_north: { passable: true },
        item_chest: {
          passable: true,
          item: { name: 'Wild Potato', itemId: 'food_potato' },
        },
      },
      entities: [],
      state_flags: {},
    };

    const makeWillyState = (level) => ({
      room: deduceRoom,
      playerPosition: { x: 2, y: 2 },
      playerHP: 10,
      maxHP: 10,
      inventory: [],
      stateFlags: {},
      enemyHP: {},
      entities: [
        { id: 'snake_far', name: 'Shoelace Snake', x: 0, y: 2, hp: 6, maxHP: 6, damage: 1 },
      ],
      turnCount: 0,
      activeCharacter: 'willy',
      characterLevel: level,
      generatedWorld: {
        gen_start: deduceRoom,
        gen_north: {
          room_name: 'Lace Clearing',
          grid: [['victory_portal']],
          tiles: { victory_portal: { passable: true } },
        },
      },
    });

    // Level 1: Surroundings only (detects adjacent chest), no hostile intel, no escape pathway
    const lvl1Texts = processCommand(makeWillyState(1), 'deduce', ADVENTURE_ITEMS).messages.map(
      (m) => m.text
    );
    expect(lvl1Texts.some((t) => t.includes('DEDUCTIVE ANALYSIS: SURROUNDINGS'))).toBe(true);
    expect(lvl1Texts.some((t) => t.includes('Wild Potato'))).toBe(true);
    expect(lvl1Texts.some((t) => t.includes('HOSTILE INTEL'))).toBe(false);
    expect(lvl1Texts.some((t) => t.includes('ULTIMATE DEDUCTION: ESCAPE PATHWAY'))).toBe(false);

    // Level 2: Adds Hostile Intel with enemy HP, still no escape pathway
    const lvl2Texts = processCommand(makeWillyState(2), 'deduce', ADVENTURE_ITEMS).messages.map(
      (m) => m.text
    );
    expect(lvl2Texts.some((t) => t.includes('DETECTIVE ANALYSIS: HOSTILE INTEL'))).toBe(true);
    expect(lvl2Texts.some((t) => t.includes('Shoelace Snake') && t.includes('6/6'))).toBe(true);
    expect(lvl2Texts.some((t) => t.includes('ULTIMATE DEDUCTION: ESCAPE PATHWAY'))).toBe(false);

    // Level 3: Unlocks Ultimate Deduction and localizes the Victory Room by name
    const lvl3Texts = processCommand(makeWillyState(3), 'deduce', ADVENTURE_ITEMS).messages.map(
      (m) => m.text
    );
    expect(lvl3Texts.some((t) => t.includes('ULTIMATE DEDUCTION: ESCAPE PATHWAY'))).toBe(true);
    expect(lvl3Texts.some((t) => t.includes('Lace Clearing'))).toBe(true);

    // Non-Willy cannot deduce
    const fredDeduce = processCommand(
      { ...makeWillyState(3), activeCharacter: 'fred' },
      'deduce',
      ADVENTURE_ITEMS
    );
    expect(fredDeduce.messages.some((m) => m.text.includes('Only Willy'))).toBe(true);
  });
});

describe('Adventure Mode — Same-Theme Roguelike Ascension Scaling', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scales enemy HP, damage, and prefixes (Elite / Dreaded / Ascended) on the same theme and remains BFS-solvable', () => {
    const seed = 77;
    const theme = 'Shoebox Forest';

    const v0 = generateAdventureWorld('fred', 1, 0, { seed, theme });
    const v2 = generateAdventureWorld('fred', 1, 2, { seed, theme });
    const v5 = generateAdventureWorld('fred', 1, 5, { seed, theme });
    const v6 = generateAdventureWorld('fred', 1, 6, { seed, theme });

    expect(v0.theme).toBe(theme);
    expect(v2.theme).toBe(theme);
    expect(v5.theme).toBe(theme);
    expect(v6.theme).toBe(theme);

    const k0 = findKeeper(v0.rooms).keeper;
    const k2 = findKeeper(v2.rooms).keeper;
    const k5 = findKeeper(v5.rooms).keeper;
    const k6 = findKeeper(v6.rooms).keeper;

    // HP scales upward with victories (base 4 -> 5 -> 7 -> 8)
    expect(k0.hp).toBe(4);
    expect(k2.hp).toBeGreaterThan(k0.hp);
    expect(k5.hp).toBeGreaterThan(k2.hp);
    expect(k6.hp).toBeGreaterThan(k5.hp);

    // Damage scales upward with victories (base 1 -> 2 at victories 5 & 6)
    expect(k0.damage).toBe(1);
    expect(k5.damage).toBeGreaterThan(k0.damage);
    expect(k6.damage).toBeGreaterThan(k0.damage);

    // Ascension prefixes apply across tiers
    expect(k0.name).toBe('Keeper of the Key (Shoelace Snake)');
    expect(k2.name.startsWith('Elite ')).toBe(true);
    expect(k5.name.startsWith('Dreaded ')).toBe(true);
    expect(k6.name.startsWith('Ascended ')).toBe(true);

    // Every entity in v2/v5/v6 has its tier prefix
    Object.values(v2.rooms)
      .flatMap((r) => r.entities)
      .forEach((e) => expect(e.name.startsWith('Elite ')).toBe(true));
    Object.values(v5.rooms)
      .flatMap((r) => r.entities)
      .forEach((e) => expect(e.name.startsWith('Dreaded ')).toBe(true));
    Object.values(v6.rooms)
      .flatMap((r) => r.entities)
      .forEach((e) => expect(e.name.startsWith('Ascended ')).toBe(true));

    // High-ascension worlds stay 100% BFS-solvable to both Keeper and Victory Portal
    for (const world of [v2, v5, v6]) {
      const keeperEntry = findKeeper(world.rooms);
      expect(
        findAdventurePath(
          world.rooms,
          'gen_start',
          { x: 2, y: 2 },
          (rId, x, y) =>
            rId === keeperEntry.roomId && x === keeperEntry.keeper.x && y === keeperEntry.keeper.y
        )
      ).not.toBeNull();
      expect(
        findAdventurePath(
          world.rooms,
          'gen_start',
          { x: 2, y: 2 },
          (rId, x, y, room) =>
            rId === `gen_${world.victoryRoomKey}` && room.grid[y][x] === 'victory_portal'
        )
      ).not.toBeNull();
    }
  });
});

describe('Adventure Mode — Portal Key Loot Drop Across All 4 Combat Paths', () => {
  const baseRoom = {
    room_id: 'gen_guaranteed',
    world_coord: '0,-1,0',
    room_name: 'Key Room',
    description: 'A test room holding the Keeper.',
    grid: [
      ['wall', 'wall', 'floor', 'wall', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['floor', 'floor', 'floor', 'floor', 'floor'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'wall', 'floor', 'wall', 'wall'],
    ],
    tiles: {
      wall: { passable: false, description: 'A wall.' },
      floor: { passable: true, description: 'A floor.' },
    },
    entities: [],
    state_flags: {},
  };

  const makeKeeper = (overrides = {}) => ({
    id: 'keeper_mob_2_2',
    name: 'Keeper of the Key (Battery Sentry)',
    x: 2,
    y: 2,
    hp: 1,
    maxHP: 1,
    damage: 1,
    behavior: 'stalk',
    loot: 'item_portal_key',
    ...overrides,
  });

  const makeCombatState = (entities, overrides = {}) => ({
    room: baseRoom,
    playerPosition: { x: 2, y: 2 },
    playerHP: 10,
    maxHP: 10,
    inventory: [],
    stateFlags: {},
    enemyHP: {},
    entities,
    turnCount: 0,
    npcStages: {},
    abilities: [],
    activeEffects: [],
    generatedWorld: {},
    activeCharacter: 'fred',
    characterLevel: 1,
    ...overrides,
  });

  it('drops item_portal_key via Fred attack', () => {
    const res = processCommand(makeCombatState([makeKeeper()]), 'attack', ADVENTURE_ITEMS);
    expect(res.state.stateFlags.keeper_mob_2_2_defeated).toBe(true);
    expect(res.state.inventory.some((i) => i.itemId === 'item_portal_key')).toBe(true);
  });

  it('drops item_portal_key via Fred direct scream', () => {
    const res = processCommand(makeCombatState([makeKeeper({ hp: 2, maxHP: 2 })]), 'scream', ADVENTURE_ITEMS);
    expect(res.state.stateFlags.keeper_mob_2_2_defeated).toBe(true);
    expect(res.state.inventory.some((i) => i.itemId === 'item_portal_key')).toBe(true);
  });

  it('drops item_portal_key via Fred Lvl 2 splash scream on adjacent Keeper', () => {
    const adjacentKeeper = makeKeeper({ x: 2, y: 2, hp: 1, maxHP: 1 });
    const tileDummy = {
      id: 'dummy_mob_2_1',
      name: 'Dummy',
      x: 2,
      y: 1,
      hp: 50,
      maxHP: 50,
      damage: 0,
    };
    const state = makeCombatState([adjacentKeeper, tileDummy], {
      playerPosition: { x: 2, y: 1 },
      characterLevel: 2,
    });

    const res = processCommand(state, 'scream', ADVENTURE_ITEMS);
    expect(res.state.stateFlags.keeper_mob_2_2_defeated).toBe(true);
    expect(res.state.inventory.some((i) => i.itemId === 'item_portal_key')).toBe(true);
  });

  it('drops item_portal_key via Freddista stare', () => {
    const keeper = makeKeeper({ x: 2, y: 2, hp: 2, maxHP: 2 });
    const state = makeCombatState([keeper], {
      playerPosition: { x: 2, y: 1 },
      activeCharacter: 'freddista',
      characterLevel: 1,
    });

    const res = processCommand(state, 'stare south', ADVENTURE_ITEMS);
    expect(res.state.stateFlags.keeper_mob_2_2_defeated).toBe(true);
    expect(res.state.inventory.some((i) => i.itemId === 'item_portal_key')).toBe(true);
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  initGameState,
  processCommand,
  getAvailableActions,
  hasMoreDialogue,
} from '../engine/roomEngine.js';
import { parseCommand, getHelpText } from '../engine/commandParser.js';
import {
  getConquestForItem,
  getActiveObjective,
  getContextualHint,
} from '../engine/gameRules.js';
import { worldData } from '../data/worldData.js';
import staticItems from '../data/items.json' with { type: 'json' };
import { useStore } from '../store/useStore.js';

/**
 * Helper: clone an item from items.json with its itemId attached.
 */
function makeItem(itemId) {
  return { ...staticItems[itemId], itemId };
}

/**
 * Helper: create a custom passable room with walls on borders for controlled combat/turn tests.
 */
function createArenaRoom({ entities = [], extraTiles = {}, gridOverride = null } = {}) {
  return {
    room_id: 'test_arena',
    world_coord: '15,15,0',
    room_name: 'Test Arena',
    theme: 'Testing',
    description: 'A quiet square testing room.',
    grid: gridOverride || [
      ['wall', 'wall', 'wall', 'wall', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'wall', 'wall', 'wall', 'wall'],
    ],
    player_start: { x: 2, y: 2 },
    tiles: {
      wall: { passable: false, description: 'Solid stone wall.' },
      floor: { passable: true, description: 'Plain stone floor.' },
      ...extraTiles,
    },
    entities,
    state_flags: {},
  };
}

describe('Gameplay Feedback & UX Regression Suite', () => {
  // ---------------------------------------------------------------------------
  // 1. No checkpoints & v1.6.x bugfixes / improvements
  // ---------------------------------------------------------------------------
  describe('1. Checkpoints removed & v1.6.x fixes', () => {
    it('does NOT save checkpoints when entering mountain_base, scary_scrapyard, or touching shrines', () => {
      let state = initGameState(worldData.microphone_stage);
      state.stateFlags.microphone_satisfied = true;
      state.playerPosition = { x: 3, y: 2 };
      const barryRes = processCommand(state, 'east', staticItems);
      expect(barryRes.state.room.room_id).toBe('mountain_base');
      expect(barryRes.state.checkpoint).toBeUndefined();
      expect(barryRes.messages.some((m) => m.text.includes('Checkpoint saved'))).toBe(false);

      let noodleState = initGameState(worldData.noodle_factory);
      noodleState.playerPosition = { x: 1, y: 1 };
      const scrapRes = processCommand(noodleState, 'interact', staticItems);
      expect(scrapRes.state.room.room_id).toBe('scary_scrapyard');
      expect(scrapRes.state.checkpoint).toBeUndefined();
      expect(scrapRes.messages.some((m) => m.text.includes('Checkpoint saved'))).toBe(false);

      let caveState = initGameState(worldData.secret_cave);
      caveState.playerPosition = { x: 0, y: 0 };
      const caveRes = processCommand(caveState, 'interact', staticItems);
      expect(caveRes.state.checkpoint).toBeUndefined();
      expect(caveRes.messages.some((m) => m.text.includes('Checkpoint saved'))).toBe(false);
    });

    it('uses gentle non-void death copy when HP hits 0', () => {
      let state = initGameState(worldData.mountain_base);
      state.playerHP = 1;
      state.playerPosition = { x: 2, y: 2 };
      state.npcStages.npc_barry = 2; // Deals 2 dmg

      const res = processCommand(state, 'talk', staticItems);
      expect(res.state.playerHP).toBe(0);
      expect(res.messages.some((m) => /void consumes all/i.test(m.text))).toBe(false);
      expect(res.messages.some((m) => m.text.includes('tough tumble'))).toBe(true);
    });

    it('potato use messages name the actual potato and report accurate partial/full HP', () => {
      // Velcro Potato (uses food_potato itemId with custom name)
      const velcroPotato = { ...makeItem('food_potato'), name: 'Velcro Potato' };
      let state = initGameState(createArenaRoom());
      state.playerHP = 1;
      state.maxHP = 7;
      state.inventory = [velcroPotato];

      const res = processCommand(state, 'use Velcro Potato', staticItems);
      expect(res.state.playerHP).toBe(6);
      expect(res.messages.some((m) => m.text.includes('Velcro Potato'))).toBe(true);
      expect(res.messages.some((m) => m.text.includes('+5 HP') && m.text.includes('6/7 HP'))).toBe(true);
      expect(res.messages.some((m) => /wild potato|fully restored|now full/i.test(m.text))).toBe(false);

      // Full heal only says full when playerHP reaches maxHP
      let fullState = initGameState(createArenaRoom());
      fullState.playerHP = 6;
      fullState.maxHP = 10;
      fullState.inventory = [velcroPotato];
      const fullRes = processCommand(fullState, 'use Velcro Potato', staticItems);
      expect(fullRes.state.playerHP).toBe(10);
      expect(fullRes.messages.some((m) => m.text.includes('+4 HP') && m.text.includes('now full (10/10 HP)'))).toBe(true);
    });

    it('explains Conquest membership when using Conquest ingredients like Forest Spud or Signpost Info', () => {
      let state = initGameState(createArenaRoom());
      state.inventory = [makeItem('item_forest_spud'), makeItem('flavor_signpost')];

      const spudRes = processCommand(state, 'use Forest Spud', staticItems);
      expect(spudRes.messages.some((m) => m.type === 'hint' && m.text.includes('Culinary Alchemist'))).toBe(true);
      expect(getConquestForItem(makeItem('item_forest_spud'))?.id).toBe('culinary_alchemist');

      const signRes = processCommand(state, 'use Signpost Info', staticItems);
      expect(signRes.messages.some((m) => m.type === 'hint' && m.text.includes('Master Tinkerer'))).toBe(true);
    });

    it('hint command gives contextual hints without consuming a turn', () => {
      expect(parseCommand('hint')).toEqual({ action: 'hint', target: null, raw: 'hint' });
      expect(getHelpText().some((h) => h.cmd === 'hint')).toBe(true);

      let state = initGameState(worldData.attic_corner);
      const res = processCommand(state, 'hint', staticItems);
      expect(res.messages.some((m) => m.type === 'hint' && m.text.includes('SONIC SCREAM'))).toBe(true);
      expect(getContextualHint(state)).toContain('SONIC SCREAM');
    });

    it('attack adjacent to an enemy suggests stepping closer or Stare', () => {
      const room = createArenaRoom({
        entities: [{ id: 'rat_1', name: 'Scrap Rat', hp: 3, damage: 1, x: 2, y: 1 }],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };
      state.stateFlags.freddista_joined = true;

      const res = processCommand(state, 'attack', staticItems);
      expect(res.messages.some((m) => m.type === 'warning' && m.text.includes('Step onto its tile') && m.text.includes('STARE'))).toBe(true);
      expect(state.playerHP).toBe(10);
    });

    it('Deduce detects Barry the Battery and static tile enemies instead of reporting Area secure', () => {
      let barryState = initGameState(worldData.mountain_base);
      barryState.stateFlags.willy_joined = true;
      barryState.playerPosition = { x: 1, y: 2 }; // Adjacent to npc_barry at (2,2)

      const barryRes = processCommand(barryState, 'deduce', staticItems);
      expect(barryRes.messages.some((m) => m.text.includes('Area secure'))).toBe(false);
      expect(barryRes.messages.some((m) => m.text.includes('Barry the Battery'))).toBe(true);

      let snakeState = initGameState(worldData.snake_path);
      snakeState.stateFlags.willy_joined = true;
      snakeState.playerPosition = { x: 2, y: 1 }; // Adjacent to enemy_snake at (2,2)
      const snakeRes = processCommand(snakeState, 'deduce', staticItems);
      expect(snakeRes.messages.some((m) => m.text.includes('Area secure'))).toBe(false);
      expect(snakeRes.messages.some((m) => m.text.includes('Shoelace Snake'))).toBe(true);
    });

    it('Chapter 2 fridge epilogue triggers even if player searched fridge at game start and sets story_epilogue_seen', () => {
      let state = initGameState(worldData.freds_house);
      state.playerPosition = { x: 2, y: 1 }; // item_fridge

      // Search fridge early in Chapter 1
      const earlyRes = processCommand(state, 'interact', staticItems);
      state = earlyRes.state;
      expect(state.stateFlags.room_freds_house_tile_item_fridge_opened).toBe(true);

      // Return home after completing Chapter 2
      state.stateFlags.chapter_2_completed = true;
      const endRes = processCommand(state, 'interact', staticItems);
      expect(endRes.state.stateFlags.story_epilogue_seen).toBe(true);
      expect(endRes.messages.some((m) => m.type === 'victory' && m.text.includes('THE END (of Chapter 2)'))).toBe(true);
    });

    it('defeating Barry restores drained maxHP back to 10 with an explanatory message', () => {
      let state = initGameState(worldData.mountain_base);
      state.playerPosition = { x: 2, y: 2 };
      state.maxHP = 7;
      state.playerHP = 4;
      state.stateFlags.sat_in_chair = true;
      state.stateFlags.barry_burned = true;
      state.npcStages.npc_barry = 5;
      state.activeEffects = [{ name: 'Energy Drain', type: 'reduce_max_hp', duration: 1, value: 1 }];

      const res = processCommand(state, 'talk', staticItems);
      expect(res.state.stateFlags.barry_defeated).toBe(true);
      expect(res.state.maxHP).toBe(10);
      expect(res.state.playerHP).toBe(7);
      expect(res.state.activeEffects).toEqual([]);
      expect(res.messages.some((m) => m.text.includes('Max HP restored to 10'))).toBe(true);
    });

    it('Adventure Mode Fred Level 2 splashes adjacent enemies even when no enemy stands on Freds tile', () => {
      const room = createArenaRoom({
        entities: [{ id: 'adj_mob', name: 'Syrup Bandit', x: 2, y: 1, hp: 5, maxHP: 5, damage: 1 }],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };
      state.activeCharacter = 'fred';
      state.characterLevel = 2;

      const res = processCommand(state, 'scream', staticItems);
      expect(res.state.enemyHP.adj_mob).toBe(4);
      expect(res.messages.some((m) => m.text.includes('Resonance splash'))).toBe(true);
    });

    it('getActiveObjective tracks Story Mode milestones', () => {
      let state = initGameState(worldData.freds_house);
      expect(getActiveObjective(state)).toContain('Fridge');
      state.stateFlags.room_freds_house_tile_item_fridge_opened = true;
      expect(getActiveObjective(state)).toContain('Freddista');
      state.stateFlags.freddista_joined = true;
      expect(getActiveObjective(state)).toContain('Dark Corner');
      state.stateFlags.chapter_2_completed = true;
      expect(getActiveObjective(state)).toContain('Bridge of Blah');
      state.stateFlags.story_epilogue_seen = true;
      expect(getActiveObjective(state)).toContain('Chapter 2 Complete');
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Enemy HP display visibly drops after hits
  // ---------------------------------------------------------------------------
  describe('2. Enemy HP display visibly drops after hits', () => {
    it('hitting a 6-HP enemy twice via attack produces "5/6 HP remaining" on hit 1 and "4/6 HP remaining" on hit 2', () => {
      // Test dynamic 6-HP enemy (Cutlery Monster in Scary Scrapyard)
      let state = initGameState(worldData.scary_scrapyard);
      state.playerPosition = { x: 3, y: 3 }; // Same tile as cutlery_monster (hp: 6)

      const hit1 = processCommand(state, 'attack', staticItems);
      state = hit1.state;
      expect(state.enemyHP.cutlery_monster).toBe(5);
      expect(hit1.messages.some((m) => m.text.includes('5/6 HP remaining'))).toBe(true);

      const hit2 = processCommand(state, 'attack', staticItems);
      state = hit2.state;
      expect(state.enemyHP.cutlery_monster).toBe(4);
      expect(hit2.messages.some((m) => m.text.includes('4/6 HP remaining'))).toBe(true);
      expect(hit2.messages.some((m) => m.text.includes('5/6 HP remaining'))).toBe(false);
    });

    it('hitting a 6-HP static enemy tile twice via attack also decrements from 5/6 to 4/6', () => {
      const room = createArenaRoom({
        extraTiles: {
          enemy_golem: {
            passable: true,
            description: 'A sturdy clay golem.',
            enemy: { name: 'Clay Golem', hp: 6, damage: 1 },
          },
        },
        gridOverride: [
          ['wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'floor', 'enemy_golem', 'floor', 'wall'],
          ['wall', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall'],
        ],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };

      const hit1 = processCommand(state, 'attack', staticItems);
      state = hit1.state;
      expect(state.enemyHP.enemy_golem).toBe(5);
      expect(hit1.messages.some((m) => m.text.includes('5/6 HP remaining'))).toBe(true);

      const hit2 = processCommand(state, 'attack', staticItems);
      state = hit2.state;
      expect(state.enemyHP.enemy_golem).toBe(4);
      expect(hit2.messages.some((m) => m.text.includes('4/6 HP remaining'))).toBe(true);
      expect(hit2.messages.some((m) => m.text.includes('5/6 HP remaining'))).toBe(false);
    });

    it('damage_enemy item hit (weapon_stick) reports remaining HP when enemy survives', () => {
      let state = initGameState(worldData.snake_path);
      state.playerPosition = { x: 2, y: 1 }; // Adjacent to enemy_snake (hp: 3) at (2, 2)
      state.inventory = [makeItem('weapon_stick')];

      const res = processCommand(state, 'use Sturdy Stick', staticItems);
      state = res.state;

      expect(state.enemyHP.enemy_snake).toBe(1);
      expect(state.stateFlags.snake_defeated).toBe(false);
      expect(res.messages.some((m) => m.text.includes('1/3 HP remaining'))).toBe(true);
    });

    it('stare hit reports remaining HP when enemy survives', () => {
      const room = createArenaRoom({
        entities: [
          {
            id: 'cutlery_monster',
            name: 'Cutlery Monster',
            behavior: 'stalk',
            detectionRange: 10,
            hp: 6,
            damage: 1,
            x: 2,
            y: 1,
          },
        ],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };
      state.stateFlags.freddista_joined = true;

      const hit1 = processCommand(state, 'stare north', staticItems);
      state = hit1.state;
      expect(state.enemyHP.cutlery_monster).toBe(4);
      expect(hit1.messages.some((m) => m.text.includes('4/6 HP remaining'))).toBe(true);

      const hit2 = processCommand(state, 'stare n', staticItems);
      state = hit2.state;
      expect(state.enemyHP.cutlery_monster).toBe(2);
      expect(hit2.messages.some((m) => m.text.includes('2/6 HP remaining'))).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Enemy turn tuning
  // ---------------------------------------------------------------------------
  describe('3. Enemy turn tuning', () => {
    it('attacking a stalker on the same tile deals damage at most ONCE (no double-attack)', () => {
      const room = createArenaRoom({
        entities: [
          {
            id: 'shadow_stalker',
            name: '👻 Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            hp: 8,
            damage: 1,
            x: 2,
            y: 2,
          },
        ],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };
      expect(state.playerHP).toBe(10);

      const res = processCommand(state, 'attack', staticItems);
      state = res.state;

      // Counter-attack from handleAttack deals 1 damage; processLivingEntities must NOT attack a second time
      expect(state.playerHP).toBe(9);
      expect(res.messages.some((m) => m.text.includes('catches up to you and attacks'))).toBe(false);
    });

    it('stepping onto victory_exit in Adventure Mode with a stalker nearby does NOT trigger a post-victory attack', () => {
      const adventureRoom = createArenaRoom({
        extraTiles: {
          victory_portal: {
            passable: true,
            description: 'A glowing cosmic exit gate.',
            targetRoomId: 'victory_exit',
          },
        },
        gridOverride: [
          ['wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'victory_portal', 'floor', 'wall'],
          ['wall', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall'],
        ],
        entities: [
          {
            id: 'adventure_stalker',
            name: 'Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            hp: 8,
            damage: 5,
            x: 3,
            y: 1, // Directly adjacent to victory_portal at (2, 1)
          },
        ],
      });

      let state = initGameState(adventureRoom);
      state.playerPosition = { x: 2, y: 2 };
      state.generatedWorld = { start: adventureRoom };

      const res = processCommand(state, 'north', staticItems);
      state = res.state;

      expect(state.adventureCompleted).toBe(true);
      expect(state.adventureOutcome).toBe('victory');
      expect(state.playerHP).toBe(10);
      expect(res.messages.some((m) => m.type === 'victory')).toBe(true);
      expect(res.messages.some((m) => m.text.includes('catches up to you and attacks'))).toBe(false);
    });

    it('bumping a wall (move north into wall) with a Shadow Stalker in the room does NOT let the Shadow Stalker step or attack', () => {
      const room = createArenaRoom({
        entities: [
          {
            id: 'shadow_stalker',
            name: '👻 Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            hp: 8,
            damage: 2,
            x: 2,
            y: 2,
          },
        ],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 1 }; // Wall directly north at (2, 0)

      const res = processCommand(state, 'move north', staticItems);
      state = res.state;

      expect(state.playerPosition).toEqual({ x: 2, y: 1 });
      expect(state.playerHP).toBe(10);
      const stalker = state.entities.find((e) => e.id === 'shadow_stalker');
      expect({ x: stalker.x, y: stalker.y }).toEqual({ x: 2, y: 2 });
    });

    it('failed interact, failed talk, and failed use do NOT give the Shadow Stalker a free step or attack', () => {
      const room = createArenaRoom({
        entities: [
          {
            id: 'shadow_stalker',
            name: '👻 Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            hp: 8,
            damage: 2,
            x: 2,
            y: 1, // Adjacent (1 tile north of player)
          },
        ],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };

      // 1. Failed interact on empty floor
      let res = processCommand(state, 'interact', staticItems);
      state = res.state;
      expect(state.playerHP).toBe(10);
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });

      // 2. Failed talk when nobody is there
      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(state.playerHP).toBe(10);
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });

      // 3. Failed use on nonexistent item
      res = processCommand(state, 'use nonexistent', staticItems);
      state = res.state;
      expect(state.playerHP).toBe(10);
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });
    });

    it('entering a room while a Shadow Stalker is following does NOT cause an instant hit on the arrival turn', () => {
      let state = initGameState(worldData.freds_house);
      state.playerPosition = { x: 2, y: 3 };
      state.stateFlags = {
        ...state.stateFlags,
        shadow_stalker_following: true,
        shadow_stalker_defeated: false,
      };

      const res = processCommand(state, 'south', staticItems);
      state = res.state;

      expect(state.room.room_id).toBe('shoeboxlandia_street');
      expect(state.playerHP).toBe(10);
      const stalker = state.entities.find((e) => e.id === 'shadow_stalker');
      expect(stalker).toBeDefined();
      // Stalker spawns opposite entry (player enters at x=2, y=0 -> stalker spawns at x=2, y=4) and does NOT step on arrival
      expect({ x: stalker.x, y: stalker.y }).toEqual({ x: 2, y: 4 });
      expect(res.messages.some((m) => m.text.includes('catches up to you and attacks'))).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Potato healing teaching & accurate messaging
  // ---------------------------------------------------------------------------
  describe('4. Potato healing teaching & accurate messaging', () => {
    it('collecting the first food_potato sets taught_potato_heal = true and emits a 5 HP hint only once', () => {
      let state = initGameState(worldData.snake_path);
      state.playerPosition = { x: 3, y: 2 }; // item_potato (food_potato)

      const first = processCommand(state, 'interact', staticItems);
      state = first.state;

      expect(state.stateFlags.taught_potato_heal).toBe(true);
      const firstHints = first.messages.filter((m) => m.type === 'hint' && m.text.includes('5 HP'));
      expect(firstHints.length).toBe(1);

      // Collect a second food_potato in another room (garden_path.overgrown_patch at (3, 1))
      const garden = worldData.garden_path;
      let patchPos = null;
      garden.grid.forEach((row, y) => {
        row.forEach((tile, x) => {
          if (tile === 'overgrown_patch') patchPos = { x, y };
        });
      });
      expect(patchPos).not.toBeNull();

      const secondRoomState = {
        ...state,
        room: garden,
        playerPosition: patchPos,
        entities: [],
      };
      const second = processCommand(secondRoomState, 'interact', staticItems);
      expect(second.messages.some((m) => m.type === 'loot' && m.text.includes('Wild Potato'))).toBe(true);
      expect(second.messages.some((m) => m.type === 'hint' && m.text.includes('5 HP'))).toBe(false);
    });

    it('consuming food_potato restores exactly 5 HP (2/10 -> 7/10) and mentions "+5 HP" (not "fully restored")', () => {
      let state = initGameState(createArenaRoom());
      state.playerHP = 2;
      state.maxHP = 10;
      state.inventory = [makeItem('food_potato')];

      const res = processCommand(state, 'use Wild Potato', staticItems);
      state = res.state;

      expect(state.playerHP).toBe(7);
      expect(state.maxHP).toBe(10);
      expect(state.inventory).toHaveLength(0);
      expect(res.messages.some((m) => m.text.includes('+5 HP'))).toBe(true);
      expect(res.messages.some((m) => /fully restored/i.test(m.text))).toBe(false);
    });

    it('consuming food_ultra_potato boosts HP and Max HP to 50', () => {
      let state = initGameState(createArenaRoom());
      state.playerHP = 2;
      state.maxHP = 10;
      state.inventory = [makeItem('food_ultra_potato')];

      const res = processCommand(state, 'use Ultra Golden Potato', staticItems);
      state = res.state;

      expect(state.playerHP).toBe(50);
      expect(state.maxHP).toBe(50);
      expect(state.inventory).toHaveLength(0);
      expect(res.messages.some((m) => m.text.includes('50'))).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Option B (stare & deduce companion unlock, help hiding, stare n alias)
  // ---------------------------------------------------------------------------
  describe('5. Companion abilities (stare & deduce), help hiding, and stare direction aliases', () => {
    it('parseCommand resolves directional aliases for stare ("stare n" -> north, "stare e" -> east)', () => {
      expect(parseCommand('stare n')).toEqual({ action: 'stare', target: 'north', raw: 'stare n' });
      expect(parseCommand('stare e')).toEqual({ action: 'stare', target: 'east', raw: 'stare e' });
      expect(parseCommand('stare s')).toEqual({ action: 'stare', target: 'south', raw: 'stare s' });
      expect(parseCommand('stare w')).toEqual({ action: 'stare', target: 'west', raw: 'stare w' });
    });

    it('getHelpText(storyState) hides stare and deduce before recruiting companions and reveals each upon joining', () => {
      const noCompanions = { stateFlags: {}, generatedWorld: null };
      const helpNone = getHelpText(noCompanions).map((h) => h.cmd);
      expect(helpNone.some((c) => c.startsWith('stare'))).toBe(false);
      expect(helpNone.some((c) => c.startsWith('deduce'))).toBe(false);

      const withFreddista = { stateFlags: { freddista_joined: true }, generatedWorld: null };
      const helpFreddista = getHelpText(withFreddista).map((h) => h.cmd);
      expect(helpFreddista.some((c) => c.startsWith('stare'))).toBe(true);
      expect(helpFreddista.some((c) => c.startsWith('deduce'))).toBe(false);

      const withWilly = { stateFlags: { willy_joined: true }, generatedWorld: null };
      const helpWilly = getHelpText(withWilly).map((h) => h.cmd);
      expect(helpWilly.some((c) => c.startsWith('stare'))).toBe(false);
      expect(helpWilly.some((c) => c.startsWith('deduce'))).toBe(true);

      const withBoth = { stateFlags: { freddista_joined: true, willy_joined: true }, generatedWorld: null };
      const helpBoth = getHelpText(withBoth).map((h) => h.cmd);
      expect(helpBoth.some((c) => c.startsWith('stare'))).toBe(true);
      expect(helpBoth.some((c) => c.startsWith('deduce'))).toBe(true);
    });

    it('before joining, stare north and deduce return helpful feedback and do NOT consume a turn', () => {
      const room = createArenaRoom({
        entities: [
          {
            id: 'shadow_stalker',
            name: '👻 Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            hp: 8,
            damage: 2,
            x: 2,
            y: 1,
          },
        ],
      });
      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };

      const stareRes = processCommand(state, 'stare north', staticItems);
      state = stareRes.state;
      expect(stareRes.messages.some((m) => m.type === 'warning' && m.text.includes('Freddista'))).toBe(true);
      expect(state.playerHP).toBe(10);
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });

      const deduceRes = processCommand(state, 'deduce', staticItems);
      state = deduceRes.state;
      expect(deduceRes.messages.some((m) => m.type === 'warning' && m.text.includes('Willy'))).toBe(true);
      expect(state.playerHP).toBe(10);
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });
    });

    it('after freddista_joined in Story Mode, getAvailableActions includes stare and stare damages both dynamic entities and static enemy tiles', () => {
      // Dynamic entity check
      const dynRoom = createArenaRoom({
        entities: [
          {
            id: 'test_stalker',
            name: 'Test Stalker',
            behavior: 'stalk',
            detectionRange: 10,
            hp: 6,
            damage: 1,
            x: 2,
            y: 1,
          },
        ],
      });
      let dynState = initGameState(dynRoom);
      dynState.playerPosition = { x: 2, y: 2 };
      dynState.stateFlags.freddista_joined = true;

      expect(getAvailableActions(dynState)).toContain('stare');

      const dynRes = processCommand(dynState, 'stare n', staticItems);
      expect(dynRes.state.enemyHP.test_stalker).toBe(4);
      expect(dynRes.messages.some((m) => m.text.includes('4/6 HP remaining'))).toBe(true);

      // Static enemy tile check (Shoelace Snake in snake_path at (2, 2), hp: 3)
      let staticState = initGameState(worldData.snake_path);
      staticState.playerPosition = { x: 2, y: 1 };
      staticState.stateFlags.freddista_joined = true;

      expect(getAvailableActions(staticState)).toContain('stare');

      const staticRes = processCommand(staticState, 'stare south', staticItems);
      expect(staticRes.state.enemyHP.enemy_snake).toBe(1);
      expect(staticRes.messages.some((m) => m.text.includes('1/3 HP remaining'))).toBe(true);

      // Second stare defeats the static enemy tile
      const finishRes = processCommand(staticRes.state, 'stare s', staticItems);
      expect(finishRes.state.enemyHP.enemy_snake).toBe(0);
      expect(finishRes.state.stateFlags.snake_defeated).toBe(true);
    });

    it('after willy_joined in Story Mode, getAvailableActions includes deduce and deduce outputs room clues & hostile intel without consuming a turn', () => {
      const room = createArenaRoom({
        extraTiles: {
          chest_tile: {
            passable: true,
            description: 'A dusty crate.',
            item: { itemId: 'food_potato', name: 'Wild Potato' },
          },
        },
        gridOverride: [
          ['wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'chest_tile', 'floor', 'floor', 'wall'],
          ['wall', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall'],
        ],
        entities: [
          {
            id: 'shadow_stalker',
            name: '👻 Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            hp: 8,
            damage: 2,
            x: 2,
            y: 1,
          },
        ],
      });

      let state = initGameState(room);
      state.playerPosition = { x: 2, y: 2 };
      state.stateFlags.willy_joined = true;

      expect(getAvailableActions(state)).toContain('deduce');

      const res = processCommand(state, 'deduce', staticItems);
      state = res.state;

      // Room clues (adjacent unopened item & adjacent enemy warning)
      expect(res.messages.some((m) => m.text.includes('Wild Potato') && m.text.includes('(1, 2)'))).toBe(true);
      // Hostile intel section with live HP readout
      expect(res.messages.some((m) => m.text.includes('HOSTILE INTEL'))).toBe(true);
      expect(res.messages.some((m) => m.text.includes('Shadow Stalker') && m.text.includes('8/8'))).toBe(true);
      // Did NOT consume a turn: stalker stayed at (2, 1) and Fred took no damage
      expect(state.playerHP).toBe(10);
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Hint item names & flexible handleUse matching
  // ---------------------------------------------------------------------------
  describe('6. Hint item names & flexible handleUse matching', () => {
    it('mountain_base.json Barry hint uses "use Magnifying Glass" (not raw tool_magnifying_glass)', () => {
      const barryDialogue = worldData.mountain_base.tiles.npc_barry.npc.dialogue;
      const stage4 = barryDialogue.find((d) => d.stage === 4);
      expect(stage4).toBeDefined();
      expect(stage4.hint).toContain('use Magnifying Glass');
      expect(stage4.hint).not.toContain('tool_magnifying_glass');
    });

    it.each([
      'use Magnifying Glass',
      'use magnifying_glass',
      'use tool_magnifying_glass',
    ])('against Barry in mountain_base, "%s" succeeds and sets barry_burned = true', (cmd) => {
      let state = initGameState(worldData.mountain_base);
      state.playerPosition = { x: 1, y: 2 }; // Adjacent west of npc_barry at (2, 2)
      state.inventory = [makeItem('tool_magnifying_glass')];

      const res = processCommand(state, cmd, staticItems);
      expect(res.state.stateFlags.barry_burned).toBe(true);
      expect(res.messages.some((m) => m.type === 'loot')).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 7. "Keep Talking" prompt (hasMoreDialogue)
  // ---------------------------------------------------------------------------
  describe('7. "Keep Talking" prompt (hasMoreDialogue)', () => {
    it('on microphone_stage, scream at stage 2 and stages 3..5 report hasMoreDialogue === true and prompt; stage 6 sets microphone_satisfied and stops prompting', () => {
      let state = initGameState(worldData.microphone_stage);
      state.playerPosition = { x: 2, y: 2 }; // npc_microphone

      // Stage 0 -> 1 -> 2 (requiresScream)
      let res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(true);
      expect(res.messages.some((m) => m.type === 'hint' && m.text.includes('has more to say'))).toBe(true);

      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(true);

      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      // Stage 2 requires scream, so no keep-talking prompt yet
      expect(res.messages.some((m) => m.text.includes('SCREAM'))).toBe(true);
      expect(res.messages.some((m) => m.text.includes('has more to say'))).toBe(false);

      // Scream at stage 2 -> plays stage 3 (Electric Lantern) & emits keep-talking prompt
      res = processCommand(state, 'scream', staticItems);
      state = res.state;
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(true);
      expect(res.messages.some((m) => m.type === 'hint' && m.text.includes('has more to say'))).toBe(true);

      // Stage 4 (Sparking Energy Drink) -> hasMoreDialogue true & prompts
      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(true);
      expect(res.messages.some((m) => m.type === 'hint' && m.text.includes('has more to say'))).toBe(true);

      // Stage 5 (Shiny Reflector) -> hasMoreDialogue true & prompts
      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(true);
      expect(res.messages.some((m) => m.type === 'hint' && m.text.includes('has more to say'))).toBe(true);

      // Stage 6 -> sets microphone_satisfied = true; next stage (7) is epilogue idle line so hasMoreDialogue === false and no prompt
      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(state.stateFlags.microphone_satisfied).toBe(true);
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(false);
      expect(res.messages.some((m) => m.text.includes('has more to say'))).toBe(false);

      // Stage 7 epilogue idle line -> still no prompt
      res = processCommand(state, 'talk', staticItems);
      state = res.state;
      expect(hasMoreDialogue(state, 'npc_microphone')).toBe(false);
      expect(res.messages.some((m) => m.text.includes('has more to say'))).toBe(false);
    });

    it('on freddista_shack, stages 0..2 emit keep-talking prompt and stops prompting once finished', () => {
      let state = initGameState(worldData.freddista_shack);
      state.playerPosition = { x: 2, y: 2 }; // npc_freddista

      // Stages 0, 1, 2 each emit the keep-talking prompt
      for (let stage = 0; stage <= 2; stage++) {
        const res = processCommand(state, 'talk', staticItems);
        state = res.state;
        expect(hasMoreDialogue(state, 'npc_freddista')).toBe(true);
        expect(
          res.messages.some((m) => m.type === 'hint' && m.text.includes('has more to say')),
          `Expected keep-talking prompt at freddista stage ${stage}`
        ).toBe(true);
      }

      // Stage 3 recruits Freddista (sets freddista_joined = true and hides npc_freddista)
      const joinRes = processCommand(state, 'talk', staticItems);
      state = joinRes.state;
      expect(state.stateFlags.freddista_joined).toBe(true);
      expect(hasMoreDialogue(state, 'npc_freddista')).toBe(false);
      expect(joinRes.messages.some((m) => m.text.includes('has more to say'))).toBe(false);
      expect(getAvailableActions(state)).not.toContain('talk');

      // After joining, Freddista leaves the shack (hiddenIf: freddista_joined), so talking again stops prompting
      const afterJoinRes = processCommand(state, 'talk', staticItems);
      expect(afterJoinRes.messages.some((m) => m.text.includes('has more to say'))).toBe(false);

      // Also verify an NPC with a final idle stage (shoeboxlandia_street npc_elder) stops prompting at its final stage
      let elderState = initGameState(worldData.shoeboxlandia_street);
      let elderPos = null;
      worldData.shoeboxlandia_street.grid.forEach((row, y) => {
        row.forEach((tile, x) => {
          if (tile === 'npc_elder') elderPos = { x, y };
        });
      });
      elderState.playerPosition = elderPos;
      const elderStageCount = worldData.shoeboxlandia_street.tiles.npc_elder.npc.dialogue.length;
      for (let i = 0; i < elderStageCount; i++) {
        const elderRes = processCommand(elderState, 'talk', staticItems);
        elderState = elderRes.state;
        if (i >= elderStageCount - 2) {
          expect(hasMoreDialogue(elderState, 'npc_elder')).toBe(false);
          expect(elderRes.messages.some((m) => m.text.includes('has more to say'))).toBe(false);
        }
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 8. Menu-paused idle timer (useStore)
  // ---------------------------------------------------------------------------
  describe('8. Menu-paused idle timer (useStore)', () => {
    let errorSpy;

    beforeEach(() => {
      // Silence expected Web Audio unavailable log in Node test environment
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const existingTimer = useStore.getState().idleTimer;
      if (existingTimer) clearTimeout(existingTimer);

      const liveEnemyState = initGameState(worldData.snake_path);
      liveEnemyState.playerPosition = { x: 2, y: 2 }; // Standing directly on enemy_snake (damage: 1)

      useStore.setState({
        gameState: liveEnemyState,
        gameLog: [],
        idleTimer: null,
        activeView: 'game',
        activeMode: 'story',
        shopActive: null,
        openMenus: {},
      });
    });

    afterEach(() => {
      const timer = useStore.getState().idleTimer;
      if (timer) clearTimeout(timer);
      useStore.setState({
        idleTimer: null,
        shopActive: null,
        openMenus: {},
        activeView: 'game',
      });
      errorSpy.mockRestore();
    });

    it('pauses triggerIdleAttack while a menu (quick_action_tray) is open, while shopActive is set, or while activeView !== "game", and resumes when closed', () => {
      // 1. Open quick_action_tray menu -> idle attack must be paused
      useStore.getState().setMenuOpen('quick_action_tray', true);
      expect(useStore.getState().openMenus.quick_action_tray).toBe(true);
      useStore.getState().triggerIdleAttack();
      expect(useStore.getState().gameState.playerHP).toBe(10);

      // 2. Close menu, open shop -> idle attack must still be paused
      useStore.getState().setMenuOpen('quick_action_tray', false);
      expect(useStore.getState().openMenus.quick_action_tray).toBeUndefined();
      useStore.getState().openShop('npc_shopkeeper', 'Sal', []);
      expect(useStore.getState().shopActive).not.toBeNull();
      useStore.getState().triggerIdleAttack();
      expect(useStore.getState().gameState.playerHP).toBe(10);

      // 3. Close shop, switch activeView away from 'game' -> idle attack must be paused
      useStore.getState().closeShop();
      useStore.getState().setView('world_map');
      useStore.getState().triggerIdleAttack();
      expect(useStore.getState().gameState.playerHP).toBe(10);

      // 4. Return to 'game' with no menus or shops open -> idle attack resumes and bites Fred
      useStore.getState().setView('game');
      useStore.getState().triggerIdleAttack();
      expect(useStore.getState().gameState.playerHP).toBe(9);
      expect(
        useStore.getState().gameLog.some((m) => m.text.includes('[IDLE WARNING]'))
      ).toBe(true);
    });
  });
});

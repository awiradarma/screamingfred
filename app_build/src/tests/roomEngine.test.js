import { describe, it, expect, vi, afterEach } from 'vitest';
import fredsHouse from '../data/freds_house.json' with { type: 'json' };
import itemsData from '../data/items.json' with { type: 'json' };
import {
  initGameState,
  isTileVisible,
  getAvailableActions,
  getEnemyIdleAttacks,
  handleMove,
  processCommand,
} from '../engine/roomEngine.js';

function createTestRoom(overrides = {}) {
  return {
    room_id: 'test_room',
    room_name: 'Test Chamber',
    world_coord: '10,10,0',
    description: 'A clean test chamber.',
    player_start: { x: 1, y: 1 },
    state_flags: {},
    entities: [],
    grid: [
      ['wall', 'wall', 'wall', 'wall', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'floor', 'floor', 'floor', 'wall'],
      ['wall', 'wall', 'wall', 'wall', 'wall'],
    ],
    tiles: {
      wall: { passable: false, description: 'A solid wall.' },
      floor: { passable: true, description: 'A flat floor.' },
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('roomEngine', () => {
  describe('initGameState', () => {
    it('initializes default stats from real room JSON and clones mutable fields', () => {
      const roomWithEntities = {
        ...fredsHouse,
        state_flags: { custom_flag: true },
        entities: [{ id: 'rat_1', name: 'Lab Rat', x: 1, y: 1, hp: 3, damage: 1 }],
      };

      const state = initGameState(roomWithEntities);

      expect(state.room).toBe(roomWithEntities);
      expect(state.playerPosition).toEqual(fredsHouse.player_start);
      expect(state.playerPosition).not.toBe(roomWithEntities.player_start);
      expect(state.playerHP).toBe(10);
      expect(state.maxHP).toBe(10);
      expect(state.inventory).toEqual([]);
      expect(state.stateFlags).toEqual({ custom_flag: true });
      expect(state.stateFlags).not.toBe(roomWithEntities.state_flags);
      expect(state.npcStages).toEqual({});
      expect(state.enemyHP).toEqual({});
      expect(state.turnCount).toBe(0);

      // Entities are shallow-cloned so mutating state does not mutate room template
      expect(state.entities).toHaveLength(1);
      expect(state.entities[0]).not.toBe(roomWithEntities.entities[0]);
      state.entities[0].x = 4;
      expect(roomWithEntities.entities[0].x).toBe(1);
    });

    it('defaults entities to an empty array when roomData omits entities', () => {
      const state = initGameState(fredsHouse);
      expect(state.entities).toEqual([]);
    });
  });

  describe('movement, walls, room transitions, and conditional exits', () => {
    it('moves across passable tiles and blocks impassable walls', () => {
      const state = initGameState(createTestRoom());

      const moved = handleMove(state, 'east', []);
      expect(moved.state.playerPosition).toEqual({ x: 2, y: 1 });

      const blocked = handleMove(moved.state, 'north', []);
      expect(blocked.state.playerPosition).toEqual({ x: 2, y: 1 });
      expect(blocked.messages.some(m => m.type === 'warning')).toBe(true);
    });

    it('blocks out-of-bounds movement when no generatedWorld neighbor exists', () => {
      const openEdgeRoom = createTestRoom({
        player_start: { x: 0, y: 0 },
        grid: [
          ['floor', 'floor'],
          ['floor', 'floor'],
        ],
      });
      const state = initGameState(openEdgeRoom);

      const result = handleMove(state, 'north', []);
      expect(result.state.playerPosition).toEqual({ x: 0, y: 0 });
      expect(result.messages[0].type).toBe('warning');
      expect(result.messages[0].text).toContain('edge of the map');
    });

    it('transitions across out-of-bounds edges in a generatedWorld and computes entry coordinates', () => {
      const westRoom = createTestRoom({
        room_id: 'gen_west',
        room_name: 'West Room',
        world_coord: '0,0,0',
        player_start: { x: 2, y: 1 },
        grid: [
          ['floor', 'floor', 'floor'],
          ['floor', 'floor', 'floor'],
          ['floor', 'floor', 'floor'],
        ],
      });
      const eastRoom = createTestRoom({
        room_id: 'gen_east',
        room_name: 'East Room',
        world_coord: '1,0,0',
        player_start: { x: 1, y: 1 },
        grid: [
          ['floor', 'floor', 'floor'],
          ['floor', 'floor', 'floor'],
          ['floor', 'floor', 'floor'],
        ],
      });

      const state = {
        ...initGameState(westRoom),
        generatedWorld: { gen_west: westRoom, gen_east: eastRoom },
        discoveredRooms: ['0,0,0'],
      };

      const result = handleMove(state, 'east', []);
      expect(result.state.room.room_id).toBe('gen_east');
      expect(result.state.playerPosition).toEqual({ x: 0, y: 1 });
      expect(result.state.discoveredRooms).toContain('1,0,0');
      expect(result.messages.some(m => m.text.includes('Transitioning to East Room'))).toBe(true);
    });

    it('transitions via explicit targetRoomId and supports victory_exit', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['floor', 'victory_portal', 'floor'],
          ['floor', 'floor', 'street_exit'],
          ['floor', 'floor', 'floor'],
        ],
        tiles: {
          floor: { passable: true, description: 'Floor.' },
          street_exit: {
            passable: true,
            description: 'Door to the street.',
            targetRoomId: 'shoeboxlandia_street',
            targetPosition: { x: 2, y: 0 },
          },
          victory_portal: {
            passable: true,
            description: 'Cosmic exit.',
            targetRoomId: 'victory_exit',
          },
        },
      });
      const state = initGameState(room);

      const streetRes = handleMove(state, 'east', []);
      expect(streetRes.state.room.room_id).toBe('shoeboxlandia_street');
      expect(streetRes.state.playerPosition).toEqual({ x: 2, y: 0 });
      expect(streetRes.state.discoveredRooms).toContain(streetRes.state.room.world_coord);

      const victoryRes = handleMove(state, 'north', []);
      expect(victoryRes.state.adventureCompleted).toBe(true);
      expect(victoryRes.state.adventureOutcome).toBe('victory');
      expect(victoryRes.messages.some(m => m.type === 'victory')).toBe(true);
    });

    it('enforces conditional locked exits (requiredFlag, requiredItem, failMessage, onSuccess, ability overrides)', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['floor', 'flag_gate', 'floor'],
          ['lah_gate', 'floor', 'item_gate'],
          ['floor', 'floor', 'floor'],
        ],
        tiles: {
          floor: { passable: true, description: 'Floor.' },
          flag_gate: {
            passable: true,
            name: 'Secret Hatch',
            description: 'A sealed hatch.',
            conditions: {
              requiredFlag: 'lever_pulled',
              failMessage: 'The hatch will not budge until the lever is pulled.',
              onSuccess: {
                setFlag: 'hatch_opened',
                msg: 'The hatch clicks open!',
              },
            },
          },
          item_gate: {
            passable: true,
            name: 'Iron Gate',
            description: 'A locked iron gate.',
            conditions: {
              requiredItem: 'slipper_key',
              failMessage: 'You need the Slipper Key to pass.',
            },
          },
          lah_gate: {
            passable: true,
            name: 'Chasm Bridge',
            description: 'A shaky chasm bridge.',
            conditions: {
              requiredFlag: 'said_lah',
              failMessage: 'You must yell LAH to stabilize the bridge!',
            },
          },
        },
      });

      const baseState = initGameState(room);

      // Flag locked
      const flagBlocked = handleMove(baseState, 'north', []);
      expect(flagBlocked.state.playerPosition).toEqual({ x: 1, y: 1 });
      expect(flagBlocked.messages[0]).toEqual({
        text: 'The hatch will not budge until the lever is pulled.',
        type: 'warning',
      });

      // Flag satisfied + onSuccess triggered
      const flagOpen = handleMove(
        { ...baseState, stateFlags: { lever_pulled: true } },
        'north',
        []
      );
      expect(flagOpen.state.playerPosition).toEqual({ x: 1, y: 0 });
      expect(flagOpen.state.stateFlags.hatch_opened).toBe(true);
      expect(flagOpen.messages.some(m => m.text === 'The hatch clicks open!')).toBe(true);

      // Item locked
      const itemBlocked = handleMove(baseState, 'east', []);
      expect(itemBlocked.state.playerPosition).toEqual({ x: 1, y: 1 });
      expect(itemBlocked.messages[0].text).toBe('You need the Slipper Key to pass.');

      // Item satisfied by itemId
      const itemOpen = handleMove(
        { ...baseState, inventory: [{ itemId: 'slipper_key', name: 'Slipper Key', type: 'quest' }] },
        'east',
        []
      );
      expect(itemOpen.state.playerPosition).toEqual({ x: 2, y: 1 });

      // Ability override: expectant_float bypasses said_lah requirement
      const lahBlocked = handleMove(baseState, 'west', []);
      expect(lahBlocked.state.playerPosition).toEqual({ x: 1, y: 1 });

      const lahFloat = handleMove(
        { ...baseState, abilities: [{ id: 'expectant_float', name: 'Expectant Float' }] },
        'west',
        []
      );
      expect(lahFloat.state.playerPosition).toEqual({ x: 0, y: 1 });
    });
  });

  describe('isTileVisible', () => {
    it('evaluates visibleIf and hiddenIf with positive and negated (!) flags', () => {
      expect(isTileVisible(null, { stateFlags: {} })).toBe(true);

      const visTile = { visibleIf: 'lamp_lit' };
      expect(isTileVisible(visTile, { stateFlags: {} })).toBe(false);
      expect(isTileVisible(visTile, { stateFlags: { lamp_lit: true } })).toBe(true);

      const negVisTile = { visibleIf: '!bridge_broken' };
      expect(isTileVisible(negVisTile, { stateFlags: {} })).toBe(true);
      expect(isTileVisible(negVisTile, { stateFlags: { bridge_broken: true } })).toBe(false);

      const hidTile = { hiddenIf: 'wall_destroyed' };
      expect(isTileVisible(hidTile, { stateFlags: {} })).toBe(true);
      expect(isTileVisible(hidTile, { stateFlags: { wall_destroyed: true } })).toBe(false);

      const negHidTile = { hiddenIf: '!has_goggles' };
      expect(isTileVisible(negHidTile, { stateFlags: {} })).toBe(false);
      expect(isTileVisible(negHidTile, { stateFlags: { has_goggles: true } })).toBe(true);
    });

    it('auto-illuminates corner_illuminated with detectives_intuition', () => {
      const darkItem = { visibleIf: 'corner_illuminated' };
      const darkVeil = { hiddenIf: 'corner_illuminated' };
      const withDetective = {
        stateFlags: {},
        abilities: [{ id: 'detectives_intuition' }],
      };

      expect(isTileVisible(darkItem, { stateFlags: {} })).toBe(false);
      expect(isTileVisible(darkItem, withDetective)).toBe(true);
      expect(isTileVisible(darkVeil, withDetective)).toBe(false);
    });

    it('reveals machinery_detected and life_form_detected with thermal_sight', () => {
      const machineTile = { visibleIf: 'machinery_detected' };
      const lifeTile = { visibleIf: 'life_form_detected' };
      const withThermal = {
        stateFlags: {},
        abilities: [{ id: 'thermal_sight' }],
      };

      expect(isTileVisible(machineTile, { stateFlags: {} })).toBe(false);
      expect(isTileVisible(lifeTile, { stateFlags: {} })).toBe(false);
      expect(isTileVisible(machineTile, withThermal)).toBe(true);
      expect(isTileVisible(lifeTile, withThermal)).toBe(true);
    });

    it('shows hidden layout on render with natures_bounty_vision without revealing gated NPCs or interaction', () => {
      const hiddenRoomTile = { visibleIf: 'secret_found' };
      const gatedNpcTile = { visibleIf: 'boss_arrived', npc: { name: 'Derf' } };
      const withNature = {
        stateFlags: {},
        abilities: [{ id: 'natures_bounty_vision' }],
      };

      // Layout visible on render
      expect(isTileVisible(hiddenRoomTile, withNature, 'render')).toBe(true);
      // Still hidden for interaction
      expect(isTileVisible(hiddenRoomTile, withNature, 'interaction')).toBe(false);
      // Gated NPC stays hidden even on render
      expect(isTileVisible(gatedNpcTile, withNature, 'render')).toBe(false);
      // Once flag is set, gated NPC is visible
      expect(
        isTileVisible(gatedNpcTile, { ...withNature, stateFlags: { boss_arrived: true } }, 'render')
      ).toBe(true);
    });
  });

  describe('getAvailableActions', () => {
    it('returns interact for unopened item tiles and interactionVerb-only tiles, hiding item interact once opened', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'chest_tile', 'verb_tile', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          chest_tile: {
            passable: true,
            item: { itemId: 'food_potato', name: 'Wild Potato' },
          },
          verb_tile: {
            passable: true,
            interactionVerb: 'INSPECT',
          },
        },
      });

      const state = initGameState(room);
      expect(getAvailableActions(state)).toContain('interact');

      const openedState = {
        ...state,
        stateFlags: { room_test_room_tile_chest_tile_x1_y1_opened: true },
      };
      expect(getAvailableActions(openedState)).not.toContain('interact');

      const verbOnlyState = {
        ...state,
        playerPosition: { x: 2, y: 1 },
      };
      expect(getAvailableActions(verbOnlyState)).toContain('interact');
    });

    it('returns talk and trade appropriately for NPCs', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'npc_chat', 'npc_shop', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          npc_chat: { passable: true, npc: { name: 'Willy', dialogue: [] } },
          npc_shop: {
            passable: true,
            npc: { name: 'Sal', dialogue: [], trades: [{ id: 't1' }] },
          },
        },
      });

      const chatActions = getAvailableActions(initGameState(room));
      expect(chatActions).toContain('talk');
      expect(chatActions).not.toContain('trade');

      const shopActions = getAvailableActions({
        ...initGameState(room),
        playerPosition: { x: 2, y: 1 },
      });
      expect(shopActions).toContain('talk');
      expect(shopActions).toContain('trade');
    });

    it('returns attack only for live static enemies or live same-tile entities, never defeated ones', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'enemy_snake', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          enemy_snake: { passable: true, enemy: { name: 'Shoelace Snake', hp: 3, damage: 1 } },
        },
        entities: [{ id: 'stalker_1', name: 'Shadow Stalker', x: 2, y: 1, hp: 5, damage: 1 }],
      });

      const onStaticEnemy = initGameState(room);
      expect(getAvailableActions(onStaticEnemy)).toContain('attack');

      const staticDefeated = { ...onStaticEnemy, stateFlags: { snake_defeated: true } };
      expect(getAvailableActions(staticDefeated)).not.toContain('attack');

      const onEntityEnemy = { ...onStaticEnemy, playerPosition: { x: 2, y: 1 } };
      expect(getAvailableActions(onEntityEnemy)).toContain('attack');

      const entityDefeated = { ...onEntityEnemy, stateFlags: { stalker_1_defeated: true } };
      expect(getAvailableActions(entityDefeated)).not.toContain('attack');
    });

    it('exposes character actions, use with inventory, lah on lava_chasms, and bridge for banana at (2,2) on apple_swamp', () => {
      const base = initGameState(createTestRoom());
      expect(getAvailableActions(base)).toEqual(['look', 'move', 'scream']);
      expect(getAvailableActions(base)).not.toContain('use');

      const withInv = {
        ...base,
        inventory: [{ itemId: 'food_potato', name: 'Wild Potato', type: 'food' }],
      };
      expect(getAvailableActions(withInv)).toContain('use');

      expect(getAvailableActions({ ...base, activeCharacter: 'freddista' })).toContain('stare');
      expect(getAvailableActions({ ...base, activeCharacter: 'willy' })).toContain('deduce');

      const lavaRoom = createTestRoom({ room_id: 'lava_chasms' });
      expect(getAvailableActions(initGameState(lavaRoom))).toContain('lah');

      const swampRoom = createTestRoom({
        room_id: 'apple_swamp',
        player_start: { x: 2, y: 2 },
      });
      const bananaAtGap = {
        ...initGameState(swampRoom),
        activeCharacter: 'banana',
        playerPosition: { x: 2, y: 2 },
      };
      expect(getAvailableActions(bananaAtGap)).toContain('bridge');

      const bananaElsewhere = { ...bananaAtGap, playerPosition: { x: 1, y: 2 } };
      expect(getAvailableActions(bananaElsewhere)).not.toContain('bridge');

      const fredAtGap = { ...bananaAtGap, activeCharacter: 'fred' };
      expect(getAvailableActions(fredAtGap)).not.toContain('bridge');
    });
  });

  describe('getEnemyIdleAttacks', () => {
    it('attacks player when sharing a tile with a live entity or static enemy, skips adjacent and defeated enemies', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'enemy_bug', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          enemy_bug: { passable: true, enemy: { name: 'Dust Bug', hp: 2, damage: 2 } },
        },
        entities: [{ id: 'chaser', name: 'Chaser', x: 2, y: 1, hp: 4, damage: 3 }],
      });

      // Adjacent enemy does NOT trigger idle attack
      const safeState = initGameState(room);
      const safeRes = getEnemyIdleAttacks(safeState);
      expect(safeRes.state.playerHP).toBe(10);
      expect(safeRes.messages).toEqual([]);

      // Standing on tile with live entity triggers damage
      const onEntity = {
        ...safeState,
        playerPosition: { x: 2, y: 1 },
      };
      const entityHit = getEnemyIdleAttacks(onEntity);
      expect(entityHit.state.playerHP).toBe(7);
      expect(entityHit.messages.some(m => m.text.includes('[IDLE WARNING]'))).toBe(true);

      // Defeating the entity falls through to the live static enemy on (2,1)
      const entityDefeated = {
        ...onEntity,
        stateFlags: { chaser_defeated: true },
      };
      const staticHit = getEnemyIdleAttacks(entityDefeated);
      expect(staticHit.state.playerHP).toBe(8);

      // Defeating both skips idle attack entirely
      const allDefeated = {
        ...onEntity,
        stateFlags: { chaser_defeated: true, bug_defeated: true },
      };
      const noHit = getEnemyIdleAttacks(allDefeated);
      expect(noHit.state.playerHP).toBe(10);
      expect(noHit.messages).toEqual([]);
    });

    it('handles lethal idle damage and emits death danger message', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        entities: [{ id: 'boss', name: 'Angry Sock', x: 1, y: 1, hp: 5, damage: 4 }],
      });
      const state = { ...initGameState(room), playerHP: 2 };

      const result = getEnemyIdleAttacks(state);
      expect(result.state.playerHP).toBe(0);
      expect(result.messages.some(m => m.type === 'danger' && m.text.includes('has fallen'))).toBe(true);
    });
  });

  describe('dynamic entity AI (processLivingEntities & stalker pursuit)', () => {
    it('cycles patrolling entities along their patrolPath on turn-taking commands', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 3 },
        entities: [
          {
            id: 'guard_1',
            name: 'Patrol Boot',
            behavior: 'patrol',
            patrolPath: [
              { x: 1, y: 1 },
              { x: 2, y: 1 },
              { x: 2, y: 2 },
            ],
            x: 1,
            y: 1,
            hp: 4,
            damage: 1,
          },
        ],
      });

      let state = initGameState(room);
      state = processCommand(state, 'scream').state;
      expect(state.entities[0]).toMatchObject({ x: 2, y: 1 });

      state = processCommand(state, 'scream').state;
      expect(state.entities[0]).toMatchObject({ x: 2, y: 2 });

      // Wraps back toward first patrol point (1, 1): dx = -1 moves x first
      state = processCommand(state, 'scream').state;
      expect(state.entities[0]).toMatchObject({ x: 1, y: 2 });
    });

    it('moves stalkers toward player within detectionRange and deals damage on contact', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        entities: [
          {
            id: 'stalker_near',
            name: 'Near Stalker',
            behavior: 'stalk',
            detectionRange: 3,
            x: 3,
            y: 1,
            hp: 5,
            damage: 2,
          },
          {
            id: 'stalker_far',
            name: 'Far Stalker',
            behavior: 'stalk',
            detectionRange: 1,
            x: 3,
            y: 3,
            hp: 5,
            damage: 2,
          },
        ],
      });

      const state = initGameState(room);

      // Turn 1: near stalker steps from (3,1) to (2,1); far stalker stays at (3,3)
      const turn1 = processCommand(state, 'scream');
      expect(turn1.state.entities.find(e => e.id === 'stalker_near')).toMatchObject({ x: 2, y: 1 });
      expect(turn1.state.entities.find(e => e.id === 'stalker_far')).toMatchObject({ x: 3, y: 3 });

      // Turn 2: near stalker steps onto player at (1,1) and deals 2 damage
      const turn2 = processCommand(turn1.state, 'scream');
      expect(turn2.state.entities.find(e => e.id === 'stalker_near')).toMatchObject({ x: 1, y: 1 });
      expect(turn2.state.playerHP).toBe(8);
      expect(turn2.messages.some(m => m.text.includes('catches up to you and attacks'))).toBe(true);
    });

    it('ensures defeated stalkers do NOT chase or print pursuit messages on room transitions', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'exit_street', 'wall'],
          ['wall', 'floor', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          exit_street: {
            passable: true,
            targetRoomId: 'shoeboxlandia_street',
            targetPosition: { x: 2, y: 0 },
          },
        },
        entities: [
          {
            id: 'shadow_stalker',
            name: '👻 Shadow Stalker',
            behavior: 'stalk',
            detectionRange: 15,
            x: 2,
            y: 2,
            hp: 8,
            damage: 1,
          },
        ],
      });

      // Defeated stalker stays put in current room
      const defeatedState = {
        ...initGameState(room),
        stateFlags: {
          shadow_stalker_following: true,
          shadow_stalker_defeated: true,
        },
      };

      const afterScream = processCommand(defeatedState, 'scream');
      expect(afterScream.state.entities[0]).toMatchObject({ x: 2, y: 2 });
      expect(afterScream.state.playerHP).toBe(10);

      // Defeated stalker does NOT follow into the next room or emit pursuit message
      const defeatedMove = handleMove(defeatedState, 'east', []);
      expect(defeatedMove.state.room.room_id).toBe('shoeboxlandia_street');
      expect(defeatedMove.state.entities.some(e => e.id === 'shadow_stalker')).toBe(false);
      expect(
        defeatedMove.messages.some(m => m.text.includes('Shadow Stalker has followed you'))
      ).toBe(false);

      // Contrast: undefeated following stalker DOES follow and emit pursuit message
      const liveState = {
        ...initGameState(room),
        stateFlags: { shadow_stalker_following: true },
      };
      const liveMove = handleMove(liveState, 'east', []);
      expect(liveMove.state.entities.some(e => e.id === 'shadow_stalker')).toBe(true);
      expect(
        liveMove.messages.some(m => m.text.includes('Shadow Stalker has followed you'))
      ).toBe(true);
    });
  });

  describe('tile hazards and ability immunities', () => {
    it('applies lava damage, mitigates with iron_sole, and grants immunity with expectant_float', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'lava', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          lava: { passable: true, damageAmount: 3, description: 'Bubbling lava.' },
        },
      });

      const base = initGameState(room);
      const burned = handleMove(base, 'east', []);
      expect(burned.state.playerHP).toBe(7);
      expect(burned.messages.some(m => m.type === 'danger' && m.text.includes('-3 HP'))).toBe(true);

      const withIronSole = handleMove(
        { ...base, abilities: [{ id: 'iron_sole', name: 'Iron Sole' }] },
        'east',
        []
      );
      expect(withIronSole.state.playerHP).toBe(8);

      const withFloat = handleMove(
        { ...base, abilities: [{ id: 'expectant_float', name: 'Expectant Float' }] },
        'east',
        []
      );
      expect(withFloat.state.playerHP).toBe(10);
      expect(withFloat.messages.some(m => m.text.includes('Expectant Float'))).toBe(true);
    });

    it('applies electric_sand and electric_floor shock damage and grants immunity with zap_immunity', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'electric_sand', 'electric_floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          electric_sand: {
            passable: true,
            effect: 'damage',
            damageAmount: 2,
            effectMessage: 'ZAP! Electric sand shocks your sole!',
          },
          electric_floor: {
            passable: true,
            effect: 'damage',
            damageAmount: 2,
            effectMessage: 'ZAP! Electric floor fries your laces!',
          },
        },
      });

      const base = initGameState(room);
      const zapped1 = handleMove(base, 'east', []);
      expect(zapped1.state.playerHP).toBe(8);
      const zapped2 = handleMove(zapped1.state, 'east', []);
      expect(zapped2.state.playerHP).toBe(6);

      const immuneBase = {
        ...base,
        abilities: [{ id: 'zap_immunity', name: 'Rubber Boots' }],
      };
      const safe1 = handleMove(immuneBase, 'east', []);
      expect(safe1.state.playerHP).toBe(10);
      expect(safe1.messages.some(m => m.text.includes('Zap Immunity'))).toBe(true);

      const safe2 = handleMove(safe1.state, 'east', []);
      expect(safe2.state.playerHP).toBe(10);
    });

    it('slides across consecutive ice tiles until landing on non-ice floor or stopping before a wall', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'ice', 'ice', 'floor', 'wall'],
          ['wall', 'floor', 'ice', 'ice', 'wall', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          ice: { passable: true, effect: 'ice' },
        },
      });

      const base = initGameState(room);
      const slideToFloor = handleMove(base, 'east', []);
      expect(slideToFloor.state.playerPosition).toEqual({ x: 4, y: 1 });
      expect(slideToFloor.messages.some(m => m.text.includes('slide across the ice'))).toBe(true);

      const slideToWall = handleMove({ ...base, playerPosition: { x: 1, y: 2 } }, 'east', []);
      expect(slideToWall.state.playerPosition).toEqual({ x: 3, y: 2 });
    });

    it('flings the player to a valid passable non-wall tile on bouncy pads', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'bouncy', 'wall'],
          ['wall', 'floor', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          bouncy: { passable: true, effect: 'bouncy' },
        },
      });

      // validTiles order: (1,1), (2,1), (1,2), (2,2) -> pick index 3 => (2,2)
      vi.spyOn(Math, 'random').mockReturnValue(0.99);

      const result = handleMove(initGameState(room), 'east', []);
      expect(result.state.playerPosition).toEqual({ x: 2, y: 2 });
      expect(result.messages.some(m => m.text.includes('BOING'))).toBe(true);
    });

    it('launches on jelly tiles unless player has stable_footing', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'jelly', 'floor', 'floor', 'floor', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          jelly: { passable: true, effect: 'launch' },
        },
      });

      const base = initGameState(room);
      const launched = handleMove(base, 'east', []);
      expect(launched.state.playerPosition).toEqual({ x: 5, y: 1 });
      expect(launched.messages.some(m => m.text.includes('launches you'))).toBe(true);

      const stable = handleMove(
        { ...base, abilities: [{ id: 'stable_footing', name: 'Stable Footing' }] },
        'east',
        []
      );
      expect(stable.state.playerPosition).toEqual({ x: 2, y: 1 });
      expect(stable.messages.some(m => m.text.includes('footing is stable'))).toBe(true);
    });
  });

  describe('handleUse actions', () => {
    it('supports heal (normal + maxHP boost) and heal_and_cleanse', () => {
      const base = {
        ...initGameState(createTestRoom()),
        playerHP: 4,
        maxHP: 10,
        activeEffects: [{ name: 'Energy Drain', type: 'reduce_max_hp', duration: 3 }],
        inventory: [
          {
            itemId: 'food_breadroll',
            name: 'Stale Breadroll',
            type: 'food',
            onUse: { action: 'heal', value: 3, consume: true },
          },
          {
            itemId: 'ultra_potato',
            name: 'Ultra Golden Potato',
            type: 'food',
            onUse: { action: 'heal', value: 20, consume: true },
          },
          {
            itemId: 'cleanse_tea',
            name: 'Starchy Elixir',
            type: 'food',
            onUse: { action: 'heal_and_cleanse', value: 4, consume: true },
          },
        ],
      };

      const healed = processCommand(base, 'use Stale Breadroll');
      expect(healed.state.playerHP).toBe(7);
      expect(healed.state.maxHP).toBe(10);
      expect(healed.state.inventory.some(i => i.itemId === 'food_breadroll')).toBe(false);

      const cleansed = processCommand(healed.state, 'use Starchy Elixir');
      expect(cleansed.state.playerHP).toBe(10); // capped at maxHP
      expect(cleansed.state.activeEffects).toEqual([]);
      expect(cleansed.state.inventory.some(i => i.itemId === 'cleanse_tea')).toBe(false);

      const boosted = processCommand(cleansed.state, 'use Ultra Golden Potato');
      expect(boosted.state.maxHP).toBe(20);
      expect(boosted.state.playerHP).toBe(20);
      expect(boosted.state.inventory).toEqual([]);
    });

    it('supports unlock when adjacent or standing on target, and fails when too far away', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'floor', 'dark_corner', 'wall'],
          ['wall', 'wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          dark_corner: { passable: true },
        },
      });
      const lantern = {
        ...itemsData.tool_lantern,
        itemId: 'tool_lantern',
        onUse: { ...itemsData.tool_lantern.onUse, consume: true },
      };

      const farState = { ...initGameState(room), inventory: [lantern] };
      const failRes = processCommand(farState, 'use Old Lantern');
      expect(failRes.state.stateFlags.corner_illuminated).toBeUndefined();
      expect(failRes.state.inventory).toHaveLength(1);
      expect(failRes.messages.some(m => m.type === 'warning')).toBe(true);

      const nearState = { ...farState, playerPosition: { x: 2, y: 1 } };
      const okRes = processCommand(nearState, 'use Old Lantern');
      expect(okRes.state.stateFlags.corner_illuminated).toBe(true);
      expect(okRes.state.inventory).toHaveLength(0);
    });

    it('supports damage_enemy on named entity and auto-targeted enemy tiles, granting loot on defeat', () => {
      const room = createTestRoom({
        player_start: { x: 1, y: 1 },
        grid: [
          ['wall', 'wall', 'wall', 'wall'],
          ['wall', 'floor', 'enemy_goblin', 'wall'],
          ['wall', 'wall', 'wall', 'wall'],
        ],
        tiles: {
          wall: { passable: false },
          floor: { passable: true },
          enemy_goblin: {
            passable: true,
            enemy: { name: 'Starch Goblin', hp: 2, damage: 1, loot: 'food_potato' },
          },
        },
        entities: [{ id: 'slime_1', name: 'Jelly Slime', x: 1, y: 1, hp: 3, damage: 1 }],
      });

      const state = {
        ...initGameState(room),
        inventory: [
          {
            itemId: 'weapon_stick',
            name: 'Sturdy Stick',
            type: 'weapon',
            onUse: { action: 'damage_enemy', value: 2, consume: false },
          },
          {
            itemId: 'slime_zap',
            name: 'Slime Zapper',
            type: 'weapon',
            onUse: { action: 'damage_enemy', target: 'slime_1', value: 3, consume: true },
          },
        ],
      };

      // Auto-targets enemy_goblin tile, kills it, loots Wild Potato from registry
      const tileKill = processCommand(state, 'use Sturdy Stick', itemsData);
      expect(tileKill.state.stateFlags.goblin_defeated).toBe(true);
      expect(tileKill.state.inventory.some(i => i.itemId === 'food_potato')).toBe(true);

      // Targets slime_1 entity explicitly and consumes the zapper
      const entityKill = processCommand(tileKill.state, 'use Slime Zapper', itemsData);
      expect(entityKill.state.stateFlags.slime_1_defeated).toBe(true);
      expect(entityKill.state.inventory.some(i => i.itemId === 'slime_zap')).toBe(false);
    });

    it('supports grant_ability, apply_effect, set_flag, and teleport', () => {
      const state = {
        ...initGameState(createTestRoom()),
        abilities: [],
        activeEffects: [],
        inventory: [
          {
            itemId: 'scroll_float',
            name: 'Float Scroll',
            type: 'scroll',
            onUse: {
              action: 'grant_ability',
              abilityId: 'expectant_float',
              abilityName: 'Expectant Float',
              consume: true,
            },
          },
          {
            itemId: 'tonic_power',
            name: 'Power Tonic',
            type: 'consumable',
            onUse: {
              action: 'apply_effect',
              effect: { name: 'Double Damage', type: 'double_damage', duration: 3 },
              consume: true,
            },
          },
          {
            itemId: 'clue_lens',
            name: 'Inspector Lens',
            type: 'tool',
            onUse: { action: 'set_flag', flagSet: 'examined_clues', consume: false },
          },
          {
            itemId: 'warp_stone',
            name: 'Warp Stone',
            type: 'tool',
            onUse: {
              action: 'teleport',
              targetRoomId: 'freds_house',
              targetPosition: { x: 1, y: 1 },
              consume: true,
            },
          },
        ],
      };

      const afterAbility = processCommand(state, 'use Float Scroll');
      expect(afterAbility.state.abilities).toContain('expectant_float');
      expect(afterAbility.state.inventory.some(i => i.itemId === 'scroll_float')).toBe(false);

      // Trying to grant an already-known ability does not duplicate it
      const duplicateCheck = processCommand(
        {
          ...afterAbility.state,
          inventory: [
            {
              itemId: 'scroll_float_2',
              name: 'Float Scroll',
              type: 'scroll',
              onUse: { action: 'grant_ability', abilityId: 'expectant_float', consume: true },
            },
          ],
        },
        'use Float Scroll'
      );
      expect(duplicateCheck.state.abilities.filter(a => a === 'expectant_float')).toHaveLength(1);
      expect(duplicateCheck.state.inventory).toHaveLength(1); // not consumed

      const afterEffect = processCommand(afterAbility.state, 'use Power Tonic');
      expect(afterEffect.state.activeEffects).toHaveLength(1);
      expect(afterEffect.state.activeEffects[0]).toMatchObject({
        name: 'Double Damage',
        type: 'double_damage',
        duration: 3,
      });

      const afterFlag = processCommand(afterEffect.state, 'use Inspector Lens');
      expect(afterFlag.state.stateFlags.examined_clues).toBe(true);
      expect(afterFlag.state.inventory.some(i => i.itemId === 'clue_lens')).toBe(true);

      const afterTeleport = processCommand(afterFlag.state, 'use Warp Stone');
      expect(afterTeleport.state.room.room_id).toBe('freds_house');
      expect(afterTeleport.state.playerPosition).toEqual({ x: 1, y: 1 });
      expect(afterTeleport.state.inventory.some(i => i.itemId === 'warp_stone')).toBe(false);
    });

    it('reports errors for missing target, missing item, non-usable item, and bad teleport destination', () => {
      const state = {
        ...initGameState(createTestRoom()),
        inventory: [
          { itemId: 'rock', name: 'Plain Rock', type: 'resource' },
          {
            itemId: 'bad_warp',
            name: 'Broken Teleporter',
            type: 'tool',
            onUse: { action: 'teleport', targetRoomId: 'nonexistent_room_xyz', consume: true },
          },
        ],
      };

      const noTarget = processCommand(state, 'use');
      expect(noTarget.messages[0].text).toContain('Use what?');

      const missing = processCommand(state, 'use Invisible Sword');
      expect(missing.messages[0].text).toContain("don't have");

      const nonUsable = processCommand(state, 'use Plain Rock');
      expect(nonUsable.messages[0].text).toContain("can't think of a way to use");

      const badTeleport = processCommand(state, 'use Broken Teleporter');
      expect(badTeleport.messages[0].type).toBe('warning');
      expect(badTeleport.messages[0].text).toContain('destination unknown');
      expect(badTeleport.state.inventory.some(i => i.itemId === 'bad_warp')).toBe(true);
    });
  });

  describe('dead-player guard', () => {
    it('blocks movement, combat, scream, interact, talk, and use while allowing look, help, inventory, and empty input', () => {
      const deadState = {
        ...initGameState(createTestRoom()),
        playerHP: 0,
        inventory: [{ itemId: 'food_potato', name: 'Wild Potato', type: 'food' }],
      };

      for (const blockedCmd of ['north', 'move east', 'attack', 'scream', 'interact', 'talk', 'use Wild Potato']) {
        const res = processCommand(deadState, blockedCmd);
        expect(res.state).toBe(deadState);
        expect(res.messages).toHaveLength(1);
        expect(res.messages[0].type).toBe('danger');
        expect(res.messages[0].text).toContain('You have fallen');
      }

      const lookRes = processCommand(deadState, 'look');
      expect(lookRes.messages.some(m => m.type === 'narrative')).toBe(true);

      const helpRes = processCommand(deadState, 'help');
      expect(helpRes.messages[0].text).toContain('Available Commands');

      const invRes = processCommand(deadState, 'inventory');
      expect(invRes.messages[0].text).toContain('Wild Potato');

      const emptyRes = processCommand(deadState, '   ');
      expect(emptyRes.messages).toEqual([]);
    });
  });
});

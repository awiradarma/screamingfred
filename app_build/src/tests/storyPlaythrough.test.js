import { describe, it, expect } from 'vitest';
import { initGameState, processCommand, getAvailableActions } from '../engine/roomEngine.js';
import worldData from '../data/worldData.js';
import items from '../data/items.json' with { type: 'json' };

function hasItem(state, itemId) {
  return state.inventory.some(item => item.itemId === itemId);
}

/**
 * Full chronological Chapter 1 & Chapter 2 command sequence with inline
 * state checkpoints verifying inventory, story flags, character form, and HP.
 */
const PLAYTHROUGH_STEPS = [
  // --- ROOM 1: Fred's House ---
  { cmd: 'north', expectRoom: 'freds_house' },
  {
    cmd: 'interact',
    expectRoom: 'freds_house',
    checkpoint: (state) => {
      expect(hasItem(state, 'clue_empty_fridge')).toBe(true);
    },
  },
  { cmd: 'south', expectRoom: 'freds_house' },
  { cmd: 'south', expectRoom: 'freds_house' },
  { cmd: 'south', expectRoom: 'shoeboxlandia_street' },

  // --- ROOM 2: Shoeboxlandia Street (first pass) ---
  { cmd: 'south', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'east', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'interact', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'west', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'south', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'south', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'south', expectRoom: 'forest_entrance' },

  // --- ROOM 3: Forest Entrance (first pass) ---
  { cmd: 'south', expectRoom: 'forest_entrance' },
  { cmd: 'east', expectRoom: 'forest_entrance' },
  { cmd: 'south', expectRoom: 'forest_entrance' },
  { cmd: 'east', expectRoom: 'secret_cave' },

  // --- ROOM 4: Secret Cave ---
  { cmd: 'east', expectRoom: 'secret_cave' },
  { cmd: 'north', expectRoom: 'secret_cave' },
  { cmd: 'east', expectRoom: 'secret_cave' },
  {
    cmd: 'interact',
    expectRoom: 'secret_cave',
    checkpoint: (state) => {
      expect(hasItem(state, 'tool_magnifying_glass')).toBe(true);
    },
  },
  { cmd: 'west', expectRoom: 'secret_cave' },
  { cmd: 'south', expectRoom: 'secret_cave' },
  { cmd: 'west', expectRoom: 'forest_entrance' },

  // --- ROOM 5: Forest Entrance (second pass) ---
  { cmd: 'west', expectRoom: 'forest_entrance' },
  { cmd: 'west', expectRoom: 'forest_entrance' },
  { cmd: 'west', expectRoom: 'forest_entrance' },
  { cmd: 'south', expectRoom: 'forest_entrance' },
  { cmd: 'south', expectRoom: 'forest_thicket' },

  // --- ROOM 6: Forest Thicket ---
  { cmd: 'south', expectRoom: 'forest_thicket' },
  { cmd: 'east', expectRoom: 'forest_thicket' },
  { cmd: 'south', expectRoom: 'forest_thicket' },
  { cmd: 'south', expectRoom: 'forest_thicket' },
  { cmd: 'south', expectRoom: 'snake_path' },

  // --- ROOM 7: Snake Path ---
  { cmd: 'south', expectRoom: 'snake_path' },
  { cmd: 'south', expectRoom: 'snake_path' },
  { cmd: 'south', expectRoom: 'snake_path' },
  { cmd: 'west', expectRoom: 'snake_path' },
  { cmd: 'west', expectRoom: 'snake_path' },
  { cmd: 'south', expectRoom: 'freddista_shack' },
  { cmd: 'south', expectRoom: 'freddista_shack' },

  // --- ROOM 8: Freddista's Shack ---
  { cmd: 'east', expectRoom: 'freddista_shack' },
  { cmd: 'east', expectRoom: 'freddista_shack' },
  { cmd: 'south', expectRoom: 'freddista_shack' },
  { cmd: 'south', expectRoom: 'freddista_shack' },
  {
    cmd: 'interact',
    expectRoom: 'freddista_shack',
    checkpoint: (state) => {
      expect(hasItem(state, 'quest_note')).toBe(true);
    },
  },
  { cmd: 'north', expectRoom: 'freddista_shack' },
  { cmd: 'west', expectRoom: 'freddista_shack' },
  { cmd: 'west', expectRoom: 'freddista_shack' },
  { cmd: 'north', expectRoom: 'freddista_shack' },
  {
    cmd: 'interact',
    expectRoom: 'freddista_shack',
    checkpoint: (state) => {
      expect(hasItem(state, 'tool_lantern')).toBe(true);
    },
  },
  { cmd: 'south', expectRoom: 'freddista_shack' },
  { cmd: 'east', expectRoom: 'freddista_shack' },
  { cmd: 'talk', expectRoom: 'freddista_shack' },
  { cmd: 'talk', expectRoom: 'freddista_shack' },
  { cmd: 'talk', expectRoom: 'freddista_shack' },
  {
    cmd: 'talk',
    expectRoom: 'freddista_shack',
    checkpoint: (state) => {
      expect(state.stateFlags.freddista_joined).toBe(true);
    },
  },
  { cmd: 'west', expectRoom: 'freddista_shack' },
  { cmd: 'north', expectRoom: 'freddista_shack' },
  { cmd: 'north', expectRoom: 'snake_path' },

  // --- ROOM 9: Snake Path (returning) ---
  { cmd: 'north', expectRoom: 'snake_path' },
  { cmd: 'east', expectRoom: 'snake_path' },
  { cmd: 'east', expectRoom: 'snake_path' },
  { cmd: 'north', expectRoom: 'snake_path' },
  { cmd: 'north', expectRoom: 'snake_path' },
  { cmd: 'north', expectRoom: 'forest_thicket' },

  // --- ROOM 10: Forest Thicket (returning) ---
  { cmd: 'north', expectRoom: 'forest_thicket' },
  { cmd: 'north', expectRoom: 'forest_thicket' },
  { cmd: 'north', expectRoom: 'forest_thicket' },
  { cmd: 'west', expectRoom: 'forest_thicket' },
  { cmd: 'north', expectRoom: 'forest_entrance' },

  // --- ROOM 11: Forest Entrance (returning) ---
  { cmd: 'north', expectRoom: 'forest_entrance' },
  { cmd: 'east', expectRoom: 'forest_entrance' },
  { cmd: 'north', expectRoom: 'forest_entrance' },
  { cmd: 'north', expectRoom: 'forest_entrance' },
  { cmd: 'north', expectRoom: 'shoeboxlandia_street' },

  // --- ROOM 12: Shoeboxlandia Street (second pass) ---
  { cmd: 'north', expectRoom: 'shoeboxlandia_street' },
  {
    cmd: 'use Old Lantern',
    expectRoom: 'shoeboxlandia_street',
    checkpoint: (state) => {
      expect(state.stateFlags.corner_illuminated).toBe(true);
    },
  },
  { cmd: 'east', expectRoom: 'shoeboxlandia_street' },
  { cmd: 'east', expectRoom: 'path_to_breakfastopia' },

  // --- ROOM 13: Path to Breakfastopia ---
  { cmd: 'east', expectRoom: 'path_to_breakfastopia' },
  { cmd: 'north', expectRoom: 'path_to_breakfastopia' },
  { cmd: 'east', expectRoom: 'path_to_breakfastopia' },
  { cmd: 'east', expectRoom: 'path_to_breakfastopia' },
  { cmd: 'north', expectRoom: 'path_to_breakfastopia' },
  { cmd: 'east', expectRoom: 'breakfastopia_gates' },

  // --- ROOM 14: Breakfastopia Gates ---
  { cmd: 'east', expectRoom: 'breakfastopia_gates' },
  { cmd: 'east', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'east', expectRoom: 'breakfastopia_gates' },
  { cmd: 'south', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'talk', expectRoom: 'breakfastopia_gates' },
  { cmd: 'north', expectRoom: 'breakfastopia_gates' },
  { cmd: 'east', expectRoom: 'electric_desert_entrance' },

  // --- ROOM 15: Electric Desert Entrance ---
  { cmd: 'east', expectRoom: 'electric_desert_entrance' },
  { cmd: 'east', expectRoom: 'electric_desert_entrance' },
  { cmd: 'east', expectRoom: 'electric_desert_entrance' },
  { cmd: 'east', expectRoom: 'microphone_stage' },

  // --- ROOM 16: Microphone Stage ---
  { cmd: 'east', expectRoom: 'microphone_stage' },
  { cmd: 'east', expectRoom: 'microphone_stage' },
  { cmd: 'south', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'scream', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'talk', expectRoom: 'microphone_stage' },
  { cmd: 'east', expectRoom: 'microphone_stage' },
  { cmd: 'east', expectRoom: 'mountain_base' },

  // --- ROOM 17: Mountain Base (Barry Boss Fight) ---
  { cmd: 'east', expectRoom: 'mountain_base' },
  { cmd: 'east', expectRoom: 'mountain_base' },
  { cmd: 'talk', expectRoom: 'mountain_base' },
  { cmd: 'talk', expectRoom: 'mountain_base' },
  { cmd: 'talk', expectRoom: 'mountain_base' },
  { cmd: 'west', expectRoom: 'mountain_base' },
  { cmd: 'south', expectRoom: 'mountain_base' },
  {
    cmd: 'interact',
    expectRoom: 'mountain_base',
    checkpoint: (state) => {
      expect(state.stateFlags.sat_in_chair).toBe(true);
    },
  },
  { cmd: 'north', expectRoom: 'mountain_base' },
  { cmd: 'east', expectRoom: 'mountain_base' },
  { cmd: 'talk', expectRoom: 'mountain_base' },
  { cmd: 'talk', expectRoom: 'mountain_base' },
  {
    cmd: 'use Magnifying Glass',
    expectRoom: 'mountain_base',
    checkpoint: (state) => {
      expect(state.stateFlags.barry_burned).toBe(true);
    },
  },
  {
    cmd: 'talk',
    expectRoom: 'mountain_base',
    checkpoint: (state) => {
      expect(state.stateFlags.barry_defeated).toBe(true);
    },
  },
  { cmd: 'east', expectRoom: 'mountain_base' },
  { cmd: 'east', expectRoom: 'mountain_pass' },

  // --- ROOM 18: Mountain Pass ---
  { cmd: 'east', expectRoom: 'mountain_pass' },
  { cmd: 'east', expectRoom: 'mountain_pass' },
  { cmd: 'east', expectRoom: 'mountain_pass' },
  { cmd: 'east', expectRoom: 'mountain_peak' },

  // --- ROOM 19: Mountain Peak ---
  { cmd: 'east', expectRoom: 'mountain_peak' },
  { cmd: 'east', expectRoom: 'mountain_peak' },
  { cmd: 'south', expectRoom: 'hidden_hideout' },

  // --- ROOM 20: Hidden Hideout ---
  { cmd: 'west', expectRoom: 'hidden_hideout' },
  { cmd: 'talk', expectRoom: 'hidden_hideout' },
  { cmd: 'talk', expectRoom: 'hidden_hideout' },
  { cmd: 'talk', expectRoom: 'hidden_hideout' },
  { cmd: 'talk', expectRoom: 'hidden_hideout' },
  { cmd: 'talk', expectRoom: 'hidden_hideout' },
  { cmd: 'east', expectRoom: 'hidden_hideout' },
  { cmd: 'east', expectRoom: 'hidden_hideout' },
  { cmd: 'south', expectRoom: 'hidden_hideout' },
  { cmd: 'east', expectRoom: 'noodle_factory' },

  // --- ROOM 21: Noodle Factory (Barry Ambush) ---
  { cmd: 'north', expectRoom: 'noodle_factory' },
  { cmd: 'interact', expectRoom: 'scary_scrapyard' },

  // --- ROOM 22: Scary Scrapyard ---
  { cmd: 'north', expectRoom: 'scary_scrapyard' },
  {
    cmd: 'interact',
    expectRoom: 'scary_scrapyard',
    checkpoint: (state) => {
      expect(hasItem(state, 'tool_magnifying_glass')).toBe(true);
    },
  },
  { cmd: 'south', expectRoom: 'scary_scrapyard' },
  { cmd: 'south', expectRoom: 'scary_scrapyard' },
  { cmd: 'east', expectRoom: 'scary_scrapyard' },
  { cmd: 'east', expectRoom: 'scary_scrapyard' },
  { cmd: 'north', expectRoom: 'scary_scrapyard' },
  { cmd: 'scream', expectRoom: 'scary_scrapyard' },
  { cmd: 'scream', expectRoom: 'scary_scrapyard' },
  {
    cmd: 'scream',
    expectRoom: 'scary_scrapyard',
    checkpoint: (state) => {
      expect(state.stateFlags.cutlery_monster_defeated).toBe(true);
    },
  },
  { cmd: 'east', expectRoom: 'apple_swamp' },

  // --- ROOM 23: Apple Swamp ---
  { cmd: 'north', expectRoom: 'apple_swamp' },
  { cmd: 'east', expectRoom: 'apple_swamp' },
  { cmd: 'east', expectRoom: 'apple_swamp' },
  { cmd: 'talk', expectRoom: 'apple_swamp' },
  {
    cmd: 'talk',
    expectRoom: 'apple_swamp',
    checkpoint: (state) => {
      expect(state.stateFlags.banana_bridge).toBe(true);
    },
  },
  { cmd: 'south', expectRoom: 'apple_swamp' },
  { cmd: 'east', expectRoom: 'apple_swamp' },
  { cmd: 'east', expectRoom: 'great_farm' },

  // --- ROOM 24: Great Farm ---
  { cmd: 'north', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'south', expectRoom: 'great_farm' },
  { cmd: 'south', expectRoom: 'great_farm' },
  {
    cmd: 'interact',
    expectRoom: 'great_farm',
    checkpoint: (state) => {
      expect(hasItem(state, 'food_ultra_potato')).toBe(true);
    },
  },
  {
    cmd: 'use Ultra Golden Potato',
    expectRoom: 'great_farm',
    checkpoint: (state) => {
      expect(hasItem(state, 'food_ultra_potato')).toBe(false);
      expect(state.playerHP).toBeGreaterThanOrEqual(10);
    },
  },
  { cmd: 'north', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },

  // --- ROOM 25: Bridge of Blah (Chapter 1 Climax) ---
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'talk', expectRoom: 'bridge_of_blah' },
  { cmd: 'talk', expectRoom: 'bridge_of_blah' },
  { cmd: 'talk', expectRoom: 'bridge_of_blah' },
  {
    cmd: 'scream',
    expectRoom: 'bridge_of_blah',
    checkpoint: (state) => {
      expect(state.stateFlags.derf_stage).toBe(3);
      expect(state.stateFlags.chapter_1_completed).toBe(true);
    },
  },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' }, // locked gate blocks passage without Slipper Key
  { cmd: 'west', expectRoom: 'bridge_of_blah' },
  { cmd: 'south', expectRoom: 'land_of_jumping' },

  // --- CHAPTER 2: Land of Endless Jumping ---
  { cmd: 'south', expectRoom: 'land_of_jumping' },
  {
    cmd: 'interact',
    expectRoom: 'land_of_jumping',
    checkpoint: (state) => {
      expect(hasItem(state, 'item_gorilla_hair')).toBe(true);
    },
  },
  { cmd: 'south', expectRoom: 'land_of_jumping' },
  { cmd: 'scream', expectRoom: 'land_of_jumping' },
  { cmd: 'south', expectRoom: 'scream_collector' },

  // --- Scream Collector ---
  { cmd: 'south', expectRoom: 'scream_collector' },
  { cmd: 'south', expectRoom: 'scream_collector' },
  { cmd: 'talk', expectRoom: 'scream_collector' },
  {
    cmd: 'scream',
    expectRoom: 'scream_collector',
    checkpoint: (state) => {
      expect(hasItem(state, 'item_stethoscope_bell')).toBe(true);
    },
  },
  { cmd: 'west', expectRoom: 'scream_collector' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },

  // --- Forgotten Forest ---
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'talk', expectRoom: 'forgotten_forest' },
  { cmd: 'scream', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'perception_ocean' },

  // --- Perception & Ocean ---
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'north', expectRoom: 'perception_ocean' },
  { cmd: 'interact', expectRoom: 'perception_ocean' },
  { cmd: 'south', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'mountain_of_miserly' },

  // --- Mountains of Miserly ---
  { cmd: 'north', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'mountain_of_miserly' },
  { cmd: 'talk', expectRoom: 'mountain_of_miserly' },
  { cmd: 'scream', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'textlandia_road' },

  // --- Textlandia Road & Typewriter Detour ---
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'west', expectRoom: 'textlandia_road' },
  { cmd: 'interact', expectRoom: 'textlandia_road' },
  { cmd: 'east', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'talk', expectRoom: 'textlandia_road' },
  { cmd: 'east', expectRoom: 'typewriter_keys' },
  { cmd: 'north', expectRoom: 'typewriter_keys' },
  { cmd: 'north', expectRoom: 'typewriter_keys' },
  { cmd: 'north', expectRoom: 'typewriter_keys' },
  { cmd: 'north', expectRoom: 'typewriter_ribbon' },
  { cmd: 'north', expectRoom: 'typewriter_ribbon' },
  { cmd: 'north', expectRoom: 'typewriter_ribbon' },
  { cmd: 'north', expectRoom: 'typewriter_ribbon' },
  { cmd: 'north', expectRoom: 'typewriter_deadend' },
  { cmd: 'north', expectRoom: 'typewriter_deadend' },
  { cmd: 'north', expectRoom: 'typewriter_deadend' },
  { cmd: 'north', expectRoom: 'typewriter_deadend' },
  { cmd: 'interact', expectRoom: 'typewriter_deadend' },
  { cmd: 'use Instant Ramen', expectRoom: 'typewriter_deadend' },
  { cmd: 'south', expectRoom: 'typewriter_deadend' },
  { cmd: 'south', expectRoom: 'typewriter_deadend' },
  { cmd: 'south', expectRoom: 'typewriter_ribbon' },
  { cmd: 'south', expectRoom: 'typewriter_ribbon' },
  { cmd: 'south', expectRoom: 'typewriter_ribbon' },
  { cmd: 'south', expectRoom: 'typewriter_ribbon' },
  { cmd: 'south', expectRoom: 'typewriter_keys' },
  { cmd: 'south', expectRoom: 'typewriter_keys' },
  { cmd: 'south', expectRoom: 'typewriter_keys' },
  { cmd: 'south', expectRoom: 'typewriter_keys' },
  { cmd: 'south', expectRoom: 'textlandia_road' },
  { cmd: 'west', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'south', expectRoom: 'lava_chasms' }, // retreat blocked before rescuing Willy

  // --- Lava Chasms ---
  { cmd: 'lah', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'lah', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'talk', expectRoom: 'lava_chasms' },
  { cmd: 'scream', expectRoom: 'lava_chasms' },
  { cmd: 'lah', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'land_of_creativity' },

  // --- Land of Creativity (Banana Time Loop Climax) ---
  { cmd: 'north', expectRoom: 'land_of_creativity' },
  {
    cmd: 'talk',
    expectRoom: 'apple_swamp',
    checkpoint: (state) => {
      expect(state.activeCharacter).toBe('banana');
      expect(state.stateFlags.derf_creativity_stage).toBe(1);
    },
  },

  // --- Apple Swamp (Banana Bridge loop) ---
  {
    cmd: 'south',
    expectRoom: 'apple_swamp',
    checkpoint: (state) => {
      expect(state.activeCharacter).toBe('banana');
      expect(getAvailableActions(state)).toContain('bridge');
    },
  },
  {
    cmd: 'bridge',
    expectRoom: 'apple_swamp',
    checkpoint: (state) => {
      expect(state.activeCharacter).toBe('fred');
      expect(state.stateFlags.banana_bridge).toBe(true);
      expect(state.stateFlags.derf_creativity_stage).toBe(2);
    },
  },
  { cmd: 'east', expectRoom: 'apple_swamp' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'great_farm' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'south', expectRoom: 'land_of_jumping' },
  { cmd: 'south', expectRoom: 'land_of_jumping' },
  { cmd: 'south', expectRoom: 'land_of_jumping' },
  { cmd: 'scream', expectRoom: 'land_of_jumping' },
  { cmd: 'south', expectRoom: 'scream_collector' },
  { cmd: 'south', expectRoom: 'scream_collector' },
  { cmd: 'south', expectRoom: 'scream_collector' },
  { cmd: 'west', expectRoom: 'scream_collector' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'forgotten_forest' },
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'perception_ocean' },
  { cmd: 'west', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'mountain_of_miserly' },
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'textlandia_road' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'lah', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'lah', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'lah', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'lava_chasms' },
  { cmd: 'north', expectRoom: 'land_of_creativity' },

  // --- Creativity: Search Cages and Reconcile ---
  { cmd: 'west', expectRoom: 'land_of_creativity' },
  { cmd: 'north', expectRoom: 'land_of_creativity' },
  {
    cmd: 'interact',
    expectRoom: 'land_of_creativity',
    checkpoint: (state) => {
      expect(state.stateFlags.cages_inspected).toBe(true);
      expect(state.stateFlags.derf_creativity_stage).toBe(3);
    },
  },
  { cmd: 'south', expectRoom: 'land_of_creativity' },
  { cmd: 'east', expectRoom: 'land_of_creativity' },
  { cmd: 'north', expectRoom: 'land_of_creativity' },
  {
    cmd: 'talk',
    expectRoom: 'land_of_creativity',
    checkpoint: (state) => {
      expect(state.stateFlags.derf_creativity_stage).toBe(4);
      expect(state.stateFlags.chapter_2_completed).toBe(true);
      expect(hasItem(state, 'slipper_key')).toBe(true);
    },
  },
  { cmd: 'south', expectRoom: 'land_of_creativity' },
  { cmd: 'south', expectRoom: 'bridge_of_blah' },
  { cmd: 'east', expectRoom: 'bridge_of_blah' },
  { cmd: 'east', expectRoom: 'shoeboxlandia_street' },
];

const SIDE_ROOM_IDS = [
  'attic_bedroom',
  'attic_corner',
  'shoe_rack',
  'window_sill',
  'neighbors_house',
  'garden_path',
  'forest_clearing',
  'forest_creek',
  'forest_deep',
  'forest_exit',
  'forest_marsh',
  'textlandia_entrance',
];

describe('Story Mode Full Playthrough (Chapters 1 & 2)', () => {
  it('completes Chapters 1 & 2 end-to-end with rich state checkpoints and stays alive throughout', () => {
    let state = initGameState(worldData.freds_house);
    const visitedRooms = new Set([state.room.room_id]);

    for (let i = 0; i < PLAYTHROUGH_STEPS.length; i++) {
      const step = PLAYTHROUGH_STEPS[i];
      const result = processCommand(state, step.cmd, items);
      state = result.state;
      visitedRooms.add(state.room.room_id);

      expect(
        state.room.room_id,
        `Step ${i + 1} ('${step.cmd}') expected room '${step.expectRoom}' but got '${state.room.room_id}' at (${state.playerPosition.x},${state.playerPosition.y})`
      ).toBe(step.expectRoom);

      expect(
        state.playerHP,
        `Step ${i + 1} ('${step.cmd}' in '${state.room.room_id}') player died (HP=${state.playerHP})`
      ).toBeGreaterThan(0);

      if (step.checkpoint) {
        step.checkpoint(state, result);
      }
    }

    // Final end-of-story assertions
    expect(state.room.room_id).toBe('shoeboxlandia_street');
    expect(state.playerHP).toBeGreaterThan(0);
    expect(state.activeCharacter).toBe('fred');
    expect(state.stateFlags.sat_in_chair).toBe(true);
    expect(state.stateFlags.barry_burned).toBe(true);
    expect(state.stateFlags.chapter_1_completed).toBe(true);
    expect(state.stateFlags.derf_stage).toBe(3);
    expect(state.stateFlags.cages_inspected).toBe(true);
    expect(state.stateFlags.derf_creativity_stage).toBe(4);
    expect(state.stateFlags.chapter_2_completed).toBe(true);
    expect(hasItem(state, 'clue_empty_fridge')).toBe(true);
    expect(hasItem(state, 'quest_note')).toBe(true);
    expect(hasItem(state, 'tool_lantern')).toBe(true);
    expect(hasItem(state, 'item_gorilla_hair')).toBe(true);
    expect(hasItem(state, 'item_stethoscope_bell')).toBe(true);
    expect(hasItem(state, 'slipper_key')).toBe(true);
    expect(visitedRooms.size).toBe(31);
  });
});

describe('Side-Room Exploration Coverage', () => {
  it('accounts for every room in worldData not visited by the main playthrough', () => {
    const mainVisited = new Set(['freds_house']);
    for (const step of PLAYTHROUGH_STEPS) {
      mainVisited.add(step.expectRoom);
    }
    const unvisited = Object.keys(worldData).filter(id => !mainVisited.has(id));
    expect(unvisited.sort()).toEqual([...SIDE_ROOM_IDS].sort());
  });

  it('attic_bedroom: look, collectables/interactions, and exits to attic_corner and freds_house', () => {
    let state = initGameState(worldData.attic_bedroom);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Collect pillow at start (2,2)
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_pillow')).toBe(true);

    // Collect photo at (1,1)
    state.playerPosition = { x: 1, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'flavor_photo')).toBe(true);

    // Collect magnifying lens at (3,1)
    state.playerPosition = { x: 3, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_magnifying_lens')).toBe(true);

    // Examine cobweb_closet at (0,3)
    state.playerPosition = { x: 0, y: 3 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('cobwebs'))).toBe(true);

    // Search loose_carpet at (4,3) -> food_potato
    state.playerPosition = { x: 4, y: 3 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Exit north -> attic_corner
    state.playerPosition = { x: 2, y: 1 };
    res = processCommand(state, 'north', items);
    expect(res.state.room.room_id).toBe('attic_corner');

    // Exit east (stairs_down) -> freds_house
    let state2 = initGameState(worldData.attic_bedroom);
    state2.playerPosition = { x: 3, y: 2 };
    res = processCommand(state2, 'east', items);
    expect(res.state.room.room_id).toBe('freds_house');
  });

  it('attic_corner: look, trunk/mothball/floorboard/chest interactions, and exits', () => {
    let state = initGameState(worldData.attic_corner);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Dusty trunk at (0,1)
    state.playerPosition = { x: 0, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('leather shoe trunk'))).toBe(true);

    // Hanging mothball at (4,1)
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('mothball'))).toBe(true);

    // Loose floorboard at (0,3) -> food_potato
    state.playerPosition = { x: 0, y: 3 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Locked jewelry chest at (2,2) -> item_silver_eyelet
    state.playerPosition = { x: 2, y: 2 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_silver_eyelet')).toBe(true);

    // Exit east -> shoe_rack
    state.playerPosition = { x: 3, y: 3 };
    res = processCommand(state, 'east', items);
    expect(res.state.room.room_id).toBe('shoe_rack');

    // Exit south -> attic_bedroom
    let state2 = initGameState(worldData.attic_corner);
    state2.playerPosition = { x: 2, y: 3 };
    res = processCommand(state2, 'south', items);
    expect(res.state.room.room_id).toBe('attic_bedroom');
  });

  it('shoe_rack: look, slipper/flipflop/shoebox/lace interactions, and all 3 exits', () => {
    let state = initGameState(worldData.shoe_rack);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Collect tool_lace at start (2,2)
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'tool_lace')).toBe(true);

    // Examine dusty_slipper at (0,1)
    state.playerPosition = { x: 0, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('velvet slipper'))).toBe(true);

    // Examine old_flipflop at (4,1)
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('flip-flop'))).toBe(true);

    // Search shoebox_corner at (4,4) -> food_potato
    state.playerPosition = { x: 4, y: 4 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Exit west -> attic_corner
    state.playerPosition = { x: 1, y: 3 };
    res = processCommand(state, 'west', items);
    expect(res.state.room.room_id).toBe('attic_corner');

    // Exit east -> window_sill
    let state2 = initGameState(worldData.shoe_rack);
    state2.playerPosition = { x: 3, y: 2 };
    res = processCommand(state2, 'east', items);
    expect(res.state.room.room_id).toBe('window_sill');

    // Exit south -> neighbors_house
    let state3 = initGameState(worldData.shoe_rack);
    state3.playerPosition = { x: 2, y: 3 };
    res = processCommand(state3, 'south', items);
    expect(res.state.room.room_id).toBe('neighbors_house');
  });

  it('window_sill: look, wind/cobweb/brick_crack/pollen interactions, and exits', () => {
    let state = initGameState(worldData.window_sill);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Listen to gusty_wind at (0,1)
    state.playerPosition = { x: 0, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('wind'))).toBe(true);

    // Examine cobweb_corner at (4,1)
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('cobweb'))).toBe(true);

    // Search brick_crack at (4,3) -> food_potato
    state.playerPosition = { x: 4, y: 3 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Collect item_pollen at (2,2)
    state.playerPosition = { x: 2, y: 2 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_pollen')).toBe(true);

    // Exit west -> shoe_rack
    state.playerPosition = { x: 1, y: 2 };
    res = processCommand(state, 'west', items);
    expect(res.state.room.room_id).toBe('shoe_rack');

    // Exit south -> garden_path
    let state2 = initGameState(worldData.window_sill);
    state2.playerPosition = { x: 3, y: 3 };
    res = processCommand(state2, 'south', items);
    expect(res.state.room.room_id).toBe('garden_path');
  });

  it('neighbors_house: look, mirror, lint, Grumpy Boot NPC, dark_corner gating, and exits', () => {
    let state = initGameState(worldData.neighbors_house);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Grimy mirror at (1,1)
    state.playerPosition = { x: 1, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('mirror'))).toBe(true);

    // Lint pile at (3,1) -> item_shiny_lint
    state.playerPosition = { x: 3, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_shiny_lint')).toBe(true);

    // Talk to Grumpy Boot NPC at (3,3) through all 3 stages
    state.playerPosition = { x: 3, y: 3 };
    res = processCommand(state, 'talk', items);
    state = res.state;
    expect(state.npcStages.npc_neighbor).toBe(1);
    res = processCommand(state, 'talk', items);
    state = res.state;
    expect(state.npcStages.npc_neighbor).toBe(2);
    res = processCommand(state, 'talk', items);
    state = res.state;
    expect(state.npcStages.npc_neighbor).toBe(2);
    expect(res.messages.some(m => m.text.includes('south gates'))).toBe(true);

    // Dark corner at (0,3) blocked without corner_illuminated
    state.playerPosition = { x: 1, y: 3 };
    res = processCommand(state, 'west', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 1, y: 3 });

    // Once illuminated, dark_corner can be entered and yields item_ancient_sock
    state.stateFlags.corner_illuminated = true;
    res = processCommand(state, 'west', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 0, y: 3 });
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_ancient_sock')).toBe(true);

    // Exit west -> freds_house
    state.playerPosition = { x: 1, y: 1 };
    res = processCommand(state, 'west', items);
    expect(res.state.room.room_id).toBe('freds_house');

    // Exit north (edge_n) -> shoe_rack
    let state2 = initGameState(worldData.neighbors_house);
    state2.playerPosition = { x: 2, y: 1 };
    res = processCommand(state2, 'north', items);
    expect(res.state.room.room_id).toBe('shoe_rack');

    // Exit east -> garden_path
    let state3 = initGameState(worldData.neighbors_house);
    state3.playerPosition = { x: 3, y: 2 };
    res = processCommand(state3, 'east', items);
    expect(res.state.room.room_id).toBe('garden_path');
  });

  it('garden_path: look, clover/dandelion/overgrown_patch interactions, and exits', () => {
    let state = initGameState(worldData.garden_path);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Swaying clover at (0,1)
    state.playerPosition = { x: 0, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('clover'))).toBe(true);

    // Sprouted dandelion at (4,1)
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('dandelion'))).toBe(true);

    // Overgrown patch at (3,3) -> food_potato
    state.playerPosition = { x: 3, y: 3 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Exit north -> window_sill
    state.playerPosition = { x: 3, y: 1 };
    res = processCommand(state, 'north', items);
    expect(res.state.room.room_id).toBe('window_sill');

    // Exit west -> neighbors_house
    let state2 = initGameState(worldData.garden_path);
    state2.playerPosition = { x: 1, y: 2 };
    res = processCommand(state2, 'west', items);
    expect(res.state.room.room_id).toBe('neighbors_house');
  });

  it('forest_clearing: look, stump/shrub/mushrooms, hidden snake entity, and exits', () => {
    let state = initGameState(worldData.forest_clearing);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);
    expect(state.entities.some(e => e.id === 'clearing_snake_hidden')).toBe(true);

    // Hollow stump at (0,1) -> food_potato
    state.playerPosition = { x: 0, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Butterfly shrub at (4,1)
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('butterflies'))).toBe(true);

    // Glowing mushrooms at (2,2) -> item_mushrooms
    state.playerPosition = { x: 2, y: 2 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_mushrooms')).toBe(true);

    // Exit west -> forest_deep
    state.playerPosition = { x: 1, y: 2 };
    res = processCommand(state, 'west', items);
    expect(res.state.room.room_id).toBe('forest_deep');

    // Exit south -> forest_marsh
    let state2 = initGameState(worldData.forest_clearing);
    state2.playerPosition = { x: 2, y: 3 };
    res = processCommand(state2, 'south', items);
    expect(res.state.room.room_id).toBe('forest_marsh');
  });

  it('forest_creek: look, rubber_well, mossy_stepping_stone, creek tile, hidden snake, and exit', () => {
    let state = initGameState(worldData.forest_creek);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);
    expect(state.entities.some(e => e.id === 'creek_snake_hidden')).toBe(true);

    // Rubber well at (0,1)
    state.playerPosition = { x: 0, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('liquid rubber'))).toBe(true);

    // Mossy stepping stone at (4,3) -> food_potato
    state.playerPosition = { x: 4, y: 3 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Step onto creek tile (2,2) -> describes liquid rubber stream
    state.playerPosition = { x: 2, y: 1 };
    res = processCommand(state, 'south', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 2, y: 2 });
    expect(res.messages.some(m => m.text.includes('liquid rubber'))).toBe(true);

    // Exit east -> forest_thicket
    state.playerPosition = { x: 3, y: 2 };
    res = processCommand(state, 'east', items);
    expect(res.state.room.room_id).toBe('forest_thicket');
  });

  it('forest_deep: look, item_rubber, illuminated dark_corner note, hidden snake, and all 3 exits', () => {
    let state = initGameState(worldData.forest_deep);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);
    expect(state.entities.some(e => e.id === 'deep_snake_hidden')).toBe(true);

    // Collect item_rubber at start (2,2)
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_rubber')).toBe(true);

    // Dark corner at (3,1) is hidden/blocked until corner_illuminated is set
    state.playerPosition = { x: 2, y: 1 };
    res = processCommand(state, 'east', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 2, y: 1 });

    // Illuminate corner -> enter (3,1) and collect quest_note_forest
    state.stateFlags.corner_illuminated = true;
    res = processCommand(state, 'east', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 3, y: 1 });
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'quest_note_forest')).toBe(true);

    // Exit west -> forest_thicket
    state.playerPosition = { x: 1, y: 2 };
    res = processCommand(state, 'west', items);
    expect(res.state.room.room_id).toBe('forest_thicket');

    // Exit east -> forest_clearing
    let state2 = initGameState(worldData.forest_deep);
    state2.playerPosition = { x: 3, y: 2 };
    res = processCommand(state2, 'east', items);
    expect(res.state.room.room_id).toBe('forest_clearing');

    // Exit south -> forest_exit
    let state3 = initGameState(worldData.forest_deep);
    state3.playerPosition = { x: 2, y: 3 };
    res = processCommand(state3, 'south', items);
    expect(res.state.room.room_id).toBe('forest_exit');
  });

  it('forest_exit: look, blocked south barrier, hidden snake, and north/west/east exits', () => {
    let state = initGameState(worldData.forest_exit);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);
    expect(state.entities.some(e => e.id === 'exit_snake_hidden')).toBe(true);

    // South exit is impassable barrier
    state.playerPosition = { x: 2, y: 3 };
    res = processCommand(state, 'south', items);
    state = res.state;
    expect(state.room.room_id).toBe('forest_exit');
    expect(state.playerPosition).toEqual({ x: 2, y: 3 });

    // Exit north -> forest_deep
    state.playerPosition = { x: 2, y: 1 };
    res = processCommand(state, 'north', items);
    expect(res.state.room.room_id).toBe('forest_deep');

    // Exit west -> forest_creek
    let state2 = initGameState(worldData.forest_exit);
    state2.playerPosition = { x: 1, y: 2 };
    res = processCommand(state2, 'west', items);
    expect(res.state.room.room_id).toBe('forest_creek');

    // Exit east -> forest_marsh
    let state3 = initGameState(worldData.forest_exit);
    state3.playerPosition = { x: 3, y: 3 };
    res = processCommand(state3, 'east', items);
    expect(res.state.room.room_id).toBe('forest_marsh');
  });

  it('forest_marsh: look, quicksand/log/vine interactions, hidden snake, and exits', () => {
    let state = initGameState(worldData.forest_marsh);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);
    expect(state.entities.some(e => e.id === 'marsh_snake_hidden')).toBe(true);

    // Sinking quicksand at (4,1)
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(res.messages.some(m => m.text.includes('quicksand'))).toBe(true);

    // Decaying log at (0,2) -> food_potato
    state.playerPosition = { x: 0, y: 2 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'food_potato')).toBe(true);

    // Pulsing vine at (2,2) -> item_vine
    state.playerPosition = { x: 2, y: 2 };
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'item_vine')).toBe(true);

    // Exit north -> forest_clearing
    state.playerPosition = { x: 2, y: 1 };
    res = processCommand(state, 'north', items);
    expect(res.state.room.room_id).toBe('forest_clearing');

    // Exit west -> forest_exit
    let state2 = initGameState(worldData.forest_marsh);
    state2.playerPosition = { x: 1, y: 3 };
    res = processCommand(state2, 'west', items);
    expect(res.state.room.room_id).toBe('forest_exit');
  });

  it('textlandia_entrance: look, Lexicon Sphere lore + shard, floating letters, and portal back to mountain_peak', () => {
    let state = initGameState(worldData.textlandia_entrance);
    let res = processCommand(state, 'look', items);
    expect(res.messages.length).toBeGreaterThan(0);

    // Move east onto lexicon_sphere (2,2) and interact
    res = processCommand(state, 'east', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 2, y: 2 });
    res = processCommand(state, 'interact', items);
    state = res.state;
    expect(hasItem(state, 'quest_lexicon_shard')).toBe(true);

    // Step north onto floating_letters (2,1)
    res = processCommand(state, 'north', items);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 2, y: 1 });

    // Walk back and exit west through portal_of_misery -> mountain_peak
    res = processCommand(state, 'south', items);
    state = res.state;
    res = processCommand(state, 'west', items);
    state = res.state;
    res = processCommand(state, 'west', items);
    state = res.state;
    expect(state.room.room_id).toBe('mountain_peak');
    expect(state.playerPosition).toEqual({ x: 3, y: 2 });
  });
});

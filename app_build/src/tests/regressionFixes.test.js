import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, it, expect } from 'vitest';
import { initGameState, processCommand, getAvailableActions } from '../engine/roomEngine.js';
import { CONQUEST_REWARDS } from '../engine/gameRules.js';
import { BGM_THEME_MAPS } from '../utils/audioManager.js';
import { worldData } from '../data/worldData.js';
import staticItems from '../data/items.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readRawRoomJson(roomId) {
  const filePath = path.resolve(__dirname, `../data/${roomId}.json`);
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

describe('Regression Fixes: Audio & World Balance', () => {
  it('maps all BGM themes correctly in BGM_THEME_MAPS', () => {
    expect(BGM_THEME_MAPS.home).toBe('home');
    expect(BGM_THEME_MAPS.desert).toBe('desert');
    expect(BGM_THEME_MAPS.mountain).toBe('mountain');
    expect(BGM_THEME_MAPS.forest).toBe('forest');
    expect(BGM_THEME_MAPS.factory).toBe('factory');
    expect(BGM_THEME_MAPS.adventure).toBe('adventure');
  });

  it('v1.5.1+: Scary Scrapyard exit_west retreats to noodle_factory without softlock and Cutlery Monster is balanced (HP=6, dmg=1)', () => {
    const scrapyard = worldData.scary_scrapyard;

    expect(scrapyard.tiles.exit_west).toBeDefined();
    expect(scrapyard.tiles.exit_west.passable).toBe(true);
    expect(scrapyard.tiles.exit_west.targetRoomId).toBe('noodle_factory');
    // Intentionally NOT gated by magnifying glass so players cannot softlock
    expect(scrapyard.tiles.exit_west.conditions).toBeUndefined();

    // Runtime check: player without Magnifying Glass can retreat west into noodle_factory
    let state = initGameState(scrapyard);
    expect(state.playerPosition).toEqual({ x: 1, y: 2 });
    const result = processCommand(state, 'west', staticItems);
    expect(result.state.room.room_id).toBe('noodle_factory');

    // Cutlery Monster rebalanced stats
    const cutleryMonster = scrapyard.entities.find(e => e.id === 'cutlery_monster');
    expect(cutleryMonster).toBeDefined();
    expect(cutleryMonster.hp).toBe(6);
    expect(cutleryMonster.damage).toBe(1);
  });

  it('Great Farm has exactly one golden_potato tile containing food_ultra_potato', () => {
    const farm = worldData.great_farm;
    let goldenPotatoCount = 0;
    for (const row of farm.grid) {
      for (const cell of row) {
        if (cell === 'golden_potato') goldenPotatoCount++;
      }
    }

    expect(goldenPotatoCount).toBe(1);
    expect(farm.tiles.golden_potato).toBeDefined();
    expect(farm.tiles.golden_potato.item).toBeDefined();
    expect(farm.tiles.golden_potato.item.itemId).toBe('food_ultra_potato');
  });

  it('all CONQUEST_REWARDS required items exist somewhere in worldData or items registry', () => {
    const availableItemIdsOrNames = new Set();

    for (const roomId in worldData) {
      const room = worldData[roomId];
      if (!room.tiles) continue;

      for (const tileKey in room.tiles) {
        const tile = room.tiles[tileKey];

        if (tile.item) {
          if (tile.item.itemId) availableItemIdsOrNames.add(tile.item.itemId);
          if (tile.item.name) availableItemIdsOrNames.add(tile.item.name);
          if (tile.item.contains) {
            if (tile.item.contains.itemId) availableItemIdsOrNames.add(tile.item.contains.itemId);
            if (tile.item.contains.name) availableItemIdsOrNames.add(tile.item.contains.name);
          }
        }

        if (tile.npc?.dialogue) {
          for (const stage of tile.npc.dialogue) {
            if (stage.givesItem) {
              if (stage.givesItem.itemId) availableItemIdsOrNames.add(stage.givesItem.itemId);
              if (stage.givesItem.name) availableItemIdsOrNames.add(stage.givesItem.name);
            }
            if (stage.onComplete?.action === 'give_item' && stage.onComplete.itemId) {
              availableItemIdsOrNames.add(stage.onComplete.itemId);
            }
          }
        }

        if (tile.enemy?.loot) {
          availableItemIdsOrNames.add(tile.enemy.loot);
        }
      }

      if (room.entities) {
        for (const entity of room.entities) {
          if (entity.loot) availableItemIdsOrNames.add(entity.loot);
        }
      }
    }

    const allAvailableNames = new Set();
    availableItemIdsOrNames.forEach(idOrName => {
      allAvailableNames.add(idOrName.toLowerCase());
      if (staticItems[idOrName]) {
        allAvailableNames.add(staticItems[idOrName].name.toLowerCase());
      }
    });

    for (const conquest of CONQUEST_REWARDS) {
      conquest.requiredItems.forEach((reqId, index) => {
        const reqName = conquest.requiredItemNames ? conquest.requiredItemNames[index] : null;
        const hasId = allAvailableNames.has(reqId.toLowerCase());
        const hasName = reqName ? allAvailableNames.has(reqName.toLowerCase()) : false;
        expect(
          hasId || hasName,
          `Conquest item '${reqId}' (${reqName || 'no name'}) for '${conquest.name}' missing from worldData`
        ).toBe(true);
      });
    }
  });
});

describe('Regression Fixes: Barry Boss Dialogue & Magical Pasta Auto-Revive', () => {
  it('Barry Chair Dialogue Sequence (Sit-First branch + Magnifying Glass burn)', () => {
    let state = initGameState(worldData.mountain_base);

    // Sit in Cursed Chair at (1,3) first
    state.playerPosition = { x: 1, y: 3 };
    let result = processCommand(state, 'interact', staticItems);
    state = result.state;
    expect(state.stateFlags.sat_in_chair).toBe(true);

    // Move onto Barry (2,2) and talk
    state.playerPosition = { x: 2, y: 2 };

    // Talk 1 -> plays Stage 0 (tracker advances to 1)
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBe(1);

    // Talk 2 -> plays Stage 1 (tracker advances to 2)
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBe(2);

    // Talk 3 -> since sat_in_chair is true, Stage 2 skips and plays Stage 3 (tracker becomes 4)
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBe(4);

    // Use Magnifying Glass to burn Barry
    state.inventory.push({
      itemId: 'tool_magnifying_glass',
      name: 'Magnifying Glass',
      type: 'tool',
      onUse: staticItems.tool_magnifying_glass.onUse,
    });
    result = processCommand(state, 'use Magnifying Glass', staticItems);
    state = result.state;
    expect(state.stateFlags.barry_burned).toBe(true);

    // Final talk melts Barry and marks him defeated
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    // Stage 4 -> Stage 5 sets barry_defeated
    if (!state.stateFlags.barry_defeated) {
      result = processCommand(state, 'talk', staticItems);
      state = result.state;
    }
    expect(state.stateFlags.barry_defeated).toBe(true);
  });

  it('Barry Chair Dialogue Sequence (Talk-First branch)', () => {
    let state = initGameState(worldData.mountain_base);
    state.playerPosition = { x: 2, y: 2 };

    // Talk 1 (Stage 0 -> 1)
    let result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBe(1);

    // Talk 2 (Stage 1 -> 2)
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBe(2);

    // Talk 3 (Stage 2 - zaps player because sat_in_chair is false)
    const preHP = state.playerHP;
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.playerHP).toBeLessThan(preHP);
    expect(state.npcStages.npc_barry).toBe(3);

    // Talk 4 (still not sat in chair -> stays at tracker stage 3)
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBe(3);

    // Sit in chair
    state.playerPosition = { x: 1, y: 3 };
    result = processCommand(state, 'interact', staticItems);
    state = result.state;
    expect(state.stateFlags.sat_in_chair).toBe(true);

    // Talk again -> advances past stage 3
    state.playerPosition = { x: 2, y: 2 };
    result = processCommand(state, 'talk', staticItems);
    state = result.state;
    expect(state.npcStages.npc_barry).toBeGreaterThan(3);
  });

  it('Magical Pasta auto-revives player to max HP (10) and consumes itself on fatal damage', () => {
    let state = initGameState(worldData.mountain_base);
    state.playerHP = 1;
    state.inventory.push({ itemId: 'magical_pasta', name: 'Magical Pasta' });
    state.playerPosition = { x: 2, y: 2 };
    state.npcStages.npc_barry = 2; // Stage 2 deals 2 damage (lethal at 1 HP)

    const result = processCommand(state, 'talk', staticItems);
    state = result.state;

    expect(state.playerHP).toBe(10);
    expect(state.inventory.some(item => item.itemId === 'magical_pasta')).toBe(false);
  });
});

describe('Regression Fixes: Recent Bugfixes (v1.5.3 - v1.5.8)', () => {
  it('v1.5.3: getAvailableActions includes "interact" for interactionVerb-only tiles', () => {
    // scrap_magnet in scary_scrapyard has interactionVerb: "REWIRE" with no item or onInteract
    const scrapyardState = initGameState(worldData.scary_scrapyard);
    scrapyardState.playerPosition = { x: 3, y: 1 }; // scrap_magnet
    expect(worldData.scary_scrapyard.tiles.scrap_magnet.item).toBeUndefined();
    expect(worldData.scary_scrapyard.tiles.scrap_magnet.onInteract).toBeUndefined();
    expect(worldData.scary_scrapyard.tiles.scrap_magnet.interactionVerb).toBe('REWIRE');
    expect(getAvailableActions(scrapyardState)).toContain('interact');

    // broken_generator in hidden_hideout also relies purely on interactionVerb
    const hideoutState = initGameState(worldData.hidden_hideout);
    hideoutState.playerPosition = { x: 0, y: 3 }; // broken_generator
    expect(worldData.hidden_hideout.tiles.broken_generator.item).toBeUndefined();
    expect(worldData.hidden_hideout.tiles.broken_generator.onInteract).toBeUndefined();
    expect(worldData.hidden_hideout.tiles.broken_generator.interactionVerb).toBe('REWIRE');
    expect(getAvailableActions(hideoutState)).toContain('interact');
  });

  it('v1.5.5: apple_swamp east bank cannot bypass the banana bridge before laying the bridge', () => {
    // Verify raw JSON data has swamp_wall closing east bank tiles (x=4, y=1 and x=4, y=3)
    const rawAppleSwamp = readRawRoomJson('apple_swamp');
    expect(rawAppleSwamp.grid[1][4]).toBe('swamp_wall');
    expect(rawAppleSwamp.grid[3][4]).toBe('swamp_wall');
    expect(rawAppleSwamp.tiles.swamp_wall.passable).toBe(false);

    // Runtime check: cannot cross banana_bridge or enter exit_east before setting banana_bridge flag
    let state = initGameState(worldData.apple_swamp);
    expect(state.stateFlags.banana_bridge).toBe(false);

    // Attempt stepping onto banana_bridge (2,2) from future_banana (2,1)
    state.playerPosition = { x: 2, y: 1 };
    let res = processCommand(state, 'south', staticItems);
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 2, y: 1 });
    expect(res.messages.some(m => m.type === 'warning')).toBe(true);

    // Attempt entering exit_east (4,2) from the east bank (4,1) without laying the bridge
    state.playerPosition = { x: 4, y: 1 };
    res = processCommand(state, 'south', staticItems);
    state = res.state;
    expect(state.room.room_id).toBe('apple_swamp');
    expect(state.playerPosition).toEqual({ x: 4, y: 1 });
    expect(res.messages.some(m => m.type === 'warning')).toBe(true);

    // After talking to Future Banana twice, banana_bridge flag is set and east exit opens
    state.playerPosition = { x: 2, y: 1 };
    res = processCommand(state, 'talk', staticItems);
    state = res.state;
    res = processCommand(state, 'talk', staticItems);
    state = res.state;
    expect(state.stateFlags.banana_bridge).toBe(true);

    res = processCommand(state, 'south', staticItems); // (2,2)
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 2, y: 2 });
    res = processCommand(state, 'east', staticItems); // (3,2)
    state = res.state;
    expect(state.playerPosition).toEqual({ x: 3, y: 2 });
    res = processCommand(state, 'east', staticItems); // exit_east -> great_farm
    state = res.state;
    expect(state.room.room_id).toBe('great_farm');
  });

  it('v1.5.6: mountain_peak east portal connects to textlandia_entrance and returns cleanly', () => {
    const peak = worldData.mountain_peak;
    expect(peak.tiles.exit_east.passable).toBe(true);
    expect(peak.tiles.exit_east.targetRoomId).toBe('textlandia_entrance');

    let state = initGameState(peak);
    state.playerPosition = { x: 3, y: 2 };
    let res = processCommand(state, 'east', staticItems);
    state = res.state;
    expect(state.room.room_id).toBe('textlandia_entrance');
    expect(state.playerPosition).toEqual({ x: 1, y: 2 });

    // Return west through portal_of_misery
    res = processCommand(state, 'west', staticItems);
    state = res.state;
    expect(state.room.room_id).toBe('mountain_peak');
    expect(state.playerPosition).toEqual({ x: 3, y: 2 });
  });

  it('v1.5.7: defeated Shadow Stalker 2 does NOT respawn or emit ghost pursuit messages on room transitions', () => {
    let state = initGameState(worldData.freds_house);
    state.playerPosition = { x: 2, y: 3 };
    state.stateFlags = {
      ...state.stateFlags,
      shadow_stalker_following_2: true,
      shadow_stalker_2_defeated: true,
    };

    const res = processCommand(state, 'south', staticItems);
    expect(res.state.room.room_id).toBe('shoeboxlandia_street');
    expect(res.state.entities.some(e => e.id === 'shadow_stalker_2')).toBe(false);
    expect(res.messages.some(m => m.text.includes('Shadow Stalker'))).toBe(false);
  });

  it('v1.5.7: defeated Shadow Stalker 1 does NOT respawn or emit ghost pursuit messages on room transitions', () => {
    let state = initGameState(worldData.freds_house);
    state.playerPosition = { x: 2, y: 3 };
    state.stateFlags = {
      ...state.stateFlags,
      shadow_stalker_following: true,
      shadow_stalker_defeated: true,
    };

    const res = processCommand(state, 'south', staticItems);
    expect(res.state.room.room_id).toBe('shoeboxlandia_street');
    expect(res.state.entities.some(e => e.id === 'shadow_stalker')).toBe(false);
    expect(res.messages.some(m => m.text.includes('Shadow Stalker'))).toBe(false);
  });

  it('v1.5.8: active Shadow Stalker 2 alone emits generic pursuit message (not "second")', () => {
    // Case A: Stalker 1 never triggered
    let stateA = initGameState(worldData.freds_house);
    stateA.playerPosition = { x: 2, y: 3 };
    stateA.stateFlags = {
      ...stateA.stateFlags,
      shadow_stalker_following_2: true,
      shadow_stalker_2_defeated: false,
    };

    const resA = processCommand(stateA, 'south', staticItems);
    expect(resA.state.room.room_id).toBe('shoeboxlandia_street');
    expect(resA.state.entities.some(e => e.id === 'shadow_stalker_2')).toBe(true);
    expect(resA.messages.some(m => m.text.includes('The Shadow Stalker has followed you into this room!'))).toBe(true);
    expect(resA.messages.some(m => m.text.includes('A second Shadow Stalker'))).toBe(false);

    // Case B: Stalker 1 was triggered but already defeated
    let stateB = initGameState(worldData.freds_house);
    stateB.playerPosition = { x: 2, y: 3 };
    stateB.stateFlags = {
      ...stateB.stateFlags,
      shadow_stalker_following: true,
      shadow_stalker_defeated: true,
      shadow_stalker_following_2: true,
      shadow_stalker_2_defeated: false,
    };

    const resB = processCommand(stateB, 'south', staticItems);
    expect(resB.state.entities.some(e => e.id === 'shadow_stalker')).toBe(false);
    expect(resB.state.entities.some(e => e.id === 'shadow_stalker_2')).toBe(true);
    expect(resB.messages.some(m => m.text.includes('The Shadow Stalker has followed you into this room!'))).toBe(true);
    expect(resB.messages.some(m => m.text.includes('A second Shadow Stalker'))).toBe(false);
  });

  it('v1.5.8: both Shadow Stalker 1 and 2 active emits "A second Shadow Stalker" pursuit message', () => {
    let state = initGameState(worldData.freds_house);
    state.playerPosition = { x: 2, y: 3 };
    state.stateFlags = {
      ...state.stateFlags,
      shadow_stalker_following: true,
      shadow_stalker_defeated: false,
      shadow_stalker_following_2: true,
      shadow_stalker_2_defeated: false,
    };

    const res = processCommand(state, 'south', staticItems);
    expect(res.state.room.room_id).toBe('shoeboxlandia_street');
    expect(res.state.entities.some(e => e.id === 'shadow_stalker')).toBe(true);
    expect(res.state.entities.some(e => e.id === 'shadow_stalker_2')).toBe(true);
    expect(res.messages.some(m => m.text.includes('The Shadow Stalker has followed you into this room!'))).toBe(true);
    expect(res.messages.some(m => m.text.includes('A second Shadow Stalker has pursued you into this room!'))).toBe(true);
  });
});

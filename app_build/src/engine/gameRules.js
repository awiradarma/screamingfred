/**
 * gameRules.js
 * Pure-function game rules extracted from the Zustand store so they can be
 * unit-tested deterministically without browser/Firebase/audio dependencies.
 */

export const CONQUEST_REWARDS = [
  {
    id: "detective_intuition",
    name: "Detective's Intuition",
    requiredItems: ["clue_empty_fridge", "flavor_photo", "quest_note"],
    requiredItemNames: ["Empty Fridge Clue", "Old Photo", "Freddista's Note"],
    rewardMessage: "You piece together the clues! The Empty Fridge, the Old Photo, and Freddista's Note all point to one thing... wait, actually it just points to the fact you are a great detective! You learned Detective's Intuition! (Reveals hidden items)",
    ability: { id: "detectives_intuition", name: "Detective's Intuition", description: "Automatically reveals hidden things in dark corners without needing a light.", type: "passive", icon: "🕵️‍♂️" }
  },
  {
    id: "master_tinkerer",
    name: "Master Tinkerer",
    requiredItems: ["flavor_signpost", "quest_strong_shoelace", "item_silver_eyelet"],
    requiredItemNames: ["Signpost Info", "Strong Shoelace", "Silver Eyelet"],
    rewardMessage: "You've gathered a signpost, a shoelace, and an eyelet. You realize you can build almost anything with this junk! You learned Master Tinkerer! (Passive)",
    ability: { id: "master_tinkerer", name: "Master Tinkerer", description: "Expertise in repurposing junk. Allows interacting with complex machinery and stuck hatches.", type: "passive", icon: "🔧" }
  },
  {
    id: "natures_bounty",
    name: "Nature's Bounty",
    requiredItems: ["item_berries", "item_pollen", "item_pillow"],
    requiredItemNames: ["Rubber Berries", "Yellow Pollen", "Soft Pillow"],
    rewardMessage: "Berries, pollen, and a cotton ball pillow. You've spent so much time in the wild you've developed a sixth sense for terrain! You learned Nature's Bounty! (Reveals room layout on map)",
    ability: { id: "natures_bounty_vision", name: "Nature's Bounty", description: "Your naturalist instincts allow you to perceive the full layout of any room at a glance.", type: "passive", icon: "🗺️" }
  },
  {
    id: "bio_synthesizer",
    name: "Bio-Synthesizer",
    requiredItems: ["item_rubber", "item_mushrooms", "item_vine"],
    requiredItemNames: ["Rubber Piece", "Glowing Mushrooms", "Pulsing Vine"],
    rewardMessage: "A rubber piece, glowing mushrooms, and a pulsing vine... You fuse them together into a strange, living patch! You learned Bio-Synthesizer! (Passive)",
    ability: { id: "bio_synthesizer", name: "Bio-Synthesizer", description: "Your deep connection to weird ecology makes you slightly more resilient.", type: "passive", icon: "🌱" }
  },
  {
    id: "culinary_alchemist",
    name: "Culinary Alchemist",
    requiredItems: ["spicy_noodles", "suitable_potato", "item_forest_spud"],
    requiredItemNames: ["Spicy Noodles", "Suitable Potato", "Forest Spud"],
    rewardMessage: "A balanced meal of factory spice, farm starch, and forest goodness! You feel incredibly grounded. You learned Stable Footing! (Prevents unintended launches)",
    ability: { id: "stable_footing", name: "Stable Footing", description: "Your incredible balance allows you to walk safely on jiggly jelly surfaces.", type: "passive", icon: "👞" }
  },
  {
    id: "optical_overload",
    name: "Optical Overload",
    requiredItems: ["item_magnifying_lens", "item_shiny_reflector"],
    requiredItemNames: ["Magnifying Lens", "Shiny Reflector"],
    rewardMessage: "Between the magnifying lens and the shiny reflector, your vision is enhanced beyond normal shoe capabilities! You learned Thermal Sight! (Passive)",
    ability: { id: "thermal_sight", name: "Thermal Sight", description: "Advanced infrared vision. Reveals life forms (NPCs/Enemies) and machinery through darkness and fog.", type: "passive", icon: "👁️" }
  },
  {
    id: "expectation_resonance",
    name: "Expectant Grace",
    requiredItems: ["item_gorilla_hair", "item_stethoscope_bell", "item_obsidian_shard"],
    requiredItemNames: ["Gorilla Hair", "Stethoscope Bell", "Obsidian Shard"],
    rewardMessage: "You combine the Gorilla Hair, the Stethoscope Bell, and the Obsidian Shard. The starchy resonance hums around your sole! You learned Expectant Float! (Prevents falling/sliding in chasms)",
    ability: { id: "expectant_float", name: "Expectant Float", description: "Float gracefully over hazards. Immune to sliding, falling, or acid pits.", type: "passive", icon: "🎈" }
  }
];

export const TURN_TAKING_ACTIONS = [
  'move', 'use', 'attack', 'scream', 'interact', 'talk',
  'north', 'south', 'east', 'west', 'n', 's', 'e', 'w'
];

/**
 * Checks if player has fallen (HP <= 0) while holding Magical Pasta, and if so,
 * consumes one Magical Pasta and restores HP to maxHP.
 */
export function applyAutoRevive(state) {
  if (!state || state.playerHP > 0) {
    return { state, messages: [], revived: false };
  }

  const inventory = [...(state.inventory || [])];
  const pastaIdx = inventory.findIndex(
    item => item.itemId === 'magical_pasta' || item.name === 'Magical Pasta'
  );

  if (pastaIdx === -1) {
    return { state, messages: [], revived: false };
  }

  inventory.splice(pastaIdx, 1);
  const newState = {
    ...state,
    inventory,
    playerHP: state.maxHP || 10,
  };

  return {
    state: newState,
    revived: true,
    messages: [{
      text: "🔊 Space-time warps! The Magical Pasta in your inventory glows with a warm, starchy light! You are revived from the brink of defeat and your health is fully restored!",
      type: "loot"
    }],
  };
}

/**
 * Evaluates all Conquest Reward item sets against the player's inventory.
 * Any completed conquest consumes its required items and grants the passive ability.
 */
export function applyConquestRewards(state, conquests = CONQUEST_REWARDS) {
  if (!state) return { state, messages: [], unlocked: [] };

  const finalInventory = [...(state.inventory || [])];
  const finalAbilities = [...(state.abilities || [])];
  const messages = [];
  const unlocked = [];

  for (const conquest of conquests) {
    if (finalAbilities.some(a => a.id === conquest.ability.id)) {
      continue;
    }

    const matchesItem = (item, reqId, reqName) =>
      item.itemId === reqId ||
      item.name === reqId ||
      (reqName && item.name === reqName) ||
      (reqName && typeof item.name === 'string' && item.name.includes(reqName));

    const hasAllItems = conquest.requiredItems.every((reqId, index) => {
      const reqName = conquest.requiredItemNames ? conquest.requiredItemNames[index] : null;
      return finalInventory.some(item => matchesItem(item, reqId, reqName));
    });

    if (hasAllItems) {
      messages.push({ text: `🎉 CONQUEST COMPLETE: ${conquest.name} 🎉`, type: 'system' });
      messages.push({ text: conquest.rewardMessage, type: 'loot' });
      finalAbilities.push(conquest.ability);
      unlocked.push(conquest.ability.id);

      conquest.requiredItems.forEach((reqId, index) => {
        const reqName = conquest.requiredItemNames ? conquest.requiredItemNames[index] : null;
        const idx = finalInventory.findIndex(item => matchesItem(item, reqId, reqName));
        if (idx > -1) finalInventory.splice(idx, 1);
      });
    }
  }

  return {
    state: {
      ...state,
      inventory: finalInventory,
      abilities: finalAbilities,
    },
    messages,
    unlocked,
  };
}

/**
 * Applies per-turn active status effects (e.g., reduce_max_hp) and decrements durations.
 */
export function tickActiveEffects(state, rawInput, now = Date.now()) {
  if (!state) return { state, messages: [] };

  const action = (rawInput || '').toLowerCase().trim().split(/\s+/)[0];
  const activeEffects = state.activeEffects || [];
  if (!TURN_TAKING_ACTIONS.includes(action) || activeEffects.length === 0) {
    return { state, messages: [] };
  }

  let maxHP = state.maxHP || 10;
  let playerHP = state.playerHP;
  const remainingEffects = [];
  const messages = [];

  for (const originalEffect of activeEffects) {
    const effect = { ...originalEffect };

    if (effect.type === 'reduce_max_hp') {
      const reduction = effect.value || 1;
      maxHP = Math.max(1, maxHP - reduction);
      playerHP = Math.min(playerHP, maxHP);
      messages.push({
        text: `⚡ Energy Drain saps your vitality! Max HP reduced to ${maxHP}!`,
        type: 'danger',
        timestamp: now,
      });
    }

    effect.duration -= 1;
    if (effect.duration > 0) {
      remainingEffects.push(effect);
    } else {
      messages.push({
        text: `The effect of ${effect.name} has worn off.`,
        type: 'system',
        timestamp: now,
      });
    }
  }

  return {
    state: {
      ...state,
      maxHP,
      playerHP,
      activeEffects: remainingEffects,
    },
    messages,
  };
}

/**
 * Executes a single shop trade against the player's game state.
 */
export function executeShopTrade(gameState, trade, itemRegistry = {}) {
  if (!gameState || !trade) {
    return { success: false, state: gameState, messages: [] };
  }

  const requiredItem = trade.give.itemId;
  const requiredCount = trade.give.count;
  const playerInventory = [...(gameState.inventory || [])];
  const matchingItems = playerInventory.filter(
    item => item.itemId === requiredItem || item.name === trade.give.name
  );

  if (matchingItems.length < requiredCount) {
    return {
      success: false,
      state: gameState,
      messages: [{
        text: `Cannot trade: You do not have enough ${trade.give.name}. Required: ${requiredCount}, Have: ${matchingItems.length}`,
        type: 'warning',
      }],
    };
  }

  if (trade.maxTrades === 1) {
    const key = `trade_completed_${trade.id}`;
    if (gameState.stateFlags?.[key]) {
      return {
        success: false,
        state: gameState,
        messages: [{
          text: `Cannot trade: You have already completed this unique trade!`,
          type: 'warning',
        }],
      };
    }
  }

  let deducted = 0;
  const updatedInventory = [];
  for (const item of playerInventory) {
    if (deducted < requiredCount && (item.itemId === requiredItem || item.name === trade.give.name)) {
      deducted++;
    } else {
      updatedInventory.push(item);
    }
  }

  const newState = {
    ...gameState,
    inventory: updatedInventory,
    stateFlags: {
      ...(gameState.stateFlags || {}),
    },
  };

  if (trade.maxTrades === 1) {
    newState.stateFlags[`trade_completed_${trade.id}`] = true;
  }

  const messages = [];
  const reward = trade.receive;
  if (reward.type === 'item') {
    const template = itemRegistry[reward.itemId] || { name: reward.name, type: 'resource' };
    const newItem = { ...template, itemId: reward.itemId, type: template.type || 'resource' };
    newState.inventory.push(newItem);
    messages.push({
      text: `🤝 Traded ${requiredCount}x ${trade.give.name} for ${reward.count}x ${reward.name}!`,
      type: 'loot',
    });
  } else if (reward.type === 'max_hp') {
    newState.maxHP = (newState.maxHP || 10) + reward.value;
    newState.playerHP = (newState.playerHP || 10) + reward.value;
    messages.push({
      text: `🤝 Traded ${requiredCount}x ${trade.give.name}! Your Max HP increased permanently by ${reward.value}! (Max HP is now ${newState.maxHP})`,
      type: 'loot',
    });
  } else if (reward.type === 'ability') {
    newState.abilities = [...(newState.abilities || []), reward.ability];
    messages.push({
      text: `🤝 Traded ${requiredCount}x ${trade.give.name}! You learned a new passive ability: ${reward.ability.icon} ${reward.ability.name}!`,
      type: 'loot',
    });
  }

  return { success: true, state: newState, messages };
}

/**
 * Calculates Adventure Mode end-of-run XP payouts, unused packed-item refunds,
 * run history summary, and updated player profile.
 */
export function calculateAdventureRunRewards(
  gameState,
  playerProfile,
  outcome,
  { now = Date.now(), isoTimestamp = new Date(now).toISOString(), seed = Math.floor(Math.random() * 1000000) } = {}
) {
  const stateFlags = gameState.stateFlags || {};
  const enemiesDefeated = Object.keys(stateFlags).filter(
    key => key.endsWith('_defeated') && stateFlags[key] === true
  ).length;

  const refundPool = gameState.startingItemsRefundPool || [];
  const currentInventory = [...(gameState.inventory || [])];
  const updatedStartingItemsPool = { ...(playerProfile.startingItemsPool || {}) };
  let refundedCount = 0;

  refundPool.forEach(itemId => {
    const idx = currentInventory.findIndex(item => item.itemId === itemId);
    if (idx > -1) {
      updatedStartingItemsPool[itemId] = (updatedStartingItemsPool[itemId] || 0) + 1;
      currentInventory.splice(idx, 1);
      refundedCount++;
    }
  });

  const newLootCount = currentInventory.length;
  const finalLootNames = currentInventory.map(item => item.name);

  const baseXP = outcome === 'victory' ? 10 : 3;
  const enemyXP = enemiesDefeated * (outcome === 'victory' ? 2 : 1);
  const lootXP = outcome === 'victory' ? newLootCount * 1 : 0;
  const totalXPGained = baseXP + enemyXP + lootXP;

  const runSummary = {
    runId: `run_${now}`,
    timestamp: isoTimestamp,
    theme: gameState.room?.theme || "Shoebox Forest",
    character: gameState.activeCharacter || "fred",
    outcome,
    expGained: totalXPGained,
    enemiesDefeated,
    turnsTaken: gameState.turnCount || 0,
    finalHP: `${gameState.playerHP}/${gameState.maxHP}`,
    finalInventory: finalLootNames,
    seed,
  };

  const updatedHistory = [runSummary, ...(playerProfile.runHistory || [])].slice(0, 50);
  const updatedProfile = {
    ...playerProfile,
    totalEXP: (playerProfile.totalEXP || 0) + totalXPGained,
    startingItemsPool: updatedStartingItemsPool,
    runHistory: updatedHistory,
  };

  return {
    updatedProfile,
    runSummary,
    refundedCount,
    breakdown: { baseXP, enemyXP, lootXP, totalXPGained },
  };
}

/**
 * Story Mode rooms that automatically record a checkpoint upon arrival.
 */
export const CHECKPOINT_ROOMS = new Set([
  'mountain_base',      // Before Barry the Battery
  'noodle_factory',     // Before Barry ambush -> Scrapyard
  'scary_scrapyard',    // Before Cutlery Monster
  'bridge_of_blah',     // Before Barry & Derf Ch. 1 climax
  'forgotten_forest',   // Before Shadow Stalker 2 & memory fog
  'land_of_creativity', // Before Derf Ch. 2 climax
]);

/**
 * Creates a deep-cloned, Firestore-safe checkpoint snapshot of Story Mode state.
 */
export function createCheckpointSnapshot(state, label = null) {
  if (!state || !state.room || state.generatedWorld) return null;

  return {
    label: label || state.room.room_name || state.room.room_id,
    roomId: state.room.room_id,
    roomCoordinates: state.room.world_coord || '15,15,0',
    playerPosition: { ...state.playerPosition },
    playerHP: state.maxHP || 10,
    maxHP: state.maxHP || 10,
    inventory: (state.inventory || []).map(item => ({ ...item })),
    stateFlags: { ...(state.stateFlags || {}) },
    npcStages: { ...(state.npcStages || {}) },
    discoveredRooms: [...(state.discoveredRooms || [])],
    abilities: (state.abilities || []).map(a => (typeof a === 'object' ? { ...a } : a)),
    activeCharacter: state.activeCharacter || null,
    savedAt: Date.now(),
  };
}

/**
 * Restores a Story Mode gameState from its saved checkpoint snapshot.
 * Restores full HP, clears active debuffs, and resets room entities/enemyHP cleanly.
 */
export function restoreFromCheckpoint(state, resolveRoom) {
  const cp = state?.checkpoint;
  if (!cp) {
    return { restored: false, state, messages: [{ text: 'No checkpoint available to restore.', type: 'warning' }] };
  }

  const room = resolveRoom(cp.roomId, cp.roomCoordinates);
  if (!room) {
    return { restored: false, state, messages: [{ text: 'Could not locate checkpoint room.', type: 'warning' }] };
  }

  const restoredState = {
    ...state,
    room,
    playerPosition: { ...(cp.playerPosition || room.player_start) },
    playerHP: cp.maxHP || 10,
    maxHP: cp.maxHP || 10,
    inventory: (cp.inventory || []).map(item => ({ ...item })),
    stateFlags: { ...(cp.stateFlags || {}) },
    npcStages: { ...(cp.npcStages || {}) },
    enemyHP: {},
    entities: (room.entities || []).map(e => ({ ...e })),
    discoveredRooms: [...(cp.discoveredRooms || state.discoveredRooms || [])],
    abilities: (cp.abilities || []).map(a => (typeof a === 'object' ? { ...a } : a)),
    activeEffects: [],
    activeCharacter: cp.activeCharacter || undefined,
    checkpoint: cp,
  };

  return {
    restored: true,
    state: restoredState,
    messages: [
      { text: `🔄 Restored checkpoint: ${cp.label}! Your HP has been fully restored (${restoredState.playerHP}/${restoredState.maxHP}).`, type: 'system' },
    ],
  };
}

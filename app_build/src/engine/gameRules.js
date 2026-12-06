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
 * Returns the Conquest entry that requires the given item, or null if not part of any Conquest.
 */
export function getConquestForItem(item, conquests = CONQUEST_REWARDS) {
  if (!item) return null;
  for (const conquest of conquests) {
    const matches = conquest.requiredItems.some((reqId, index) => {
      const reqName = conquest.requiredItemNames?.[index];
      return (
        item.itemId === reqId ||
        item.name === reqId ||
        (reqName && item.name === reqName)
      );
    });
    if (matches) return conquest;
  }
  return null;
}

/**
 * Returns a concise 1-line active objective for Story Mode based on player flags, inventory, and room.
 */
export function getActiveObjective(state) {
  if (!state || state.generatedWorld) return '';
  const flags = state.stateFlags || {};
  const inv = state.inventory || [];
  const hasItem = (idOrName) => inv.some(i => i.itemId === idOrName || i.name === idOrName);

  if (flags.story_epilogue_seen) {
    return '🎉 Chapter 2 Complete! Explore freely or try Adventure Mode!';
  }
  if (flags.chapter_2_unlocked) {
    return "Return to Fred's Shoebox (north) and check your Fridge to celebrate!";
  }
  if (flags.chapter_2_completed || hasItem('slipper_key')) {
    return 'Head south from Creativity to the Bridge of Blah and unlock the east gate!';
  }
  if (flags.cages_inspected) {
    return 'Talk to Derf in Land of Creativity to reconcile!';
  }
  if (flags.derf_creativity_stage === 2) {
    return 'Inspect the trapped cages at (1, 1) and (3, 1) in Land of Creativity!';
  }
  if (state.activeCharacter === 'banana') {
    return "Move to the creek gap (2, 2) in Apple Swamp and use 'bridge'!";
  }
  if (flags.chapter_1_completed) {
    if (!flags.forest_cleared && state.room?.room_id === 'forgotten_forest') {
      return 'Step to the center of Forgotten Forest and SCREAM to clear the fog!';
    }
    if (state.room?.room_id === 'lava_chasms') {
      return "Yell 'lah' before stepping onto each obsidian bridge section!";
    }
    if (!flags.derf_creativity_stage && state.room?.room_id === 'land_of_creativity') {
      return 'Talk to Derf in Land of Creativity!';
    }
    return 'Journey through the Unknown Lands toward the Land of Creativity!';
  }
  if (flags.derf_stage === 2) {
    return 'SCREAM with all your heart to save Willy and Freddista!';
  }
  if (flags.derf_stage === 1) {
    return 'TALK to the Crimson Figure on the Bridge of Blah!';
  }
  if (flags.barry_chasm) {
    return 'Cross the Bridge of Blah!';
  }
  if (flags.barry_factory_throw) {
    if (!flags.cutlery_monster_defeated) {
      return 'Defeat or trap the Cutlery Monster in Scary Scrapyard!';
    }
    return 'Cross Apple Swamp & Great Farm east to reach Bridge of Blah!';
  }
  if (flags.barry_defeated) {
    return 'Climb east over the Mountains of Misery to the Noodle Factory!';
  }
  if (flags.microphone_satisfied) {
    return 'Face Barry the Battery east at the Foot of the Mountains!';
  }
  if (flags.willy_joined) {
    return 'Head east into the Electric Desert and impress the Great Mic!';
  }
  if (flags.freddista_joined) {
    if (!flags.corner_illuminated) {
      return 'Use a light source at the Dark Corner (3, 3) on Shoeboxlandia Street!';
    }
    return 'Head east through the Shoeboxlandia crack toward Breakfastopia!';
  }
  if (flags.room_freds_house_tile_item_fridge_opened || hasItem('clue_empty_fridge')) {
    return 'Head south to Shoelace Forest and find Freddista!';
  }
  return "Search your Fridge in Fred's Shoebox to see what happened to your lunch!";
}

/**
 * Returns a contextual, spoiler-light hint for the player's current room and state.
 */
export function getContextualHint(state) {
  if (!state) return 'Explore around you and type LOOK to inspect your surroundings.';

  if (state.generatedWorld) {
    const hasPortalKey = (state.inventory || []).some(i => i.itemId === 'item_portal_key');
    if (hasPortalKey) {
      return "🗝️ You've got the Portal Key! Find the glowing Victory Portal (🌀) to escape with your loot!";
    }
    return '🗝️ Hunt down the Keeper of the Key to grab the Portal Key, then step into the Victory Portal!';
  }

  const roomId = state.room?.room_id;
  const flags = state.stateFlags || {};
  const inv = state.inventory || [];
  const hasItem = (idOrName) => inv.some(i => i.itemId === idOrName || i.name === idOrName);

  if (roomId === 'freds_house') {
    if (flags.chapter_2_completed && !flags.story_epilogue_seen) {
      return '💡 Willy cheers: "You made it home! Step onto your Fridge at (2, 1) and INTERACT to check your lunch!"';
    }
    if (!flags.room_freds_house_tile_item_fridge_opened && !hasItem('clue_empty_fridge')) {
      return '💡 Check the Fridge at (2, 1) and the Chest at (2, 3) before heading south out the door!';
    }
  }

  if (roomId === 'attic_corner' && !flags.room_attic_corner_tile_item_chest_opened) {
    return '💡 Freddista eyes the locked jewelry box at (2, 2): "A sharp SONIC SCREAM right on top of it might pop that lock open!"';
  }

  if (roomId === 'shoeboxlandia_street') {
    if (flags.chapter_2_completed && !flags.story_epilogue_seen) {
      return '💡 Willy points north: "Go inside your Shoebox and check the Fridge to celebrate!"';
    }
    if (!flags.corner_illuminated) {
      return '💡 Willy points at the Dark Corner (3, 3): "Search the Trash Can for a Flashlight (or bring Freddista\'s Old Lantern), then stand next to (3, 3) and USE it!"';
    }
    if (!flags.freddista_joined) {
      return '💡 The eastern crack is lit, but too tight alone! Head south into Shoelace Forest to recruit Freddista.';
    }
  }

  if (roomId === 'microphone_stage' && !flags.microphone_satisfied) {
    return '💡 Stand by the Great Mic at (2, 2), TALK to him, then SCREAM when he asks for a performance — and keep talking until he clears the east path!';
  }

  if (roomId === 'mountain_base' && !flags.barry_defeated) {
    if (flags.barry_burned) {
      return '💡 Willy shouts: "Barry\'s casing is overheating! Step up and TALK to Barry right now!"';
    }
    if (!flags.sat_in_chair) {
      return '💡 Willy whispers: "Barry wants you in that Cursed Chair at (1, 3). INTERACT with it, then TALK to Barry to hear his weak spot!"';
    }
    return '💡 Willy whispers: "Stand next to Barry (2, 2) and USE your Magnifying Glass to focus sunlight on his metal casing!"';
  }

  if (roomId === 'scary_scrapyard' && !flags.cutlery_monster_defeated) {
    return '💡 Willy suggests: "Whack the Cutlery Monster with your Sturdy Stick, blast it with Stare/Scream, or become a Master Tinkerer to rewire the Scrap Magnet at (3, 1)!"';
  }

  if (roomId === 'apple_swamp') {
    if (state.activeCharacter === 'banana') {
      return '💡 Stand on the creek gap at (2, 2) and type BRIDGE (or tap Form Bridge)!';
    }
    if (!flags.banana_bridge) {
      return '💡 Talk to the Future Banana at (2, 1) to cross the sticky expired apple juice!';
    }
  }

  if (roomId === 'bridge_of_blah') {
    if (flags.chapter_2_completed && hasItem('slipper_key')) {
      return '💡 Walk east into the Locked Gate at (4, 2) with your Slipper Key to return to Shoeboxlandia!';
    }
    if (flags.derf_stage === 1) {
      return '💡 TALK to the Crimson Figure suspended above the bridge!';
    }
    if (flags.derf_stage === 2) {
      return '💡 SCREAM with everything you have to bring back Willy and Freddista!';
    }
    if (!flags.barry_chasm) {
      return '💡 Walk up to Barry at (2, 2) and TALK to him!';
    }
  }

  if (roomId === 'land_of_jumping' && flags.is_jumping) {
    return '💡 You\'re bouncing 50 meters high! Stand still and SCREAM or TALK to break the endless jumping loop!';
  }

  if (roomId === 'forgotten_forest' && !flags.forest_cleared) {
    return '💡 Move to the center clearing at (2, 2), TALK to the Memory Fog, and SCREAM to restore your friends\' memories!';
  }

  if (roomId === 'mountain_of_miserly' && !flags.miserly_screamed) {
    return '💡 Talk to the Mountain of Miserly and SCREAM to buy back your shoelace!';
  }

  if (roomId === 'lava_chasms') {
    return '💡 Before stepping onto each obsidian bridge tile, type LAH (or tap Yell Lah) to steady the planks!';
  }

  if (roomId === 'land_of_creativity') {
    if (flags.derf_creativity_stage === 2 && !flags.cages_inspected) {
      return '💡 Willy points to the sides: "Search the trapped cages at (1, 1) or (3, 1) first!"';
    }
    if (flags.cages_inspected && !flags.chapter_2_completed) {
      return '💡 Willy nods gently: "Go TALK to Derf at (2, 1) and speak from the heart to reconcile!"';
    }
    if (!flags.derf_creativity_stage) {
      return '💡 Walk up to Derf at (2, 1) and TALK to him!';
    }
  }

  return `💡 ${getActiveObjective(state)}`;
}

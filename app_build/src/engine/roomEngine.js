/**
 * roomEngine.js
 * Core game logic for the MUD text adventure.
 * Processes commands against room state and returns new state + messages.
 */

import { parseCommand, getHelpText } from './commandParser.js';
import {
  describeRoom, describeTile, describeMovement, describeBlocked,
  describeScream, getNPCDialogue,
  describeAttack, describeEnemyDefeated,
  describeEnemyAttacks, getWelcomeMessage, formatEntityName
} from './textGenerator.js';
import { getRoomData } from '../data/worldData.js';
import { getConquestForItem, getContextualHint } from './gameRules.js';

// Direction vectors for grid movement
const DIR_VECTORS = {
  north: { dx: 0, dy: -1 },
  south: { dx: 0, dy: 1 },
  east:  { dx: 1, dy: 0 },
  west:  { dx: -1, dy: 0 },
};

/**
 * Initialize game state from room data.
 * @param {object} roomData - The TacticalRoom JSON
 * @returns {object} Initial game state
 */
export function initGameState(roomData) {
  return {
    room: roomData,
    playerPosition: { ...roomData.player_start },
    playerHP: 10,
    maxHP: 10,
    inventory: [],
    stateFlags: { ...roomData.state_flags },
    npcStages: {},       // track dialogue stages per NPC
    enemyHP: {},         // track enemy HP overrides
    entities: (roomData.entities || []).map(e => ({ ...e })), // cloned live entities
    turnCount: 0,
  };
}

/**
 * Get the tile type at a position in the room grid.
 */
function getTileAt(room, x, y) {
  if (y < 0 || y >= room.grid.length) return null;
  if (x < 0 || x >= room.grid[y].length) return null;
  return room.grid[y][x];
}

/**
 * Get tile data (definition) for a given tile type.
 */
function getTileData(room, tileType) {
  return room.tiles[tileType] || null;
}

/**
 * Check if a tile is currently visible based on its conditions.
 * Supports visibleIf (requires flag) and hiddenIf (flag hides it).
 * Both support "!" prefix for negation.
 */
export function isTileVisible(tileData, state, purpose = 'interaction') {
  if (!tileData) return true;
  const stateFlags = state.stateFlags || {};
  const hasDetectiveIntuition = state.abilities?.some(a => a.id === "detectives_intuition");
  const hasNaturesBounty = state.abilities?.some(a => a.id === "natures_bounty_vision");
  const hasThermalSight = state.abilities?.some(a => a.id === "thermal_sight");

  // Nature's Bounty allows seeing the layout (map/description) but not interacting with hidden details
  // However, we should NOT reveal NPCs or plot-critical hidden objects that aren't ready yet
  if (purpose !== 'interaction' && hasNaturesBounty) {
    if (tileData.npc && (tileData.visibleIf || tileData.hiddenIf)) {
      // Fall through to normal check for narrative-critical NPCs
    } else {
      return true;
    }
  }


  if (tileData.visibleIf) {
    const flag = tileData.visibleIf;
    const isNegated = flag.startsWith('!');
    const actualFlag = isNegated ? flag.substring(1) : flag;
    
    let flagValue = !!stateFlags[actualFlag];
    // Detective's intuition auto-illuminates dark corners
    if (actualFlag === "corner_illuminated" && hasDetectiveIntuition) flagValue = true;
    
    // Thermal sight reveals machinery and life forms
    if (actualFlag === "machinery_detected" && hasThermalSight) flagValue = true;
    if (actualFlag === "life_form_detected" && hasThermalSight) flagValue = true;
    
    if (isNegated ? flagValue : !flagValue) return false;
  }

  if (tileData.hiddenIf) {
    const flag = tileData.hiddenIf;
    const isNegated = flag.startsWith('!');
    const actualFlag = isNegated ? flag.substring(1) : flag;
    
    let flagValue = !!stateFlags[actualFlag];
    if (actualFlag === "corner_illuminated" && hasDetectiveIntuition) flagValue = true;

    if (isNegated ? !flagValue : flagValue) return false;
  }

  return true;
}

/**
 * Get the current tile type the player is standing on.
 */
function getCurrentTile(state) {
  return state.room.grid[state.playerPosition.y][state.playerPosition.x];
}

/**
 * Returns an array of tile info (type, pos) adjacent to the player.
 */
function getAdjacentTiles(state) {
  const { x, y } = state.playerPosition;
  const adjacent = [];
  const dirs = [
    { x: 0, y: -1 }, // North
    { x: 0, y: 1 },  // South
    { x: -1, y: 0 }, // West
    { x: 1, y: 0 }   // East
  ];

  dirs.forEach(d => {
    const nx = x + d.x;
    const ny = y + d.y;
    if (ny >= 0 && ny < state.room.grid.length && nx >= 0 && nx < state.room.grid[0].length) {
      adjacent.push({
        type: state.room.grid[ny][nx],
        pos: { x: nx, y: ny }
      });
    }
  });

  return adjacent;
}

/**
 * Modify player HP (damage or heal) and handle death messages.
 * @param {object} state - Current game state (modified in-place)
 * @param {number} amount - Positive for heal, negative for damage
 * @param {Array} messages - Message log to push to
 * @returns {number} The actual change in HP
 */
function modifyPlayerHP(state, amount, messages) {
  const oldHP = state.playerHP;
  state.playerHP = Math.max(0, Math.min(state.maxHP, state.playerHP + amount));
  const diff = state.playerHP - oldHP;

  if (state.playerHP <= 0 && oldHP > 0) {
    let charName = "Fred";
    if (state.activeCharacter) {
      charName = state.activeCharacter === 'freddista' ? 'Freddista' : state.activeCharacter === 'willy' ? 'Willy' : 'Fred';
    }
    messages.push({
      text: `💫 Oof! ${charName} has fallen after a tough tumble! Tip: eat potatoes to heal, or grab Magical Pasta from Sal's shop before big fights. Hit Restart to try again!`,
      type: 'danger'
    });
  }
  
  return diff;
}

/**
 * Process a raw input string and return updated state + message array.
 * @param {object} state - Current game state
 * @param {string} rawInput - Player's typed input
 * @param {object} itemRegistry - The cloud-backed item registry
 * @returns {{ state: object, messages: Array<{text: string, type: string}> }}
 */
export function processCommand(state, rawInput, itemRegistry = {}) {
  const command = parseCommand(rawInput);
  const messages = [];
  let newState = { ...state, turnCount: state.turnCount + 1 };
  let result;

  const isDead = state.playerHP <= 0;

  // Meta-commands that are allowed even while dead
  const allowedWhileDead = ['look', 'help', 'inventory', 'empty'];
  if (isDead && !allowedWhileDead.includes(command.action)) {
    messages.push({ text: 'You have fallen and need a quick breather! Use RESTART to begin a fresh adventure.', type: 'danger' });
    return { state, messages };
  }

  // --- ENDLESS JUMPING LOOP INTERCEPTION ---
  if (state.room?.room_id === "land_of_jumping" && state.stateFlags?.is_jumping) {
    if (command.action === "scream" || command.action === "talk") {
      let finalState = { ...state };
      finalState.stateFlags = { ...finalState.stateFlags, is_jumping: false };
      const localMessages = [
        {
          text: "🦍 Fred channels all his starchy imagination! He visualizes his lost pasta flying back home and morphing into a giant, friendly gorilla that cushions his fall!",
          type: "scream"
        },
        {
          text: "The sheer absurdity of the expectation shatters the bouncy loop! Fred plummets down and lands safely on the rubbery floor.",
          type: "narrative"
        }
      ];
      return { state: finalState, messages: localMessages };
    } else if (command.action === "move" || command.action === "interact") {
      const localMessages = [
        {
          text: "🍮 BOING! You are bouncing 50 meters in the air! You cannot move or search! You must expect the unexpectable to break the loop! (Hint: Stand in place and execute the 'scream' or 'talk' command!)",
          type: "warning"
        }
      ];
      return { state, messages: localMessages };
    }
  }

  // --- DERF CLIMAX INTERCEPTIONS ---
  if (state.room?.room_id === "bridge_of_blah") {
    if (state.stateFlags.derf_stage === 1) {
      if (command.action === "talk") {
        let finalState = { ...state };
        finalState.stateFlags = { ...finalState.stateFlags, derf_stage: 2 };
        const localMessages = [
          {
            text: "You stammer, trembling in mid-air: \"I... I don't...\"",
            type: "dialogue",
            speaker: "Fred"
          },
          {
            text: "The figure laughs bitterly. \"Well, I am Derf, your long lost brother! One day while we were in the backyard, a mosquito bit you. You thought I did it! You were so angry at me that you kicked me all the way behind the Mountains of Misery!\"",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "\"Then you drank those amnesia pills and ate that concrete, so you forgot about me entirely! Your foolish mistake made your friend die, and now... say goodbye to Freddista!\"",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "⚡ Before you can even blink, another bolt of lightning strikes Freddista! She vanishes in a puff of smoke. Willy and Freddista are both gone.",
            type: "danger"
          },
          {
            text: "Derf hovers closer, a malicious grin on his face. \"Now, Fred, any last words?\"",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "(Hint: In your sorrow and despair, the only thing you can do is SCREAM! Type 'scream'.)",
            type: "hint"
          }
        ];
        return { state: finalState, messages: localMessages };
      } else {
        const localMessages = [
          { text: "Derf's dark magic suspends you in mid-air! You must TALK to him!", type: "warning" }
        ];
        return { state, messages: localMessages };
      }
    }

    if (state.stateFlags.derf_stage === 2) {
      if (command.action === "scream") {
        let finalState = { ...state };
        finalState.stateFlags = { 
          ...finalState.stateFlags, 
          derf_stage: 3,
          chapter_1_completed: true 
        };
        const localMessages = [
          {
            text: "Fred, filled with overwhelming sorrow, regret, and a desperate hope for his friends' return, opens his mouth and lets out a scream. But this isn't a normal scream—it is a scream of pure love, hoping to continue the days of his childhood!",
            type: "scream"
          },
          {
            text: "🔊 A blinding, pulsing white light emerges from deep within Fred, filling the entire sky and pushing the shadows away!",
            type: "narrative"
          },
          {
            text: "In the warm light, the bread crumbs and syrup rearrange themselves back into Willy the Waffle! Freddista's body slowly fades back into existence! They are alive!",
            type: "loot"
          },
          {
            text: "Derf recoils, shielding his eyes, his voice fading away: \"See you in the land of endless jumping...\" He vanishes in a swirl of dark mist.",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "The light fades, and you gently float back down to the wooden planks. Willy and Freddista look around, rubbing their heads. \"We... we're alive!\" Willy gasps.",
            type: "narrative"
          },
          {
            text: "Willy points to the large metal gate blocking the path to Shoeboxlandia. \"Fred, you should have the key, since you live here.\"",
            type: "dialogue",
            speaker: "Willy"
          },
          {
            text: "You tremble with fear and pat your empty pockets. \"I... I forgot mine at home.\"",
            type: "dialogue",
            speaker: "Fred"
          },
          {
            text: "Willy groans loudly: \"Why?! The only other person who has one, that's not in Shoeboxlandia, must be someone in Creativity!\"",
            type: "dialogue",
            speaker: "Willy"
          },
          {
            text: "Freddista rolls her eyes: \"Oh, brother. What could possibly be in Creativity? Remember, Sue advised us not to go there.\"",
            type: "dialogue",
            speaker: "Freddista"
          },
          {
            text: "\"Well, unless you want to be locked out of Shoeboxlandia, we're taking a detour through the Unknown Lands to get to Creativity!\" grumbles Willy.",
            type: "dialogue",
            speaker: "Willy"
          },
          {
            text: "🎉 CHAPTER 1 COMPLETED! Fred and his companions embark on a detour through the Unknown Lands!",
            type: "loot"
          },
          {
            text: "This is the end of Chapter 1. The adventure will continue in Chapter 2!",
            type: "hint"
          }
        ];
        return { state: finalState, messages: localMessages };
      } else {
        const localMessages = [
          { text: "Derf prepares to finish you! In your sorrow and despair, the only thing you can do is SCREAM!", type: "warning" }
        ];
        return { state, messages: localMessages };
      }
    }
  }

  // --- DERF CHAPTER 2 CLIMAX INTERCEPTIONS (LAND OF CREATIVITY & APPLE SWAMP) ---
  if (state.room?.room_id === "land_of_creativity") {
    const stage = state.stateFlags.derf_creativity_stage || 0;

    if (stage === 0) {
      if (command.action === "talk") {
        let finalState = { ...state };
        finalState.activeCharacter = 'banana';
        finalState.playerPosition = { x: 2, y: 1 };
        finalState.room = getRoomData("apple_swamp");
        finalState.entities = (finalState.room.entities || []).map(e => ({ ...e }));
        finalState.stateFlags = {
          ...finalState.stateFlags,
          derf_creativity_stage: 1
        };

        const localMessages = [
          {
            text: "\"Welcome to Creativity!\" Derf sneers, his tattered crimson cape crackling with dark energy.",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "Willy: \"Not as happy as I expected...\"",
            type: "dialogue",
            speaker: "Willy"
          },
          {
            text: "Derf points a sparking, clawed finger at you: \"Fred! You think you are so clever. But I will curse you to become a banana and travel to the past! Feel the ultimate weight of starchy destiny!\"",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "⚡ A massive temporal vortex of purple lightning opens beneath your sole! Everything spins! The fabric of time and space tears apart!",
            type: "danger"
          },
          {
            text: "🌀 SPACETIME WARPED! You are literally teleported back to the past swamp room!",
            type: "system"
          },
          {
            text: "🍌 You look down and gasp: you have turned into a giant banana! Your status bar reads 'Fred the Banana'. You are trapped in the Apple Swamp!",
            type: "narrative"
          },
          {
            text: "(Hint: Fulfill your destiny! Move south to the creek gap at coordinates 2, 2 and type 'bridge' or 'lay'!)",
            type: "hint"
          }
        ];

        return { state: finalState, messages: localMessages };
      }
    } else if (stage === 2) {
      if (command.action === "talk") {
        const localMessages = [
          {
            text: "\"Still trying to fight me, shoe?\" Derf laughs bitterly. \"Look at these poor objects! They will power my creativity extraction forever! Unless you go inspect their cages and realize the futility of your actions!\"",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "(Hint: You must go search the cages at coordinates 1, 1 or 3, 1 first!)",
            type: "hint"
          }
        ];
        return { state, messages: localMessages };
      }
    } else if (stage === 3 || state.stateFlags.cages_inspected) {
      if (command.action === "talk") {
        let finalState = { ...state };
        finalState.stateFlags = {
          ...finalState.stateFlags,
          chapter_2_completed: true,
          derf_creativity_stage: 4
        };
        // Give slipper_key
        const keyItem = {
          name: "Slipper Key",
          description: "The legendary key to open the gates of Shoeboxlandia, gifted by Derf.",
          type: "quest",
          itemId: "slipper_key"
        };
        finalState.inventory = [...finalState.inventory, keyItem];

        const localMessages = [
          {
            text: "Fred looks Derf directly in his burning red eyes. He doesn't raise a fist, nor does he summon a scream. Instead, he speaks with quiet, starchy sincerity: \"I will always love you brother. I am sorry for kicking you behind the Mountains of Misery.\"",
            type: "dialogue",
            speaker: "Fred"
          },
          {
            text: "Derf freezes. The dark cape stops crackling. His red eyes slowly soften and fade to a warm brown. A soft smile spreads across his heel.",
            type: "narrative"
          },
          {
            text: "\"I... I will always love you too, brother,\" Derf whispers. \"I've been so lonely behind those cold peaks...\"",
            type: "dialogue",
            speaker: "Derf"
          },
          {
            text: "Derf waves his hand. The dark cages shatter, and the trapped kettles and brushes celebrate happily! He hands you the legendary Slipper Key!",
            type: "loot"
          },
          {
            text: "🔑 You received the Slipper Key! Derf opens the glowing teleportation portal south to return you home.",
            type: "system"
          }
        ];

        return { state: finalState, messages: localMessages };
      }
    }
  }

  // --- BANANA BRIDGE IN SWAMP INTERCEPTION ---
  if (state.activeCharacter === 'banana' && state.room?.room_id === 'apple_swamp') {
    const normalizedInput = rawInput.toLowerCase().trim();
    if (command.action === 'bridge' || command.action === 'lay' || normalizedInput === 'bridge' || normalizedInput === 'lay' || normalizedInput === 'form bridge') {
      if (state.playerPosition.x === 2 && state.playerPosition.y === 2) {
        let finalState = { ...state };
        finalState.activeCharacter = 'fred'; // restore shoe!
        finalState.stateFlags = { 
          ...finalState.stateFlags, 
          banana_bridge: true, 
          derf_creativity_stage: 2
        };
        // Teleport to the far side of the swamp {x: 2, y: 2} (walk over the bridge)
        finalState.playerPosition = { x: 2, y: 2 };
        
        const localMessages = [
          {
            text: "🍌 Fred the Banana lays flat on his side across the bubbling expired apple juice gap!",
            type: "scream"
          },
          {
            text: "Suddenly, the past Fred, Willy, and Freddista walk over you to cross! \"That is so disgusting!\" yells past Fred. \"Well, do you see any other way to cross?\" you respond (or rather, think).",
            type: "dialogue",
            speaker: "Fred the Banana"
          },
          {
            text: "✨ Fulfilling your temporal destiny, a sudden temporal snap pulls you back to the present! You transform back into Fred the Shoe on the far bank of the swamp!",
            type: "loot"
          }
        ];
        return { state: finalState, messages: localMessages };
      } else {
        const localMessages = [
          { text: "🍌 You need to stand on the creek gap (coordinates 2, 2) to form a bridge!", type: "warning" }
        ];
        return { state, messages: localMessages };
      }
    }
  }

  // --- BRIDGE OF LAH "LAH" INTERCEPTION ---
  const normalizedInput = rawInput.toLowerCase().trim();
  if (normalizedInput === 'lah' || normalizedInput === 'yell lah' || (command.action === 'scream' && command.target === 'lah') || command.action === 'lah') {
    if (state.room?.room_id === "lava_chasms") {
      let finalState = { ...state };
      finalState.stateFlags = { ...finalState.stateFlags, said_lah: true };
      const localMessages = [
        {
          text: "📢 \"LAAAAAAAH!\" you yell at the top of your starchy lungs!",
          type: "scream"
        },
        {
          text: "The sound resonates off the molten walls of the chasm. The obsidian planks creak, vibrating in harmonic resonance, and solidify into a stable platform!",
          type: "narrative"
        }
      ];
      return { state: finalState, messages: localMessages };
    } else {
      const localMessages = [
        { text: "You yell \"LAH!\" but there is no canyon here to echo back. You feel a bit silly.", type: "system" }
      ];
      return { state, messages: localMessages };
    }
  }

  switch (command.action) {
    case 'empty':
      return { state, messages: [] };

    case 'look':
      result = handleLook(newState, messages);
      break;

    case 'move':
      result = handleMove(newState, command.target, messages);
      break;

    case 'interact':
      result = handleInteract(newState, command.target, messages, itemRegistry);
      break;

    case 'talk':
      result = handleTalk(newState, messages, itemRegistry);
      break;

    case 'scream':
      result = handleScream(newState, messages, itemRegistry);
      break;

    case 'attack':
      result = handleAttack(newState, messages, itemRegistry);
      break;

    case 'stare':
      result = handleStare(newState, command.target, messages, itemRegistry);
      break;

    case 'deduce':
      result = handleDeduce(newState, messages);
      break;

    case 'inventory':
      result = handleInventory(newState, messages);
      break;

    case 'help':
      result = handleHelp(newState, messages);
      break;

    case 'hint':
      messages.push({ text: getContextualHint(newState), type: 'hint' });
      result = { state: newState, messages, turnConsumed: false };
      break;

    case 'use':
      result = handleUse(newState, command.target, messages, itemRegistry);
      break;

    case 'unknown':
    default:
      messages.push({ text: `You mumble "${command.raw}" but nothing happens. Type HELP for commands.`, type: 'system' });
      break;
  }

  if (result) {
    newState = result.state;
    if (result.messages && result.messages !== messages) {
      messages.splice(0, messages.length, ...result.messages);
    }
  }

  const turnTakingActions = ['move', 'use', 'attack', 'scream', 'interact', 'talk'];
  const turnConsumed = result ? result.turnConsumed !== false : false;
  const actedEnemyIds = result?.actedEnemyIds || [];
  if (
    turnTakingActions.includes(command.action) &&
    turnConsumed &&
    !newState.adventureCompleted &&
    newState.playerHP > 0
  ) {
    const entityResult = processLivingEntities(newState, messages, actedEnemyIds);
    newState = entityResult.state;
  }

  // --- CUSTOM SCRIPTED TRANSITIONS ---

  // 1. Noodle Factory Barry Ambush
  if (newState.room?.room_id === "noodle_factory" && 
      newState.stateFlags.room_noodle_factory_tile_noodle_vats_opened && 
      !newState.stateFlags.barry_factory_throw) {
    
    newState.stateFlags.barry_factory_throw = true;
    
    messages.push({
      text: "💥 Suddenly, the noodle factory's grand double doors burst open with a loud CRASH! A familiar figure steps through the rising steam...",
      type: "danger"
    });
    messages.push({
      text: "It is BARRY THE BATTERY! But he is completely deformed now—sparking wildly, smoking, and half-melted from his previous defeat in the desert puddle. His mechanical red eyes glare at you with absolute fury!",
      type: "danger"
    });
    messages.push({
      text: "⚡ Barry crackles: \"YOUR UPRIGHT PERSISTENCE ANNOYS ME!\" He charges forward, sparks flying. Before you, Willy, or Freddista can react, Barry grabs you with his sparking metallic claws and FLINGS you with immense force out of the factory window!",
      type: "danger"
    });
    messages.push({
      text: "🌀 You fly through the air, screaming, and crash hard onto the oil-stained ground of a dark scrapyard. The Magnifying Glass slips from your hands and slides deep into a pile of compressed engines. Willy and Freddista land beside you in a heap.",
      type: "narrative"
    });

    const scrapyardRoom = getRoomData("scary_scrapyard");
    if (scrapyardRoom) {
      newState.room = scrapyardRoom;
      newState.playerPosition = { x: 1, y: 2 };
      newState.entities = (scrapyardRoom.entities || []).map(e => ({ ...e }));
      
      const coordKey = scrapyardRoom.world_coord;
      let newDiscovered = newState.discoveredRooms || [];
      if (coordKey && !newDiscovered.includes(coordKey)) {
        newDiscovered = [...newDiscovered, coordKey];
      }
      newState.discoveredRooms = newDiscovered;
      
      // Remove magnifying glass from inventory (fell in crevice!)
      newState.inventory = newState.inventory.filter(i => i.itemId !== "tool_magnifying_glass" && i.name !== "Magnifying Glass");
      
      messages.push({
        text: describeRoom(scrapyardRoom, newState.stateFlags),
        type: "narrative"
      });
    }
  }

  // 2. Bridge of Blah Derf Climax Stage 1 Trigger
  if (newState.room?.room_id === "bridge_of_blah" && 
      newState.stateFlags.barry_chasm && 
      !newState.stateFlags.derf_stage) {
    
    newState.stateFlags.derf_stage = 1;
    
    messages.push({
      text: "⚡ Suddenly, a violent purple bolt of lightning tears through the sky, lighting up the Bridge of Blah! A booming, ominous voice echoes from the clouds: \"You really thought it would be that easy?\"",
      type: "danger"
    });
    messages.push({
      text: "Before you can react, you float into the sky! Gravity reverses, suspending you in mid-air, unable to move!",
      type: "danger"
    });
    messages.push({
      text: "The sky flashes with purple lightning. The booming voice speaks again: \"Who should I destroy first? I know! Willy!\"",
      type: "danger"
    });
    messages.push({
      text: "Immediately, a bolt of dark energy strikes Willy! The poor waffle disintegrates instantly into a sticky pile of bread crumbs and syrup on the wooden planks!",
      type: "danger"
    });
    messages.push({
      text: "A figure in a crimson cape with glowing, deep red eyes descends from the clouds, hovering before you. It is the figure from your forgotten memories...",
      type: "danger"
    });
    messages.push({
      text: "He sneers: \"Fred, do you recognize me?\"",
      type: "dialogue",
      speaker: "Crimson Figure"
    });
    messages.push({
      text: "(Hint: Use the 'talk' command to respond to the dark figure.)",
      type: "hint"
    });
  }

  // --- AUTO-REVIVE INTERCEPTOR (Magical Pasta) ---
  if (newState.playerHP <= 0) {
    const pastaIdx = newState.inventory.findIndex(item => item.itemId === 'magical_pasta' || item.name === 'Magical Pasta');
    if (pastaIdx > -1) {
      newState.inventory.splice(pastaIdx, 1);
      newState.playerHP = newState.maxHP || 10;
      messages.push({
        text: "🔊 Space-time warps! The Magical Pasta in your inventory glows with a warm, starchy light! You are revived from the brink of defeat and your health is fully restored!",
        type: "loot"
      });
    }
  }

  // Intercept Defeat in Adventure Mode procedural runs
  if (newState.generatedWorld && newState.playerHP <= 0 && !newState.adventureCompleted) {
    newState.adventureCompleted = true;
    newState.adventureOutcome = 'defeat';
    messages.push({ text: "💀 DEFEAT! You have perished inside the adventure run.", type: "defeat" });
  }

  return { state: newState, messages };
}

/**
 * Process AI turns for entities (Patrols, Stalkers).
 * @param {object} state
 * @param {Array} messages
 * @param {string[]} [skipAttackIds=[]] - Entity IDs that already attacked or were stunned this turn
 */
function processLivingEntities(state, messages, skipAttackIds = []) {
  if (!state || state.playerHP <= 0 || state.adventureCompleted) {
    return { state, messages };
  }

  let newState = { ...state };
  const player = newState.playerPosition;

  const updatedEntities = newState.entities.map(entity => {
    // If entity is an enemy and is defeated (via flag), don't process
    const isDefeated = newState.stateFlags[`${entity.id}_defeated`];
    if (isDefeated) return entity;

    // Skip entity if it already acted (e.g. counter-attacked) this turn, or player already fell
    if (skipAttackIds.includes(entity.id) || newState.playerHP <= 0) {
      return entity;
    }

    let nextX = entity.x;
    let nextY = entity.y;

    if (entity.behavior === 'stalk') {
      const dist = Math.abs(player.x - entity.x) + Math.abs(player.y - entity.y);
      const range = entity.detectionRange || 10;

      if (dist <= range && dist > 0) {
        // Simple step-towards-player logic
        const dx = player.x - entity.x;
        const dy = player.y - entity.y;

        if (Math.abs(dx) > Math.abs(dy)) {
          nextX += Math.sign(dx);
        } else {
          nextY += Math.sign(dy);
        }
      }
    } else if (entity.behavior === 'patrol' && entity.patrolPath) {
      // Find current point in path
      const currentPointIdx = entity.patrolPath.findIndex(p => p.x === entity.x && p.y === entity.y);
      const nextPointIdx = (currentPointIdx + 1) % entity.patrolPath.length;
      const target = entity.patrolPath[nextPointIdx];
      
      const dx = target.x - entity.x;
      const dy = target.y - entity.y;
      
      if (dx !== 0) nextX += Math.sign(dx);
      else if (dy !== 0) nextY += Math.sign(dy);
    }

    // Collision Check: Don't move into walls or other non-passable tiles
    const tileAtNext = getTileAt(newState.room, nextX, nextY);
    const tileData = getTileData(newState.room, tileAtNext);
    if (!tileData || (tileData.passable === false)) {
      return entity; // Stay put
    }

    // Trigger Combat if entity moves onto or occupies Fred's tile
    if (nextX === player.x && nextY === player.y) {
      const damage = entity.damage || 1;
      modifyPlayerHP(newState, -damage, messages);
      messages.push({ 
        text: `⚠️ ${formatEntityName(entity.name, true)} catches up to you and attacks, dealing ${damage} damage!`, 
        type: 'danger' 
      });
      return { ...entity, x: nextX, y: nextY };
    }

    return { ...entity, x: nextX, y: nextY };
  });

  return { state: { ...newState, entities: updatedEntities }, messages };
}

// ── Command Handlers ──────────────────────────────────

function handleLook(state, messages) {
  // Room description
  messages.push({ text: describeRoom(state.room, state.stateFlags), type: 'narrative' });


  // Current tile description
  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);
  const tileDesc = describeTile(tileType, tileData, state, state.room.tiles, state.room.room_id);
  messages.push({ text: tileDesc, type: 'narrative' });

  // Show available actions hint
  const actions = getAvailableActions(state);
  if (actions.length > 0) {
    messages.push({ text: `Available: ${actions.join(', ')}`, type: 'system' });
  }

  return { state, messages };
}

export function handleMove(state, direction, messages) {
  if (!direction || !DIR_VECTORS[direction]) {
    messages.push({ text: 'Move where? Try: north, south, east, west (or n/s/e/w)', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  const { dx, dy } = DIR_VECTORS[direction];
  const newX = state.playerPosition.x + dx;
  const newY = state.playerPosition.y + dy;

  const targetTile = getTileAt(state.room, newX, newY);
  let tileData = targetTile ? getTileData(state.room, targetTile) : null;

  if (state.activeCharacter === 'banana' && state.room?.room_id === 'apple_swamp') {
    if (!targetTile || tileData?.targetRoomId) {
      messages.push({
        text: "🍌 You are a banana! You cannot leave until you fulfill your temporal destiny and lay down as a bridge!",
        type: "warning"
      });
      return { state, messages, turnConsumed: false };
    }
  }

  if (state.room?.room_id === 'scary_scrapyard' && targetTile === 'exit_east' && !state.stateFlags.cutlery_monster_defeated) {
    messages.push({
      text: "⚠️ You cannot exit the scrapyard yet! The dangerous Cutlery Monster blocks the path. You must defeat it first!",
      type: "warning"
    });
    return { state, messages, turnConsumed: false };
  }

  // Resolve visibility fallback for movement
  const isTargetVisible = isTileVisible(tileData, state, 'render');
  if (tileData && !isTargetVisible) {
    const fallbackType = tileData.hiddenTileType || 'floor';
    tileData = getTileData(state.room, fallbackType);
  }

  // Check for world edge transition if no tile exists at target
  let transitionRoom = null;
  let transitionPos = null;

  if (!targetTile) {
    const currentCoord = state.room.world_coord;
    if (currentCoord) {
      const parts = currentCoord.split(',').map(Number);
      if (parts.length >= 2) {
        const [cx, cy, cz = 0] = parts;
        const nx = cx + dx;
        const ny = cy + dy;

        // Intercept for Adventure Mode procedural worlds
        if (state.generatedWorld) {
          const coordKey = `${nx},${ny},${cz}`;
          const matchingRoomId = Object.keys(state.generatedWorld).find(roomId => {
            return state.generatedWorld[roomId].world_coord === coordKey;
          });
          if (matchingRoomId) {
            transitionRoom = state.generatedWorld[matchingRoomId];
          }
        }

        if (transitionRoom) {
          transitionPos = calculateEntryPosition(transitionRoom, direction);
        }
      }
    }
  }

  // If no transition and no tile (or impassable tile), it's blocked
  // Also block world-edge transitions if the explicit transition at that location is HIDDEN
  if (!transitionRoom && (!targetTile || !tileData?.passable)) {
    if (!targetTile) {
      messages.push({ text: "⚠️ You cannot walk off the edge of the map here!", type: 'warning' });
    } else {
      messages.push({ text: describeBlocked(state), type: 'warning' });
    }
    return { state, messages, turnConsumed: false };
  }

  // Double check: if targetTile exists but is HIDDEN, we should NOT transition to a world-edge room
  if (transitionRoom && targetTile && !isTargetVisible) {
    messages.push({ text: describeBlocked(state), type: 'warning' });
    return { state, messages, turnConsumed: false };
  }

  // Use a mutable working state to avoid 'stale state' bugs where flags overwrite pos
  let finalState = { ...state };
  let finalFlags = { ...state.stateFlags };

  // Check for locked door/gate (New Dynamic Conditions)
  if (tileData && tileData.conditions) {
    const { requiredItem, requiredFlag, failMessage, onSuccess } = tileData.conditions;

    // Check if player has the item (check itemId or name)
    const hasItem = requiredItem ? state.inventory.some(i => i.itemId === requiredItem || i.name === requiredItem) : true;
    // Check if player has met the flag
    let hasFlag = requiredFlag ? state.stateFlags[requiredFlag] || finalFlags[requiredFlag] : true;
    if (requiredFlag === "said_lah" && state.abilities?.some(a => a.id === "expectant_float" || a.id === "float")) {
      hasFlag = true;
    }
    // Ability-based flag overrides
    if (requiredFlag === "corner_illuminated" && 
        state.abilities?.some(a => a.id === "detectives_intuition")) {
      hasFlag = true;
    }
    if (requiredFlag === "master_tinkerer_check" && 
        state.abilities?.some(a => a.id === "master_tinkerer")) {
      hasFlag = true;
    }

    if (!hasItem || !hasFlag) {
      messages.push({ 
        text: failMessage || `${formatEntityName(tileData.name || 'path', true)} is locked.`, 
        type: 'warning' 
      });
      return { state, messages, turnConsumed: false };
    }

    // Condition met! Handle onSuccess if it hasn't been handled yet
    if (onSuccess && (!onSuccess.setFlag || !state.stateFlags[onSuccess.setFlag])) {
      if (onSuccess.msg) messages.push({ text: onSuccess.msg, type: 'loot' });
      if (onSuccess.setFlag) {
        finalFlags[onSuccess.setFlag] = true;
      }
      if (onSuccess.setFlag === 'chapter_2_unlocked') {
        messages.push({
          text: "🎉 Welcome home to Shoeboxlandia! Head north to Fred's Shoebox and check your FRIDGE to celebrate!",
          type: 'hint'
        });
      }
    }
  }

  // Move the player and apply all flag changes
  finalState = {
    ...finalState,
    playerPosition: { x: newX, y: newY },
    stateFlags: finalFlags
  };

  messages.push({ text: describeMovement(direction, state.room), type: 'narrative' });

  // Apply Tile Effects (Lava, Ice, Bouncy, etc.)
  const effectResult = applyTileEffects(finalState, newX, newY, messages, direction);
  finalState = effectResult.state;
  const currentPos = finalState.playerPosition; 

  if (finalState.room?.room_id === 'lava_chasms') {
    const finalTileType = getTileAt(finalState.room, currentPos.x, currentPos.y);
    if (['bridge_of_lah', 'obsidian_rubble', 'lah_climax', 'bridge_sign'].includes(finalTileType)) {
      finalState.stateFlags = {
        ...finalState.stateFlags,
        said_lah: false
      };
    }
  } 

  // Describe what's on the NEW FINAL tile (after effects like sliding/bouncing)
  const finalTileType = getTileAt(finalState.room, currentPos.x, currentPos.y);
  const finalTileData = getTileData(finalState.room, finalTileType);
  
  if (finalTileData) {
    const tileDesc = describeTile(finalTileType, finalTileData, finalState, finalState.room.tiles, finalState.room.room_id);
    messages.push({ text: tileDesc, type: 'narrative' });
  }

  // Handle Room Transition (Specific trigger or Edge transition)
  if (finalTileData?.targetRoomId === 'victory_exit') {
    messages.push({ text: "🎉 VICTORY! You step into the cosmic glowing exit gate! Sentientworldia warps around you as you are safely returned to the hub...", type: 'victory' });
    const victoryState = {
      ...finalState,
      adventureCompleted: true,
      adventureOutcome: 'victory'
    };
    return { state: victoryState, messages, turnConsumed: false };
  }

  if (finalTileData?.targetRoomId) {
    // Explicit transition tile only triggers if matching direction (prevents walkover transitions in Scary Scrapyard exit_west)
    let shouldTransition = true;
    if (finalState.room?.room_id === 'scary_scrapyard') {
      if (finalTileType.includes('exit_west') && direction !== 'west') shouldTransition = false;
    }

    if (shouldTransition) {
      transitionRoom = getRoomData(finalTileData.targetRoomId);
      transitionPos = finalTileData.targetPosition;
    }
  }

  if (transitionRoom) {
    if (state.room?.room_id === 'lava_chasms' && !state.stateFlags.willy_saved) {
      messages.push({
        text: "⚠️ You can't leave Willy behind! Save him from the fiery pit first.",
        type: "warning"
      });
      return { state, messages, turnConsumed: false };
    }

    const coordKey = transitionRoom.world_coord;
    let newDiscovered = finalState.discoveredRooms || [];
    if (coordKey && !newDiscovered.includes(coordKey)) {
      newDiscovered = [...newDiscovered, coordKey];
    }

    messages.push({ text: `⚡ Transitioning to ${transitionRoom.room_name}...`, type: 'system' });
    
    let updatedInventory = [...finalState.inventory];
    let updatedFlags = { ...finalState.stateFlags };
    
    if (transitionRoom.room_id === 'land_of_creativity' && updatedFlags.derf_creativity_stage === 2) {
      messages.push({
        text: "⚡ You warp back into the Land of Creativity! Derf is hovering furiously, crackling with dark energy. Freddista screams: \"Fred! Quick! Run and search the trapped boxes on the sides! We must find a way to free them!\"",
        type: "danger"
      });
    }
    
    if (transitionRoom.onEnter) {
      const { action, itemId, message, flagSet } = transitionRoom.onEnter;
      if (message && action !== 'remove_item') {
        messages.push({ text: message, type: 'narrative' });
      }
      if (action === 'remove_item' && itemId) {
        const itemToRemove = updatedInventory.find(i => i.itemId === itemId || i.name === itemId);
        if (itemToRemove) {
          updatedInventory = updatedInventory.filter(i => i.itemId !== itemId && i.name !== itemId);
          if (message) messages.push({ text: `🚫 ${message}`, type: 'warning' });
        }
      }
      if (action === 'set_flag' && flagSet) {
        if (flagSet === 'blind' && finalState.abilities?.some(a => a.id === 'thermal_sight')) {
          // Bypassed by Thermal Sight!
          messages.push({ text: "✨ Your Thermal Sight shines through the fog, keeping your vision completely clear!", type: "system" });
        } else {
          updatedFlags[flagSet] = true;
        }
      }
    }

    let finalEntities = (transitionRoom.entities || []).map(e => ({ ...e }));
    
    // Inject Shadow Stalker 1 if active and not defeated
    if (updatedFlags.shadow_stalker_following && !updatedFlags.shadow_stalker_defeated) {
      const exists = finalEntities.some(e => e.id === 'shadow_stalker');
      if (!exists) {
        finalEntities.push({
          id: "shadow_stalker",
          name: "👻 Shadow Stalker",
          behavior: "stalk",
          detectionRange: 15,
          damage: 1,
          hp: 8,
          x: transitionPos ? (transitionPos.x === 0 ? 4 : (transitionPos.x === 4 ? 0 : 2)) : 0,
          y: transitionPos ? (transitionPos.y === 0 ? 4 : (transitionPos.y === 4 ? 0 : 2)) : 0
        });
        messages.push({
          text: "👤 A cold dread creeps up your laces... The Shadow Stalker has followed you into this room!",
          type: "danger"
        });
      }
    }

    // Inject Shadow Stalker 2 if active and not defeated
    if (updatedFlags.shadow_stalker_following_2 && !updatedFlags.shadow_stalker_2_defeated) {
      const exists = finalEntities.some(e => e.id === 'shadow_stalker_2');
      if (!exists) {
        finalEntities.push({
          id: "shadow_stalker_2",
          name: "👻 Shadow Stalker",
          behavior: "stalk",
          detectionRange: 15,
          damage: 1,
          hp: 8,
          x: transitionPos ? (transitionPos.x === 0 ? 3 : (transitionPos.x === 4 ? 1 : 2)) : 4,
          y: transitionPos ? (transitionPos.y === 0 ? 3 : (transitionPos.y === 4 ? 1 : 2)) : 0
        });
        // Only say "a second" if stalker 1 is also currently active
        const stalker1AlsoActive = updatedFlags.shadow_stalker_following && !updatedFlags.shadow_stalker_defeated;
        messages.push({
          text: stalker1AlsoActive
            ? "👤 Shadows pool and shift... A second Shadow Stalker has pursued you into this room!"
            : "👤 A cold dread creeps up your laces... The Shadow Stalker has followed you into this room!",
          type: "danger"
        });
      }
    }


    let nextRoomState = {
      ...finalState,
      room: transitionRoom,
      playerPosition: transitionPos || { ...transitionRoom.player_start },
      entities: finalEntities,
      discoveredRooms: newDiscovered,
      inventory: updatedInventory,
      stateFlags: updatedFlags
    };

    return {
      state: nextRoomState,
      messages: [
        ...messages,
        { text: describeRoom(transitionRoom, updatedFlags), type: 'narrative' },
      ],
      turnConsumed: false,
    };
  }

  // Enemy proximity warning
  if (finalTileData?.enemy && !finalState.stateFlags[`${finalTileType.replace(/^enemy_/, '')}_defeated`]) {
    messages.push({ text: `⚠ A ${finalTileData.enemy.name} is here! You can ATTACK or SCREAM.`, type: 'danger' });
  }

  return { state: finalState, messages };
}

/**
 * Calculate the starting position when entering a room from an edge.
 */
function calculateEntryPosition(room, fromDirection) {
  const height = room.grid.length;
  const width = room.grid[0].length;
  
  switch (fromDirection) {
    case 'north': return { x: Math.floor(width / 2), y: height - 1 };
    case 'south': return { x: Math.floor(width / 2), y: 0 };
    case 'east':  return { x: 0, y: Math.floor(height / 2) };
    case 'west':  return { x: width - 1, y: Math.floor(height / 2) };
    default: return { ...room.player_start };
  }
}

function applyTileEffects(state, x, y, messages, direction) {
  let newState = { ...state };
  let currentX = x;
  let currentY = y;
  let loopCount = 0;
  let moved = true;

  while (moved && loopCount < 15) {
    moved = false;
    loopCount++;
    
    const tileType = getTileAt(newState.room, currentX, currentY);
    const tileData = getTileData(newState.room, tileType);
    if (!tileData) break;

    // 1. Damage Effects (Lava, Lake, Toxic)
    if (tileData.effect === 'damage' || ['lava', 'lake', 'toxic_pit'].includes(tileType) || tileType.includes('lava') || tileType.includes('lake') || tileType.includes('syrup')) {
      let isImmune = false;
      let immuneMsg = '';
      if (newState.abilities?.some(a => a.id === 'zap_immunity' || a.id === 'bio_synthesizer') && (tileType.includes('electric') || tileData.effectMessage?.includes('zap') || tileData.effectMessage?.includes('electric') || tileData.effectMessage?.includes('shock'))) {
        isImmune = true;
        immuneMsg = newState.abilities?.some(a => a.id === 'bio_synthesizer') 
          ? "Your Bio-Synthesizer patch grounds the electricity, protecting you!" 
          : "Your Zap Immunity absorbs the electric shock!";
      } else if (newState.abilities?.some(a => a.id === 'expectant_float' || a.id === 'float') && (tileType.includes('water') || tileType.includes('lake') || tileType.includes('syrup') || tileType.includes('lava') || tileType.includes('acid') || tileType.includes('pit'))) {
        isImmune = true;
        immuneMsg = newState.abilities?.some(a => a.id === 'expectant_float')
          ? "Your Expectant Float ability lets you glide safely above the hazard!"
          : "You effortlessly float over the hazard!";
      }

      if (isImmune) {
        messages.push({ text: `✨ ${immuneMsg}`, type: 'narrative' });
      } else {
        let damage = tileData.damageAmount || 1;
        if (tileType.includes('lava') || tileType.includes('acid') || tileType.includes('toxic')) {
          if (newState.abilities?.some(a => a.id === 'iron_sole')) {
            damage = Math.max(0, damage - 1);
            messages.push({ text: "🛡️ Your Iron Sole plating absorbs some of the heat/corrosion!", type: "narrative" });
          } else if (newState.abilities?.some(a => a.id === 'bio_synthesizer')) {
            damage = Math.max(0, damage - 1);
            messages.push({ text: "🌱 Your Bio-Synthesizer starchy skin resists the hazard!", type: "narrative" });
          }
        }
        
        if (damage > 0) {
          modifyPlayerHP(newState, -damage, messages);
          const msg = tileData.effectMessage || (tileType.includes('lava') ? "Sizzle! The lava burns!" : "Gurgle! The water is deep and cold.");
          messages.push({ text: `⚠️ ${msg} (-${damage} HP)`, type: 'danger' });
        } else {
          messages.push({ text: "✨ You took no damage thanks to your passive defenses!", type: "narrative" });
        }
      }
    }

    // 2. Bouncy Effects (Random non-wall teleport)
    if (tileData.effect === 'bouncy' || tileType === 'bouncy' || tileType.includes('bouncy')) {
      messages.push({ text: "💨 BOING! The bouncy pad flings you across the room!", type: 'warning' });
      
      const validTiles = [];
      newState.room.grid.forEach((row, ty) => {
        row.forEach((tile, tx) => {
          const tData = getTileData(newState.room, tile);
          if (tData && tData.passable !== false && tile !== 'stone_wall' && !tile.includes('wall')) {
            validTiles.push({ x: tx, y: ty });
          }
        });
      });

      if (validTiles.length > 0) {
        const randomTarget = validTiles[Math.floor(Math.random() * validTiles.length)];
        currentX = randomTarget.x;
        currentY = randomTarget.y;
        newState.playerPosition = { x: currentX, y: currentY };
        moved = true;
        continue; // Check the new tile immediately
      }
    }

    // 3. Ice Effects (Slide)
    if (tileData.effect === 'ice' || tileType === 'ice' || tileType.split('_').includes('ice')) {
      messages.push({ text: "❄️ Woah! It's slippery!", type: 'narrative' });
      const { dx, dy } = DIR_VECTORS[direction];
      
      let slideX = currentX + dx;
      let slideY = currentY + dy;
      let lastValidX = currentX;
      let lastValidY = currentY;
      
      while (true) {
        const nextTile = getTileAt(newState.room, slideX, slideY);
        const nextTileData = getTileData(newState.room, nextTile);
        
        if (!nextTile || !nextTileData || !nextTileData.passable) {
          break; 
        }
        
        lastValidX = slideX;
        lastValidY = slideY;
        
        if (nextTileData.effect !== 'ice' && nextTile !== 'ice' && !nextTile.split('_').includes('ice')) {
          break;
        }
        
        slideX += dx;
        slideY += dy;
      }
      
      if (lastValidX !== currentX || lastValidY !== currentY) {
        currentX = lastValidX;
        currentY = lastValidY;
        newState.playerPosition = { x: currentX, y: currentY };
        messages.push({ text: "You slide across the ice!", type: 'narrative' });
        moved = true; // Check the landing tile for effects (like a bouncy pad at the end of ice)
      }
    }

    // 4. Jelly Effects (Launch / Endless Jumping)
    if (tileData.effect === 'launch' || tileType === 'jelly' || tileType.includes('jelly')) {
      const hasStableFooting = newState.stateFlags?.stable_footing || newState.abilities?.some(a => a.id === 'stable_footing');
      if (!hasStableFooting) {
        if (newState.room?.room_id === 'land_of_jumping') {
          newState.stateFlags = { ...newState.stateFlags, is_jumping: true };
          messages.push({ text: "🍮 AAAAAAH! The jelly surface launches you 50 meters into the air! You are bouncing helplessly in a loop of endless jumping! You must expect the unexpectable to land safely!", type: 'warning' });
          break;
        } else {
          messages.push({ text: "🍮 AAAAAAH! The jelly surface launches you into the air!", type: 'warning' });
          const { dx, dy } = DIR_VECTORS[direction] || { dx: 0, dy: 0 };
          
          if (dx !== 0 || dy !== 0) {
            let finalX = currentX;
            let finalY = currentY;
            
            for (let i = 1; i <= 3; i++) {
              const tx = currentX + (dx * i);
              const ty = currentY + (dy * i);
              const tType = getTileAt(newState.room, tx, ty);
              const tData = tType ? getTileData(newState.room, tType) : null;
              
              if (!tType || !tData || !tData.passable) break;
              finalX = tx;
              finalY = ty;
            }
            
            if (finalX !== currentX || finalY !== currentY) {
              currentX = finalX;
              currentY = finalY;
              newState.playerPosition = { x: currentX, y: currentY };
              moved = true;
              continue;
            }
          }
        }
      } else {
         // Subtle feedback that ability is working
         if (loopCount === 1) {
           messages.push({ text: "✨ Your footing is stable despite the jiggly ground.", type: 'system' });
         }
      }
    }
  }

  return { state: newState, messages };
}

function handleInteract(state, target, messages, globalItems = {}) {
  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);

  if (tileType === 'creepy_shrine') {
    let newState = { ...state };
    if (state.stateFlags.shadow_stalker_following) {
      messages.push({
        text: "The stone altar is completely cold and silent now.",
        type: "narrative"
      });
      return { state, messages, turnConsumed: false };
    }

    newState.stateFlags = {
      ...newState.stateFlags,
      shadow_stalker_following: true
    };
    // Spawn Shadow Stalker 1 in current room immediately (opposite bottom-right corner)
    newState.entities = [
      ...newState.entities,
      {
        id: "shadow_stalker",
        name: "👻 Shadow Stalker",
        behavior: "stalk",
        detectionRange: 15,
        damage: 1,
        hp: 8,
        maxHP: 8,
        x: 4,
        y: 4
      }
    ];
    messages.push({
      text: "👻 You brush away the cobwebs. Suddenly, a cold wind sweeps through the cave! A terrifying shadowy tennis shoe with burning red eyes rises from the altar: The SHADOW STALKER! 'YOU CANNOT ESCAPE ME!' it shrieks.",
      type: "danger"
    });
    return { state: newState, messages, turnConsumed: false };
  }
 
  if (tileType === 'forgotten_shrine') {
    let newState = { ...state };
    if (state.stateFlags.shadow_stalker_following_2) {
      messages.push({
        text: "The ancient altar is completely cold and silent now.",
        type: "narrative"
      });
      return { state, messages, turnConsumed: false };
    }

    newState.stateFlags = {
      ...newState.stateFlags,
      shadow_stalker_following_2: true
    };
    // Spawn Shadow Stalker 2 in current room immediately (opposite bottom-left corner)
    newState.entities = [
      ...newState.entities,
      {
        id: "shadow_stalker_2",
        name: "👻 Shadow Stalker",
        behavior: "stalk",
        detectionRange: 15,
        damage: 1,
        hp: 8,
        maxHP: 8,
        x: 0,
        y: 4
      }
    ];
    messages.push({
      text: "👻 You brush away the dry leaves. The silver trees groan as a dark mist erupts from the roots! A second SHADOW STALKER rises from the fog: 'I HAVE FOUND YOU, SHIELDED ONE!' it howls.",
      type: "danger"
    });
    return { state: newState, messages, turnConsumed: false };
  }

  if (tileType === 'broken_generator') {
    let newState = { ...state };
    const hasTinkerer = state.abilities?.some(a => a.id === 'master_tinkerer');
    if (hasTinkerer) {
      if (state.stateFlags.generator_fixed) {
        messages.push({ text: "The steam generator hums peacefully, emitting warm steam.", type: "narrative" });
        return { state, messages };
      }
      newState.stateFlags = {
        ...newState.stateFlags,
        generator_fixed: true
      };
      const coreItem = globalItems.item_power_core || { itemId: "item_power_core", name: "Power Core", type: "quest", description: "A heavy battery core humming with raw, compressed electric current." };
      newState.inventory.push(coreItem);
      messages.push({
        text: "🔧 CLANK! Sparking gears align under your master tinkering skill! The steam generator coughs, sputters, and starts humming with raw steam pressure. It ejects a glowing Power Core from its side! You collect it!",
        type: "loot"
      });
    } else {
      messages.push({
        text: "⚠️ A rusty brass steam generator. Its copper coils are snapped, and several gears are misaligned. It requires a Master Tinkerer to rewire and align the components.",
        type: "warning"
      });
    }
    return { state: newState, messages };
  }

  if (tileType === 'jammed_toaster_console') {
    let newState = { ...state };
    const hasTinkerer = state.abilities?.some(a => a.id === 'master_tinkerer');
    if (hasTinkerer) {
      if (state.stateFlags.toaster_fixed) {
        messages.push({ text: "The toaster console's lights pulse green. The slot is open.", type: "narrative" });
        return { state, messages };
      }
      newState.stateFlags = {
        ...newState.stateFlags,
        toaster_fixed: true
      };
      const waffleItem = globalItems.item_fossil_waffle || { itemId: "item_fossil_waffle", name: "Fossilized Waffle", type: "quest", description: "A rock-solid, petrified waffle from the ancient Breakfastopian dynasties." };
      newState.inventory.push(waffleItem);
      messages.push({
        text: "🔧 BZZZ! Using your tinkering knowledge, you rewire the console's burnt fuse lines. A satisfying *DING!* rings out. The massive toaster pops open its heavy steel slot, revealing a rock-solid, Fossilized Waffle! You harvest it!",
        type: "loot"
      });
    } else {
      messages.push({
        text: "⚠️ A grand, high-voltage console that controls the heavy gateway slot. The display screen is scrambled with error codes. The circuits look too complex for non-tinkerers to resolve.",
        type: "warning"
      });
    }
    return { state: newState, messages };
  }

  if (state.room?.room_id === "land_of_creativity" && tileType === "trapped_objects") {
    let newState = { ...state };
    if (state.stateFlags.derf_creativity_stage === 2) {
      newState.stateFlags = {
        ...newState.stateFlags,
        cages_inspected: true,
        derf_creativity_stage: 3
      };
      messages.push({
        text: "📦 You search the glass cages holding the trapped objects. Dark, crackling electrical lines lock the frames shut.",
        type: "narrative"
      });
      messages.push({
        text: "Willy deduces: \"They are sealed by a complex emotional padlock of dark magic! Physical force won't work. Fred, you have to talk to Derf again and reconcile!\"",
        type: "dialogue",
        speaker: "Willy"
      });
    } else {
      messages.push({
        text: "The glass cages are sealed by Derf's emotional padlock of dark magic. Talk to Derf to reconcile!",
        type: "warning"
      });
    }
    return { state: newState, messages };
  }

  if (tileType === 'scrap_magnet') {
    let newState = { ...state };
    const hasTinkerer = state.abilities?.some(a => a.id === 'master_tinkerer');
    if (hasTinkerer) {
      if (state.stateFlags.magnet_active) {
        messages.push({ text: "The heavy scrap magnet hums loudly, holding the sparking Cutlery Monster pinned flat against it.", type: "narrative" });
        return { state, messages };
      }
      newState.stateFlags = { 
        ...newState.stateFlags, 
        magnet_active: true,
        cutlery_monster_defeated: true 
      };
      newState.entities = newState.entities.map(e => e.id === "cutlery_monster" ? { ...e, x: 3, y: 1 } : e);
      messages.push({ 
        text: "✨ Spirit of the Master Tinkerer! Using your advanced tinkering knowledge, you quickly strip the insulation off two heavy copper cables and cross-wire them into the industrial battery pack of the giant electromagnet.",
        type: "loot" 
      });
      messages.push({
        text: "🔊 CLANG! WHIRRRRRR! The giant electromagnet surges to life with a deafening electric hum! A massive magnetic force field ripples across the yard. The Cutlery Monster is instantly ripped off its feet and dragged screaming across the junk piles, pinned flat against the magnet where it sparks and twitches helplessly! The scrapyard is safe!",
        type: "narrative"
      });
      
      if (!newState.stateFlags.magnet_rusted_bolt_given) {
        newState.stateFlags.magnet_rusted_bolt_given = true;
        const boltItem = globalItems.item_rusted_bolt || { itemId: "item_rusted_bolt", name: "Rusted Bolt", type: "quest", description: "A heavy, oxidized metal bolt scavenged from industrial machinery." };
        newState.inventory.push(boltItem);
        messages.push({ text: "🧲 CLANG! The activated magnet pulls a heavy Rusted Bolt out of the scrap heaps and snaps it right onto its surface! You collect it!", type: "loot" });
      }
    } else {
      const hasZapImmunity = state.abilities?.some(a => a.id === 'zap_immunity');
      if (hasZapImmunity) {
        messages.push({ text: "⚡ You poke the cut copper wires of the magnet control panel. Sparking blue electricity discharges harmlessly against your Rubber Boots!", type: "narrative" });
      } else {
        modifyPlayerHP(newState, -1, messages);
        messages.push({ text: "⚡ ZAP! You poke the cut copper wires of the magnet control panel and receive a nasty electric shock! (-1 HP)", type: "danger" });
      }
      messages.push({
        text: "⚠️ You inspect the massive scrap electromagnet. The cables are cut and the internal coils are a tangled mess. You don't have the tinkering skills to repair it. You'll have to lure the monster away manually!",
        type: "warning"
      });
    }
    return { state: newState, messages };
  }

  if (!tileData?.item && !tileData?.onInteract) {
    messages.push({ text: 'There\'s nothing to interact with here.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  // Visibility Check
  if (!isTileVisible(tileData, state, 'interaction')) {
    messages.push({ text: 'There\'s nothing to interact with here.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  // Condition Check (Gate interactions behind items/flags/abilities)
  if (tileData.conditions) {
    const { requiredItem, requiredFlag, failMessage } = tileData.conditions;
    const hasItem = requiredItem ? state.inventory.some(i => i.itemId === requiredItem || i.name === requiredItem) : true;
    let hasFlag = requiredFlag ? state.stateFlags[requiredFlag] : true;
    
    // Ability-based flag overrides
    if (requiredFlag === "corner_illuminated" && state.abilities?.some(a => a.id === "detectives_intuition")) {
      hasFlag = true;
    }
    if (requiredFlag === "master_tinkerer_check" && state.abilities?.some(a => a.id === "master_tinkerer")) {
      hasFlag = true;
    }

    if (!hasItem || !hasFlag) {
      messages.push({ 
        text: failMessage || 'You can\'t do that right now.', 
        type: 'warning' 
      });
      return { state, messages, turnConsumed: false };
    }
  }

  const flagKey = `room_${state.room.room_id}_tile_${tileType}_x${state.playerPosition.x}_y${state.playerPosition.y}_opened`;
  const legacyFlagKey = `room_${state.room.room_id}_tile_${tileType}_opened`;
  
  // If it's an item that provides onInteract, we might want to let them interact again,
  // or at least not show "Already searched." if it's not a searchable thing.
  const isCollectable = tileData.item && (tileData.item.itemId || tileData.item.contains || tileData.item.name);

  // Check if an alt_onInteract matches (e.g. post-Chapter-2 fridge celebration even after early search)
  const findMatchingAltInteract = () => {
    if (!tileData.alt_onInteract) return null;
    for (const alt of tileData.alt_onInteract) {
      const reqFlag = alt.requiredFlag;
      const isNegated = reqFlag.startsWith('!');
      const actualFlag = isNegated ? reqFlag.substring(1) : reqFlag;
      const flagValue = !!state.stateFlags[actualFlag];
      const matches = isNegated ? !flagValue : flagValue;
      if (matches) return alt.text;
    }
    return null;
  };
  const matchingAltText = findMatchingAltInteract();

  if (state.stateFlags[flagKey] && isCollectable) {
    if (matchingAltText) {
      let nextState = { ...state };
      const isFridgeEpilogue = state.room.room_id === 'freds_house' && tileType === 'item_fridge' && state.stateFlags.chapter_2_completed;
      if (isFridgeEpilogue) {
        nextState.stateFlags = { ...nextState.stateFlags, story_epilogue_seen: true };
      }
      messages.push({ text: matchingAltText, type: isFridgeEpilogue ? 'victory' : 'narrative' });
      return { state: nextState, messages };
    }
    messages.push({ text: tileData.item?.opened_description || 'Already searched.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  if (tileData.revealMessage) {
    messages.push({ text: tileData.revealMessage, type: 'narrative' });
  }

  let isFridgeEpilogueTriggered = false;
  if (tileData.onInteract) {
    if (typeof tileData.onInteract === 'string') {
      let interactText = tileData.onInteract;
      if (matchingAltText) {
        interactText = matchingAltText;
        if (state.room.room_id === 'freds_house' && tileType === 'item_fridge' && state.stateFlags.chapter_2_completed) {
          isFridgeEpilogueTriggered = true;
        }
      }
      messages.push({ text: interactText, type: isFridgeEpilogueTriggered ? 'victory' : 'narrative' });
    }
  }

  let newState = { ...state };
  if (isFridgeEpilogueTriggered) {
    newState.stateFlags = { ...newState.stateFlags, story_epilogue_seen: true };
  }
  
  if (isCollectable) {
    newState.stateFlags = { 
      ...newState.stateFlags, 
      [flagKey]: true,
      [legacyFlagKey]: true
    };
  }

  if (tileData.item) {
    if (tileData.item.onInteract) {
      if (tileData.item.onInteract.action === 'set_flag') {
        newState.stateFlags = { ...newState.stateFlags, [tileData.item.onInteract.flagSet]: true };
      }
    }

    let itemToCollect = null;
    
    // Resolve item from Global Registry if itemId provided
    if (tileData.item.itemId && globalItems[tileData.item.itemId]) {
      itemToCollect = { 
        ...globalItems[tileData.item.itemId], 
        ...tileData.item, // Merge per-instance properties (like onUse)
        itemId: tileData.item.itemId 
      };
    } else if (tileData.item.contains) {
      itemToCollect = { ...tileData.item.contains };
    } else if (tileData.item.name) {
      // Fallback: Use the item definition itself if it has a name (inline item)
      itemToCollect = { ...tileData.item };
    }

    if (itemToCollect && itemToCollect.name) {
      // Support comma separated list of items
      const itmNames = String(itemToCollect.name).split(',').map(s => s.trim());
      itmNames.forEach(name => {
        if (name) {
          newState.inventory = [...newState.inventory, { ...itemToCollect, name, type: itemToCollect.type || 'resource' }];
          messages.push({ 
            text: `You found: ${name}!`,
            type: 'loot' 
          });
        }
      });
    }

    if (tileData.item.setFlag) {
      newState.stateFlags = { ...newState.stateFlags, [tileData.item.setFlag]: true };
    }
    
    if (tileData.item.onCollect && isCollectable) {
      messages.push({ text: tileData.item.onCollect, type: 'narrative' });
    } else if (tileData.item.onCollect) {
       messages.push({ text: tileData.item.onCollect, type: 'narrative' });
    }

    // Teach players the first time they collect a Wild Potato that potatoes restore 5 HP
    if (
      itemToCollect &&
      (itemToCollect.itemId === 'food_potato' || itemToCollect.name === 'Wild Potato') &&
      !newState.stateFlags.taught_potato_heal
    ) {
      newState.stateFlags = { ...newState.stateFlags, taught_potato_heal: true };
      messages.push({
        text: "💡 Tip: Eating a Wild Potato restores 5 HP! Tap 🎒 Use Item (or type 'use Wild Potato') whenever Fred is hurt. (Only the rare Ultra Golden Potato restores full HP!)",
        type: 'hint'
      });
    }
  }
  return { state: newState, messages };
}

/**
 * Check whether an NPC on `npcKey` currently has another unlocked dialogue stage
 * waiting if the player uses TALK again (e.g. Great Mic stages 3->6, Freddista, Willy).
 */
export function hasMoreDialogue(state, npcKey) {
  if (!state?.room || !npcKey) return false;
  const tileData = getTileData(state.room, npcKey);
  if (!tileData?.npc || !isTileVisible(tileData, state, 'interaction')) return false;
  const dialogueStages = tileData.npc.dialogue;
  if (!dialogueStages || dialogueStages.length <= 1) return false;

  const stateFlags = state.stateFlags || {};
  const checkStageConditions = (stage) => {
    const hasRequiresFlag = !stage.requiresFlag || Boolean(stateFlags[stage.requiresFlag]);
    const hasCondFlag = !stage.conditions?.requiredFlag || (
      stage.conditions.requiredFlag.startsWith('!')
        ? !stateFlags[stage.conditions.requiredFlag.substring(1)]
        : Boolean(stateFlags[stage.conditions.requiredFlag])
    );
    return hasRequiresFlag && hasCondFlag;
  };

  let nextLimit = state.npcStages?.[npcKey] || 0;
  // Skip stages marked skipIfFailed whose conditions aren't met
  while (nextLimit < dialogueStages.length) {
    const stage = dialogueStages[nextLimit];
    if (stage.skipIfFailed && !checkStageConditions(stage)) {
      nextLimit++;
      continue;
    }
    break;
  }

  if (nextLimit <= 0 || nextLimit >= dialogueStages.length) return false;

  const prevStage = dialogueStages[nextLimit - 1];
  if (prevStage?.requiresScream) return false;

  const nextStage = dialogueStages[nextLimit];
  if (!nextStage || !checkStageConditions(nextStage)) return false;

  // Don't prompt on a pure epilogue final stage that has no reward/flag/hint unless earlier progression is still pending
  const isFinalIdleLine =
    nextLimit === dialogueStages.length - 1 &&
    !nextStage.onComplete &&
    !nextStage.givesItem &&
    !nextStage.setFlag &&
    !nextStage.hint &&
    !nextStage.requiresScream;

  return !isFinalIdleLine;
}

function handleTalk(state, messages, globalItems = {}) {
  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);

  if (!tileData?.npc) {
    messages.push({ text: 'There\'s nobody here to talk to.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  // Visibility Check
  if (!isTileVisible(tileData, state, 'interaction')) {
    messages.push({ text: 'There\'s nobody here to talk to.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  const npcData = tileData.npc;
  const npcKey = tileType;
  const dialogueStages = npcData.dialogue || [];
  
  if (dialogueStages.length === 0) {
    messages.push({ text: '"..."', type: 'dialogue', speaker: npcData.name || npcData.id || tileData.name });
    return { state, messages };
  }

  // Check for post-completion epilogue stage (takes priority once Chapter 2 is completed)
  if (state.stateFlags?.chapter_2_completed) {
    const epilogueStage = dialogueStages.find(
      s => s.isEpilogue && (!s.requiresFlag || state.stateFlags[s.requiresFlag])
    );
    if (epilogueStage) {
      messages.push({
        text: epilogueStage.text || '...',
        type: 'dialogue',
        speaker: npcData.name || npcData.id || tileData.name,
      });
      return { state, messages };
    }
  }

  // Track sequential progression using npcStages
  let currentStageLimit = state.npcStages[npcKey] || 0;
  
  // If the current stage we are trying to reach has conditions that are not met,
  // and it is marked as 'skipIfFailed', we can skip past it to the next stage index.
  while (currentStageLimit < dialogueStages.length) {
    const stage = dialogueStages[currentStageLimit];
    if (stage.skipIfFailed) {
      const hasRequiresFlag = !stage.requiresFlag || state.stateFlags[stage.requiresFlag];
      const hasCondFlag = !stage.conditions?.requiredFlag || 
                          (stage.conditions.requiredFlag.startsWith('!') ? 
                           !state.stateFlags[stage.conditions.requiredFlag.substring(1)] : 
                           state.stateFlags[stage.conditions.requiredFlag]);
      if (!hasRequiresFlag || !hasCondFlag) {
        currentStageLimit++;
        continue;
      }
    }
    break;
  }
  
  // Find the best dialogue stage (scanned in reverse from the current allowed limit)
  let bestStage = dialogueStages[0];
  let bestStageIdx = 0;

  for (let i = Math.min(currentStageLimit, dialogueStages.length - 1); i >= 0; i--) {
    const stage = dialogueStages[i];
    const hasRequiresFlag = !stage.requiresFlag || state.stateFlags[stage.requiresFlag];
    const hasCondFlag = !stage.conditions?.requiredFlag || 
                        (stage.conditions.requiredFlag.startsWith('!') ? 
                         !state.stateFlags[stage.conditions.requiredFlag.substring(1)] : 
                         state.stateFlags[stage.conditions.requiredFlag]);
    
    if (hasRequiresFlag && hasCondFlag) {
      bestStage = stage;
      bestStageIdx = i;
      break;
    }
  }

  messages.push({ text: bestStage.text || '...', type: 'dialogue', speaker: npcData.name || npcData.id || tileData.name });
  if (bestStage.hint) {
    messages.push({ text: `💡 ${bestStage.hint}`, type: 'hint' });
  }

  let finalFlags = { ...state.stateFlags };
  let finalInventory = [...state.inventory];
  let finalNpcStages = { ...state.npcStages };
  
  // Increment stage tracker for this NPC to allow progression on next talk
  // UNLESS the current stage requires a scream to progress
  if (!bestStage.requiresScream) {
    finalNpcStages[npcKey] = Math.min(bestStageIdx + 1, dialogueStages.length - 1);
  } else {
    messages.push({ text: '(You feel like you should SCREAM to get a reaction...)', type: 'hint' });
  }

  // Helper to handle item rewards with duplicate prevention
  const giveReward = (item, sourceName, uniqueKey) => {
    if (!finalFlags[uniqueKey]) {
      finalInventory.push(item);
      finalFlags[uniqueKey] = true;
      messages.push({ 
        text: `🎁 ${sourceName} gave you: ${item.name}!`, 
        type: 'loot' 
      });
      return true;
    }
    return false;
  };

  // Handle Rewards (New format: givesItem)
  if (bestStage.givesItem) {
    const rewardKey = `reward_${npcKey}_stage${bestStageIdx}_item`;
    giveReward(
      { ...bestStage.givesItem }, 
      tileData.name || npcData.name, 
      rewardKey
    );
  }

  // Handle onComplete actions (Standard format)
  if (bestStage.onComplete) {
    const { action, itemId, flagSet, value, effect } = bestStage.onComplete;
    
    if (action === 'give_item' && itemId && globalItems[itemId]) {
      const rewardKey = `reward_${npcKey}_stage${bestStageIdx}_${itemId}`;
      giveReward(
        { ...globalItems[itemId], itemId }, 
        tileData.name || npcData.name, 
        rewardKey
      );
    }
    
    if (action === 'set_flag' && flagSet) {
      finalFlags[flagSet] = true;
    }

    if (action === 'damage_player' && value) {
      let finalDamage = value;
      if (state.abilities?.some(a => a.id === 'bio_synthesizer')) {
         finalDamage = Math.max(1, finalDamage - 1);
         messages.push({ text: `✨ Your Bio-Synthesizer absorbed some of the impact!`, type: 'narrative' });
      }
      modifyPlayerHP(state, -finalDamage, messages);
    }

    if (action === 'apply_effect_to_player' && effect) {
      if (!state.activeEffects) state.activeEffects = [];
      // Prevent stacking the same effect type
      const alreadyActive = state.activeEffects.some(e => e.type === effect.type);
      if (!alreadyActive) {
        state.activeEffects = [...(state.activeEffects || []), { ...effect }];
        messages.push({ text: `⚠️ You are afflicted by ${effect.name}! (${effect.duration} turns)`, type: 'danger' });
      }
    }

    if (action === 'remove_item' && itemId) {
      finalInventory = finalInventory.filter(i => i.itemId !== itemId && i.name !== itemId);
      const itemName = globalItems[itemId]?.name || itemId;
      messages.push({ text: `The ${itemName} has been destroyed!`, type: 'warning' });
    }
  }

  // Handle direct setFlag
  if (bestStage.setFlag) {
    finalFlags[bestStage.setFlag] = true;
  }

  let updatedState = {
    ...state,
    inventory: finalInventory,
    stateFlags: finalFlags,
    npcStages: finalNpcStages,
  };

  // Restore Barry's Energy Drain maxHP reduction once Barry is defeated
  if (finalFlags.barry_defeated && !state.stateFlags?.barry_defeated) {
    updatedState.activeEffects = (updatedState.activeEffects || []).filter(
      e => e.type !== 'reduce_max_hp'
    );
    if ((updatedState.maxHP || 10) < 10) {
      const restoredAmount = 10 - updatedState.maxHP;
      updatedState.maxHP = 10;
      updatedState.playerHP = Math.min(10, (updatedState.playerHP || 1) + restoredAmount);
      messages.push({
        text: '✨ With Barry gone, your drained vitality surges back! Max HP restored to 10!',
        type: 'loot',
      });
    }
  }

  // Prompt the player to keep talking when more unlocked dialogue stages remain
  if (!bestStage.requiresScream && hasMoreDialogue(updatedState, npcKey)) {
    const npcName = npcData.name || tileData.name || 'They';
    messages.push({
      text: `💬 ${npcName} has more to say — use TALK again to keep talking!`,
      type: 'hint',
    });
  }

  return {
    state: updatedState,
    messages
  };
}

function handleScream(state, messages, globalItems = {}) {
  if (state.activeCharacter && state.activeCharacter !== 'fred') {
    messages.push({ text: "Only Fred has the legendary sonic scream ability!", type: 'warning' });
    return { state, messages };
  }
  messages.push({ text: describeScream(state), type: 'scream' });

  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);
  const entityEnemy = state.entities.find(e => e.x === state.playerPosition.x && e.y === state.playerPosition.y && !state.stateFlags[`${e.id}_defeated`]);

  let newState = { ...state };
  if (!newState.enemyHP) newState.enemyHP = {};

  // Scream effects on enemies (Tile or Entity)
  const target = entityEnemy || (tileData?.enemy?.scream_vulnerable ? tileData.enemy : null);
  if (target) {
    const targetId = entityEnemy ? entityEnemy.id : tileType.replace(/^enemy_/, '');
    const defeatKey = `${targetId}_defeated`;
    
    if (!state.stateFlags[defeatKey]) {
      const enemyKey = entityEnemy ? entityEnemy.id : tileType;
      const currentHP = state.enemyHP[enemyKey] ?? target.hp;
      
      // Scale scream damage based on level in Adventure Mode
      const screamDmg = state.activeCharacter === 'fred' && state.characterLevel ? 2 * state.characterLevel : 2;
      const newHP = Math.max(0, currentHP - screamDmg);

      if (newHP <= 0) {
        messages.push({ text: describeEnemyDefeated(target), type: 'loot' });
        
        // Handle Loot
        if (target.loot && globalItems[target.loot]) {
          const lootItem = { ...globalItems[target.loot], itemId: target.loot };
          newState.inventory = [...newState.inventory, lootItem];
          messages.push({ text: `💎 You looted: ${lootItem.name}!`, type: 'loot' });
        }

        newState = {
          ...newState,
          stateFlags: { ...newState.stateFlags, [defeatKey]: true },
          enemyHP: { ...newState.enemyHP, [enemyKey]: 0 },
        };
      } else {
        messages.push({ text: `🔊 Your sonic scream shatters ${formatEntityName(target.name)}'s ears! (${newHP} HP remaining)`, type: 'narrative' });
        newState = {
          ...newState,
          enemyHP: { ...newState.enemyHP, [enemyKey]: newHP },
        };
      }
    }
  }

  // Handle Fred Level 2/3 adjacent splash damage in Adventure Mode (works even if no enemy stands on Fred's exact tile)
  if (state.activeCharacter === 'fred' && state.characterLevel >= 2) {
    const splashDmg = state.characterLevel === 2 ? 1 : 3;
    const adjacent = getAdjacentTiles(state);

    adjacent.forEach(adj => {
      const adjEnemy = state.entities.find(e => e.x === adj.pos.x && e.y === adj.pos.y && !newState.stateFlags[`${e.id}_defeated`]);
      if (adjEnemy) {
        const enemyKey = adjEnemy.id;
        const eHP = newState.enemyHP[enemyKey] ?? adjEnemy.hp;
        const nextHP = Math.max(0, eHP - splashDmg);
        newState.enemyHP = { ...newState.enemyHP, [enemyKey]: nextHP };

        messages.push({ text: `🔊 Resonance splash deals ${splashDmg} damage to adjacent ${formatEntityName(adjEnemy.name)}!`, type: 'danger' });

        if (nextHP <= 0) {
          newState.stateFlags = { ...newState.stateFlags, [`${enemyKey}_defeated`]: true };
          messages.push({ text: describeEnemyDefeated(adjEnemy), type: 'loot' });

          // Handle Loot
          if (adjEnemy.loot && globalItems[adjEnemy.loot]) {
            const lootItem = { ...globalItems[adjEnemy.loot], itemId: adjEnemy.loot };
            newState.inventory = [...newState.inventory, lootItem];
            messages.push({ text: `💎 You looted: ${lootItem.name}!`, type: 'loot' });
          }
        }
      }
    });
  }

  // Scream effects on NPCs — advance dialogue
  if (tileData?.npc) {
    const npcKey = tileType;
    const dialogueStages = tileData.npc.dialogue || [];
    const currentStageIdx = state.npcStages[npcKey] || 0;
    const currentStage = dialogueStages[currentStageIdx];

    if (currentStage?.requiresScream) {
      const nextStageIdx = Math.min(currentStageIdx + 1, dialogueStages.length - 1);
      
      let finalFlags = { ...newState.stateFlags };
      let finalInventory = [...newState.inventory];
      let finalNpcStages = {
        ...newState.npcStages,
        [npcKey]: Math.min(nextStageIdx + 1, dialogueStages.length - 1)
      };

      const giveReward = (item, sourceName, uniqueKey) => {
        if (!finalFlags[uniqueKey]) {
          finalInventory.push(item);
          finalFlags[uniqueKey] = true;
          messages.push({ 
            text: `🎁 ${sourceName} gave you: ${item.name}!`, 
            type: 'loot' 
          });
          return true;
        }
        return false;
      };

      const nextStage = dialogueStages[nextStageIdx];

      // Handle Rewards (New format: givesItem)
      if (nextStage.givesItem) {
        const rewardKey = `reward_${npcKey}_stage${nextStageIdx}_item`;
        giveReward(
          { ...nextStage.givesItem },
          tileData.name || tileData.npc.name,
          rewardKey
        );
      }

      // Handle onComplete actions (Standard format)
      if (nextStage.onComplete) {
        const { action, itemId, flagSet, value, effect } = nextStage.onComplete;
        
        if (action === 'give_item' && itemId && globalItems[itemId]) {
          const rewardKey = `reward_${npcKey}_stage${nextStageIdx}_${itemId}`;
          giveReward(
            { ...globalItems[itemId], itemId },
            tileData.name || tileData.npc.name,
            rewardKey
          );
        }
        if (action === 'remove_item' && itemId) {
          finalInventory = finalInventory.filter(i => i.itemId !== itemId && i.name !== itemId);
          const itemName = globalItems[itemId]?.name || itemId;
          messages.push({ text: `The ${itemName} has been taken!`, type: 'warning' });
        }
        if (action === 'set_flag' && flagSet) {
          finalFlags[flagSet] = true;
        }
        if (action === 'damage_player' && value) {
          let finalDamage = value;
          if (newState.abilities?.some(a => a.id === 'bio_synthesizer')) {
             finalDamage = Math.max(1, finalDamage - 1);
             messages.push({ text: `✨ Your Bio-Synthesizer absorbed some of the impact!`, type: 'narrative' });
          }
          modifyPlayerHP(newState, -finalDamage, messages);
        }
        if (action === 'apply_effect_to_player' && effect) {
          if (!newState.activeEffects) newState.activeEffects = [];
          const alreadyActive = newState.activeEffects.some(e => e.type === effect.type);
          if (!alreadyActive) {
            newState.activeEffects = [...newState.activeEffects, { ...effect }];
            messages.push({ text: `⚠️ You are afflicted by ${effect.name}! (${effect.duration} turns)`, type: 'danger' });
          }
        }
      }

      // Handle direct setFlag
      if (nextStage.setFlag) {
        finalFlags[nextStage.setFlag] = true;
      }

      newState = {
        ...newState,
        inventory: finalInventory,
        stateFlags: finalFlags,
        npcStages: finalNpcStages,
      };

      messages.push({ text: getNPCDialogue(tileData.npc, nextStageIdx), type: 'dialogue', speaker: tileData.npc.name || tileData.npc.id || tileData.name });

      if (hasMoreDialogue(newState, npcKey)) {
        const npcName = tileData.npc.name || tileData.name || 'They';
        messages.push({
          text: `💬 ${npcName} has more to say — use TALK to keep talking!`,
          type: 'hint',
        });
      }
    }
  }

  return { state: newState, messages };
}

export function handleStare(state, direction, messages, globalItems = {}) {
  const isAdventureFreddista = state.activeCharacter === 'freddista';
  const isStoryCompanionFreddista = !state.generatedWorld && Boolean(state.stateFlags?.freddista_joined);

  if (!isAdventureFreddista && !isStoryCompanionFreddista) {
    messages.push({
      text: state.generatedWorld
        ? "Only Freddista has the terrifying killing stare ability!"
        : "Only Freddista has the Petrifying Stare! Find her in the Shoelace Forest to unlock it (or play as Freddista in Adventure Mode).",
      type: 'warning'
    });
    return { state, messages, turnConsumed: false };
  }

  if (!direction || !DIR_VECTORS[direction]) {
    messages.push({ text: "Stare where? Choose a direction: north, south, east, or west (e.g. 'stare north' or 'stare n').", type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  messages.push({ text: `👁️ Freddista narrows her heavy boots' eyelets, unleashing a piercing, petrifying glare ${direction}!`, type: 'scream' });

  let newState = { ...state };
  if (!newState.enemyHP) newState.enemyHP = {};

  const range = isAdventureFreddista ? (state.characterLevel || 1) : 2;
  const dmg = isAdventureFreddista ? 2 * range : 2;
  const { dx, dy } = DIR_VECTORS[direction];

  let hitTarget = false;
  const actedEnemyIds = [];

  for (let step = 1; step <= range; step++) {
    const tx = state.playerPosition.x + dx * step;
    const ty = state.playerPosition.y + dy * step;

    // Check bounds
    if (ty < 0 || ty >= state.room.grid.length || tx < 0 || tx >= state.room.grid[0].length) break;

    const tileType = getTileAt(state.room, tx, ty);
    const tileData = getTileData(state.room, tileType);
    if (tileType === 'wall' || (tileData && tileData.passable === false && !tileData.enemy)) {
      messages.push({ text: "Your stare hits a solid wall, leaving scorch marks on the plaster.", type: 'narrative' });
      break;
    }

    // Check for dynamic enemy entity at (tx, ty)
    const enemy = (state.entities || []).find(e => e.x === tx && e.y === ty && !newState.stateFlags[`${e.id}_defeated`]);
    if (enemy) {
      const enemyKey = enemy.id;
      const maxHP = enemy.maxHP ?? enemy.hp;
      const currentHP = newState.enemyHP[enemyKey] ?? enemy.hp;
      const nextHP = Math.max(0, currentHP - dmg);
      
      newState.enemyHP = { ...newState.enemyHP, [enemyKey]: nextHP };
      hitTarget = true;
      actedEnemyIds.push(enemyKey);

      messages.push({ text: `⚡ Direct hit! Your petrifying gaze strikes ${formatEntityName(enemy.name)}, dealing ${dmg} damage! (${nextHP}/${maxHP} HP remaining)`, type: 'danger' });

      if (nextHP <= 0) {
        newState.stateFlags = { ...newState.stateFlags, [`${enemyKey}_defeated`]: true };
        messages.push({ text: describeEnemyDefeated(enemy), type: 'loot' });

        // Handle Loot
        if (enemy.loot && globalItems[enemy.loot]) {
          const lootItem = { ...globalItems[enemy.loot], itemId: enemy.loot };
          newState.inventory = [...newState.inventory, lootItem];
          messages.push({ text: `💎 You looted: ${lootItem.name}!`, type: 'loot' });
        }
      } else {
        messages.push({ text: `${formatEntityName(enemy.name, true)} stands frozen in absolute terror, stunned!`, type: 'narrative' });
      }
      break; // Stare stops at the first enemy hit
    }

    // Also check for static enemy tiles in Story Mode
    const staticDefeatKey = tileType ? `${tileType.replace(/^enemy_/, '')}_defeated` : null;
    if (tileData?.enemy && staticDefeatKey && !newState.stateFlags[staticDefeatKey]) {
      const maxHP = tileData.enemy.maxHP ?? tileData.enemy.hp;
      const currentHP = newState.enemyHP[tileType] ?? tileData.enemy.hp;
      const nextHP = Math.max(0, currentHP - dmg);

      newState.enemyHP = { ...newState.enemyHP, [tileType]: nextHP };
      hitTarget = true;

      messages.push({ text: `⚡ Direct hit! Freddista's petrifying gaze strikes ${formatEntityName(tileData.enemy.name)}, dealing ${dmg} damage! (${nextHP}/${maxHP} HP remaining)`, type: 'danger' });

      if (nextHP <= 0) {
        newState.stateFlags = { ...newState.stateFlags, [staticDefeatKey]: true };
        messages.push({ text: describeEnemyDefeated(tileData.enemy), type: 'loot' });

        if (tileData.enemy.loot && globalItems[tileData.enemy.loot]) {
          const lootItem = { ...globalItems[tileData.enemy.loot], itemId: tileData.enemy.loot };
          newState.inventory = [...newState.inventory, lootItem];
          messages.push({ text: `💎 You looted: ${lootItem.name}!`, type: 'loot' });
        }
      } else {
        messages.push({ text: `${formatEntityName(tileData.enemy.name, true)} freezes under Freddista's intense glare!`, type: 'narrative' });
      }
      break;
    }
  }

  if (!hitTarget) {
    messages.push({ text: "Your gaze pierces the empty air, but nothing stands in its path.", type: 'narrative' });
  }

  return { state: newState, messages, actedEnemyIds };
}

export function handleDeduce(state, messages) {
  const isAdventureWilly = state.activeCharacter === 'willy';
  const isStoryCompanionWilly = !state.generatedWorld && Boolean(state.stateFlags?.willy_joined);

  if (!isAdventureWilly && !isStoryCompanionWilly) {
    messages.push({
      text: state.generatedWorld
        ? "Only Willy the Waffle has the deductive intelligence of an expired detective!"
        : "Only Willy the Waffle has the Deduce ability! Recruit him at Breakfastopia Gates to unlock it (or play as Willy in Adventure Mode).",
      type: 'warning'
    });
    return { state, messages, turnConsumed: false };
  }

  messages.push({ text: "🕵️‍♂️ Willy adjusts his spectacles, pulls out his trusty magnifying glass, and begins scanning the area for clues...", type: 'scream' });

  const lvl = isAdventureWilly ? (state.characterLevel || 1) : 2;
  const adjacent = getAdjacentTiles(state);

  messages.push({ text: "--- DEDUCTIVE ANALYSIS: SURROUNDINGS ---", type: 'system' });
  let foundClues = false;

  adjacent.forEach(adj => {
    const tileType = adj.type;
    const tileData = getTileData(state.room, tileType);
    
    // Check for chest/items
    const containerOpened = state.stateFlags[`room_${state.room.room_id}_tile_${tileType}_x${adj.pos.x}_y${adj.pos.y}_opened`] || state.stateFlags[`room_${state.room.room_id}_tile_${tileType}_opened`];
    if (tileData?.item && !containerOpened) {
      const itemLabel = tileData.item.name || tileData.item.contains?.name || tileData.name || 'something useful';
      messages.push({ text: `🔍 Clue: There is an unopened spot containing ${itemLabel} at coordinates (${adj.pos.x}, ${adj.pos.y}).`, type: 'loot' });
      foundClues = true;
    }
    
    // Check for exit
    if (tileType.startsWith('exit_') || tileData?.targetRoomId) {
      messages.push({ text: `🔍 Clue: A traversable exit winds towards the ${tileType.replace('exit_', '')} at (${adj.pos.x}, ${adj.pos.y}).`, type: 'narrative' });
      foundClues = true;
    }
  });

  // Check for adjacent enemies (dynamic entities or static enemy tiles) and boss NPCs
  (state.entities || []).forEach(entity => {
    const isDefeated = state.stateFlags[`${entity.id}_defeated`];
    if (!isDefeated) {
      const dist = Math.abs(entity.x - state.playerPosition.x) + Math.abs(entity.y - state.playerPosition.y);
      if (dist === 1) {
        messages.push({ text: `⚠️ Warning: A hostile ${formatEntityName(entity.name)} is patrolling adjacent at (${entity.x}, ${entity.y})!`, type: 'danger' });
        foundClues = true;
      }
    }
  });

  adjacent.forEach(adj => {
    const tData = getTileData(state.room, adj.type);
    if (tData?.enemy && !state.stateFlags[`${adj.type.replace(/^enemy_/, '')}_defeated`]) {
      messages.push({ text: `⚠️ Warning: ${formatEntityName(tData.enemy.name, true)} lurks adjacent at (${adj.pos.x}, ${adj.pos.y})!`, type: 'danger' });
      foundClues = true;
    }
    if ((adj.type === 'npc_barry' && !state.stateFlags?.barry_defeated) || (adj.type === 'barry' && !state.stateFlags?.barry_chasm)) {
      messages.push({ text: `⚡ Threat: Barry the Battery is blocking the path at (${adj.pos.x}, ${adj.pos.y})!`, type: 'danger' });
      foundClues = true;
    }
  });

  if (!foundClues) {
    messages.push({ text: "No immediate adjacent clues or hazards detected.", type: 'narrative' });
  }

  // Level 2 (and Story Mode companion): Reveal Enemy details
  if (lvl >= 2) {
    messages.push({ text: "--- DETECTIVE ANALYSIS: HOSTILE INTEL ---", type: 'system' });
    const activeEntities = (state.entities || []).filter(e => !state.stateFlags[`${e.id}_defeated`]);
    const staticEnemies = [];
    const bossThreats = [];

    (state.room?.grid || []).forEach((row, gy) => {
      row.forEach((tileKey, gx) => {
        const tData = getTileData(state.room, tileKey);
        if (tData?.enemy && !state.stateFlags[`${tileKey.replace(/^enemy_/, '')}_defeated`]) {
          staticEnemies.push({ key: tileKey, enemy: tData.enemy, x: gx, y: gy });
        }
        if ((tileKey === 'npc_barry' && !state.stateFlags?.barry_defeated) || (tileKey === 'barry' && !state.stateFlags?.barry_chasm)) {
          bossThreats.push({ key: tileKey, name: tData?.npc?.name || 'Barry the Battery', x: gx, y: gy });
        }
      });
    });

    if (activeEntities.length === 0 && staticEnemies.length === 0 && bossThreats.length === 0) {
      messages.push({ text: "Area secure. No hostiles detected in the room.", type: 'narrative' });
    } else {
      activeEntities.forEach(enemy => {
        const currentHP = state.enemyHP?.[enemy.id] ?? enemy.hp;
        const maxHP = enemy.maxHP ?? enemy.hp;
        messages.push({ text: `👾 ${enemy.name}: HP: ${currentHP}/${maxHP} // Weakness: Vulnerable to physical whacks and starchy shockwaves.`, type: 'danger' });
      });
      staticEnemies.forEach(({ key, enemy, x, y }) => {
        const currentHP = state.enemyHP?.[key] ?? enemy.hp;
        const maxHP = enemy.maxHP ?? enemy.hp;
        messages.push({ text: `👾 ${enemy.name} at (${x}, ${y}): HP: ${currentHP}/${maxHP} // Weakness: ${enemy.scream_vulnerable ? 'Vulnerable to Sonic Scream & melee attacks.' : 'Vulnerable to melee attacks.'}`, type: 'danger' });
      });
      bossThreats.forEach(({ name, x, y }) => {
        const statusNote = state.stateFlags?.barry_burned
          ? 'Overheating! TALK to him now!'
          : 'Puzzle boss! Follow Willy\'s clues and use the right tool instead of melee attacks.';
        messages.push({ text: `⚡ Boss Threat: ${name} at (${x}, ${y}) — ${statusNote}`, type: 'danger' });
      });
    }
  }

  // Level 3: Reveal Victory Room location (Adventure Mode)
  if (lvl >= 3) {
    messages.push({ text: "--- ULTIMATE DEDUCTION: ESCAPE PATHWAY ---", type: 'system' });
    if (state.generatedWorld) {
      const vRoomKey = Object.keys(state.generatedWorld).find(key => {
        const room = state.generatedWorld[key];
        return room.grid.some(row => row.includes('victory_portal'));
      });
      
      if (vRoomKey) {
        const vRoom = state.generatedWorld[vRoomKey];
        messages.push({ text: `🌟 ESP SENSORY: The cosmic escape portal is located in the room: "${vRoom.room_name}"!`, type: 'loot' });
      }
    }
  }

  return { state: state, messages, turnConsumed: false };
}

function handleAttack(state, messages, globalItems = {}) {
  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);
  
  // Find local entity at this position if no static enemy
  const entityEnemy = state.entities.find(e => e.x === state.playerPosition.x && e.y === state.playerPosition.y && !state.stateFlags[`${e.id}_defeated`]);

  if (!tileData?.enemy && !entityEnemy) {
    // Check if an undefeated enemy is adjacent so we can give helpful positioning guidance
    const adjEntity = (state.entities || []).find(e => {
      if (state.stateFlags[`${e.id}_defeated`]) return false;
      const dist = Math.abs(e.x - state.playerPosition.x) + Math.abs(e.y - state.playerPosition.y);
      return dist === 1;
    });
    let adjStaticEnemy = null;
    if (!adjEntity) {
      for (const adj of getAdjacentTiles(state)) {
        const adjData = getTileData(state.room, adj.type);
        if (adjData?.enemy && !state.stateFlags[`${adj.type.replace(/^enemy_/, '')}_defeated`]) {
          adjStaticEnemy = adjData.enemy;
          break;
        }
      }
    }
    const nearbyEnemy = adjEntity || adjStaticEnemy;
    if (nearbyEnemy) {
      const canUseStare = state.activeCharacter === 'freddista' || (!state.generatedWorld && Boolean(state.stateFlags?.freddista_joined));
      messages.push({
        text: `${formatEntityName(nearbyEnemy.name, true)} is nearby, not on your tile! Step onto its tile to ATTACK${canUseStare ? ', or use STARE in its direction' : ''}.`,
        type: 'warning'
      });
      return { state, messages, turnConsumed: false };
    }

    messages.push({ text: 'There\'s nothing to attack here. Save your energy.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  const target = entityEnemy || tileData.enemy;
  const targetId = entityEnemy ? entityEnemy.id : tileType.replace(/^enemy_/, '');
  const defeatKey = `${targetId}_defeated`;

  if (state.stateFlags[defeatKey]) {
    messages.push({ text: 'The enemy is already defeated. Move along.', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  const enemyKey = entityEnemy ? entityEnemy.id : tileType;
  const currentHP = state.enemyHP[enemyKey] ?? target.hp;
  
  let playerDamage = 1;
  if (state.activeEffects?.some(e => e.type === 'double_damage')) {
    playerDamage = 2;
  }
  
  const newEnemyHP = Math.max(0, currentHP - playerDamage);

  messages.push({ text: describeAttack(target, playerDamage, newEnemyHP), type: 'narrative' });

  let newState = {
    ...state,
    enemyHP: { ...state.enemyHP, [enemyKey]: newEnemyHP },
  };

  const actedEnemyIds = entityEnemy ? [entityEnemy.id] : [];

  if (newEnemyHP <= 0) {
    messages.push({ text: describeEnemyDefeated(target), type: 'loot' });
    
    // Handle Loot
    if (target.loot && globalItems[target.loot]) {
      const lootItem = { ...globalItems[target.loot], itemId: target.loot };
      newState.inventory = [...newState.inventory, lootItem];
      messages.push({ text: `💎 You looted: ${lootItem.name}!`, type: 'loot' });
    }

    newState = {
      ...newState,
      stateFlags: { ...newState.stateFlags, [defeatKey]: true },
    };
  } else {
    // Enemy counter-attacks (mutating newState so HP change persists; actedEnemyIds prevents double attack)
    modifyPlayerHP(newState, -target.damage, messages);
    messages.push({ text: describeEnemyAttacks(target), type: 'danger' });
  }

  return { state: newState, messages, actedEnemyIds };
}

function handleInventory(state, messages) {
  if (state.inventory.length === 0) {
    if (state.generatedWorld) {
      messages.push({ text: 'Your pockets are empty. Search chests or defeat enemies to scavenge items.', type: 'system' });
    } else {
      messages.push({ text: 'Your pockets are empty. Fred\'s pasta and potatoes are still missing.', type: 'system' });
    }
  } else {
    const grouped = [];
    state.inventory.forEach(item => {
      const existing = grouped.find(g => g.name === item.name);
      if (existing) {
        existing.count += 1;
      } else {
        grouped.push({ ...item, count: 1 });
      }
    });

    const items = grouped.map(i => {
      const countStr = i.count > 1 ? ` (x${i.count})` : '';
      return `  • ${i.name}${countStr} (${i.type}): ${i.description || 'No description available.'}`;
    }).join('\n');
    messages.push({ text: `Inventory:\n${items}`, type: 'system' });
  }
  return { state, messages };
}

function handleUse(state, itemTarget, messages, globalItems = {}) {
  if (!itemTarget) {
    messages.push({ text: 'Use what? Try: use <item>', type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  // Find item in inventory (accepts human name, itemId, underscore/space normalized forms, or item type)
  const rawQuery = itemTarget.toLowerCase().trim();
  const normalizedQuery = rawQuery.replace(/_/g, ' ');
  const itemIndex = state.inventory.findIndex(i => {
    const nameLower = (i.name || '').toLowerCase();
    const idLower = (i.itemId || '').toLowerCase();
    const idSpaced = idLower.replace(/_/g, ' ');
    const typeLower = (i.type || '').toLowerCase();
    return (
      nameLower.includes(rawQuery) ||
      nameLower.includes(normalizedQuery) ||
      (idLower && (idLower === rawQuery || idLower.includes(rawQuery) || idSpaced.includes(normalizedQuery))) ||
      typeLower === rawQuery
    );
  });

  if (itemIndex === -1) {
    messages.push({ text: `You don't have a "${itemTarget}" in your inventory.`, type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  const item = state.inventory[itemIndex];
  if (!item.onUse) {
    const conquest = getConquestForItem(item);
    if (conquest) {
      messages.push({
        text: `🏆 ${item.name} is a Conquest ingredient for "${conquest.name}"! Collect ${conquest.requiredItemNames.join(', ')} to unlock ${conquest.ability.name} automatically.`,
        type: 'hint'
      });
      return { state, messages, turnConsumed: false };
    }
    messages.push({ text: `You can't think of a way to use ${formatEntityName(item.name)} right now.`, type: 'system' });
    return { state, messages, turnConsumed: false };
  }

  const { action, value, target, flagSet, successMessage, failureMessage, consume } = item.onUse;
  let newState = { ...state };
  let usedSuccessfully = false;

  switch (action) {
    case 'heal': {
      const healAmount = value || 0;
      // Boost maxHP if the heal amount is higher than current maxHP (e.g., Ultra Golden Potato)
      if (healAmount > newState.maxHP) {
        newState.maxHP = healAmount;
      }
      const actualHealed = modifyPlayerHP(newState, healAmount, messages);
      if (healAmount >= 50) {
        messages.push({
          text: successMessage || `You consume the ${item.name}. Pure starchy energy surges through you — HP fully restored (${newState.playerHP}/${newState.maxHP} HP)!`,
          type: 'hint'
        });
      } else if (actualHealed <= 0) {
        messages.push({
          text: `You eat the ${item.name}, though your HP is already full (${newState.playerHP}/${newState.maxHP} HP)!`,
          type: 'hint'
        });
      } else if (newState.playerHP >= newState.maxHP) {
        messages.push({
          text: `You devour the ${item.name}! +${actualHealed} HP restored — HP is now full (${newState.playerHP}/${newState.maxHP} HP)!`,
          type: 'hint'
        });
      } else {
        messages.push({
          text: `You devour the ${item.name}! +${actualHealed} HP restored (${newState.playerHP}/${newState.maxHP} HP)!`,
          type: 'hint'
        });
      }
      usedSuccessfully = true;
      break;
    }

    case 'heal_and_cleanse': {
      const cleanseHeal = value || 0;
      const actualHealed = modifyPlayerHP(newState, cleanseHeal, messages);
      // Clear all active debuffs
      newState.activeEffects = [];
      messages.push({
        text: `You use the ${item.name}! +${actualHealed} HP restored (${newState.playerHP}/${newState.maxHP} HP), and all debuffs are cleared!`,
        type: 'loot'
      });
      usedSuccessfully = true;
      break;
    }

    case 'unlock': {
      // Check if player is on OR adjacent to the target tile
      const adjacentUnlocked = getAdjacentTiles(state);
      const isNearTargetUnlocked = adjacentUnlocked.some(tile => tile.type === target) || getCurrentTile(state) === target;
      
      if (isNearTargetUnlocked) {
        newState.stateFlags = { ...state.stateFlags, [flagSet]: true };
        messages.push({ text: successMessage || `You use ${formatEntityName(item.name)} to unlock the way!`, type: 'loot' });
        usedSuccessfully = true;
      } else {
        messages.push({ text: failureMessage || `There's nothing to unlock with ${formatEntityName(item.name)} here. Try standing closer to it.`, type: 'warning' });
      }
      break;
    }

    case 'set_flag':
      newState.stateFlags = { ...state.stateFlags, [flagSet]: true };
      messages.push({ text: successMessage || `Spirit of investigation! Flag '${flagSet}' set.`, type: 'hint' });
      usedSuccessfully = true;
      break;

    case 'grant_ability':
      if (!newState.abilities) newState.abilities = [];
      if (!newState.abilities.includes(item.onUse.abilityId)) {
        newState.abilities.push(item.onUse.abilityId);
        messages.push({ text: successMessage || `✨ You have learned a new ability: ${item.onUse.abilityName || item.onUse.abilityId}!`, type: 'loot' });
        usedSuccessfully = true;
      } else {
        messages.push({ text: `You already know the ${item.onUse.abilityName || item.onUse.abilityId} ability.`, type: 'system' });
      }
      break;

    case 'apply_effect':
      if (!newState.activeEffects) newState.activeEffects = [];
      newState.activeEffects.push({ ...item.onUse.effect });
      messages.push({ text: successMessage || `✨ You are now under the effect of ${item.onUse.effect.name}!`, type: 'loot' });
      usedSuccessfully = true;
      break;

    case 'teleport':
      if (item.onUse.targetRoomId) {
        const nextRoomData = getRoomData(item.onUse.targetRoomId);
        if (nextRoomData) {
          newState = {
            ...newState,
            room: nextRoomData,
            playerPosition: item.onUse.targetPosition || { ...nextRoomData.player_start },
            entities: (nextRoomData.entities || []).map(e => ({ ...e }))
          };
          messages.push({ text: successMessage || `🌀 Space-time ripples... you arrive at ${nextRoomData.room_name}!`, type: 'narrative' });
          usedSuccessfully = true;
        } else {
          messages.push({ text: "The magic flickers... destination unknown.", type: 'warning' });
        }
      }
      break;

    case 'damage_enemy': {
      // DYNAMIC TARGETING: If no target specified, or if we want to be flexible, find enemies in room
      let finalTarget = target;
      
      // 1. Look for entities or NPCs matching the target
      let targetEntity = null;
      if (finalTarget) {
        // Look for entities
        targetEntity = state.entities.find(e => 
          e.id === finalTarget || 
          e.name.toLowerCase().includes(finalTarget.toLowerCase())
        );

        // Look for NPCs on current or adjacent tiles
        if (!targetEntity) {
          const checkTiles = [
            { x: state.playerPosition.x, y: state.playerPosition.y, type: getCurrentTile(state) },
            ...getAdjacentTiles(state)
          ];
          
          for (const t of checkTiles) {
            const tData = getTileData(state.room, t.type);
            if (tData?.npc && (t.type === finalTarget || tData.npc.name.toLowerCase().includes(finalTarget.toLowerCase()))) {
              targetEntity = { ...tData.npc, id: t.type, isNpc: true };
              break;
            }
          }
        }
      } else {
        // Auto-target closest enemy if no target specified
        const potentialTargets = [];
        state.room.grid.forEach((row, y) => {
          row.forEach((tile, x) => {
            if (tile.startsWith('enemy_') && !state.stateFlags[`${tile.replace(/^enemy_/, '')}_defeated`]) {
              potentialTargets.push({ type: tile, x, y });
            }
          });
        });
        
        if (potentialTargets.length > 0) {
          const px = state.playerPosition.x;
          const py = state.playerPosition.y;
          potentialTargets.sort((a,b) => (Math.abs(a.x-px)+Math.abs(a.y-py)) - (Math.abs(b.x-px)+Math.abs(b.y-py)));
          finalTarget = potentialTargets[0].type;
          const tData = getTileData(state.room, finalTarget);
          targetEntity = { ...tData.enemy, id: finalTarget };
        }
      }

      if (targetEntity) {
        if (flagSet === 'barry_burned' && state.stateFlags?.barry_burned) {
          messages.push({
            text: "🔥 Barry's casing is already smoking and overheating! Step up and TALK to Barry to finish the encounter!",
            type: 'hint'
          });
          usedSuccessfully = false;
          break;
        }

        // Apply flag if specified (e.g. for boss triggers like Barry)
        if (flagSet) {
          newState.stateFlags = { ...newState.stateFlags, [flagSet]: true };
        }

        // Deal damage if it's a standard enemy with HP
        if (!targetEntity.isNpc && targetEntity.hp !== undefined) {
          const enemyKeyName = targetEntity.id;
          const maxHpVal = targetEntity.maxHP ?? targetEntity.hp;
          const currentHpVal = state.enemyHP[enemyKeyName] ?? targetEntity.hp;
          const dmgVal = value || 1;
          const nextHpVal = Math.max(0, currentHpVal - dmgVal);
          newState.enemyHP = { ...newState.enemyHP, [enemyKeyName]: nextHpVal };
          
          if (nextHpVal <= 0) {
            newState.stateFlags = { ...newState.stateFlags, [`${enemyKeyName.replace(/^enemy_/, '')}_defeated`]: true };
            messages.push({ text: describeEnemyDefeated(targetEntity), type: 'loot' });

            // Handle Loot
            if (targetEntity.loot && globalItems[targetEntity.loot]) {
              const lootItem = { ...globalItems[targetEntity.loot], itemId: targetEntity.loot };
              newState.inventory = [...newState.inventory, lootItem];
              messages.push({ text: `💎 You looted: ${lootItem.name}!`, type: 'loot' });
            }
          } else {
            messages.push({
              text: `${formatEntityName(targetEntity.name, true)} takes ${dmgVal} damage! (${nextHpVal}/${maxHpVal} HP remaining)`,
              type: 'narrative'
            });
          }
        }

        messages.push({ text: successMessage || `You use ${formatEntityName(item.name)} on ${formatEntityName(targetEntity.name)}!`, type: 'loot' });
        usedSuccessfully = true;
        if (consume) {
          newState.inventory = state.inventory.filter((_, i) => i !== itemIndex);
        }
      } else {
        messages.push({ text: failureMessage || `There's no ${finalTarget || 'target'} to use this on here.`, type: 'warning' });
      }
      break;
    }

    default:
      messages.push({ text: 'That item doesn\'t seem to do anything useful.', type: 'system' });
      break;
  }

  if (usedSuccessfully && consume) {
    newState.inventory = state.inventory.filter((_, i) => i !== itemIndex);
  }

  return { state: newState, messages, turnConsumed: usedSuccessfully };
}

function handleHelp(state, messages) {
  const lines = getHelpText(state).map(h => `  ${h.cmd.padEnd(24)} ${h.desc}`);
  messages.push({
    text: `Available Commands:\n${lines.join('\n')}`,
    type: 'system'
  });
  return { state, messages, turnConsumed: false };
}

// ── Enemy Combat Logic ────────────────────────────────

/**
 * Process attacks from all enemies on the same tile as the player.
 * Used for idle timers.
 */
export function getEnemyIdleAttacks(state) {
  const messages = [];
  let newState = { ...state };
  const playerPos = state.playerPosition;

  // Check the current tile for an enemy
  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);
  const entityEnemy = state.entities.find(e => e.x === playerPos.x && e.y === playerPos.y && !state.stateFlags[`${e.id}_defeated`]);

  const enemy = entityEnemy || (tileData?.enemy && !state.stateFlags[`${tileType.replace(/^enemy_/, '')}_defeated`] ? tileData.enemy : null);

  if (enemy) {
    // Player is at risk! Deal damage.
    let damage = enemy.damage || 1;
    
    if (newState.abilities?.some(a => a.id === 'bio_synthesizer')) {
      damage = Math.max(1, damage - 1);
      messages.push({ text: `✨ Your Bio-Synthesizer absorbed some of the impact!`, type: 'narrative' });
    }
    
    modifyPlayerHP(newState, -damage, messages);
    
    messages.push({ 
      text: `[IDLE WARNING] ${formatEntityName(enemy.name, true)} bites you while you stand still!`, 
      type: 'danger' 
    });
    messages.push({ 
      text: describeEnemyAttacks(enemy), 
      type: 'danger' 
    });
  }

  return { state: newState, messages };
}

// ── Public Utilities ──────────────────────────────────

/**
 * Get available contextual actions for the current tile.
 */
export function getAvailableActions(state) {
  const tileType = getCurrentTile(state);
  const tileData = getTileData(state.room, tileType);
  const actions = ['look', 'move'];

  if (!state.activeCharacter || state.activeCharacter === 'fred') {
    actions.push('scream');
  } else if (state.activeCharacter === 'freddista') {
    actions.push('stare');
  } else if (state.activeCharacter === 'willy') {
    actions.push('deduce');
  }

  // Story Mode companion abilities once recruited
  if (!state.generatedWorld) {
    if (state.stateFlags?.freddista_joined && !actions.includes('stare')) {
      actions.push('stare');
    }
    if (state.stateFlags?.willy_joined && !actions.includes('deduce')) {
      actions.push('deduce');
    }
  }

  // Context-specific custom actions
  if (state.room?.room_id === 'lava_chasms') {
    actions.push('lah');
  }
  if (state.activeCharacter === 'banana' && state.room?.room_id === 'apple_swamp' && state.playerPosition.x === 2 && state.playerPosition.y === 2) {
    actions.push('bridge');
  }

  // Check for entities at current position
  const entityEnemy = state.entities.find(e => e.x === state.playerPosition.x && e.y === state.playerPosition.y && !state.stateFlags[`${e.id}_defeated`]);

  const tileVisibleForInteraction = isTileVisible(tileData, state, 'interaction');
  if (tileData?.npc && tileVisibleForInteraction) actions.push('talk');
  if (tileData?.npc?.trades && tileVisibleForInteraction) actions.push('trade');
  const hasInteract = tileData?.item || tileData?.onInteract || tileData?.interactionVerb;
  const isOpened = state.stateFlags[`room_${state.room.room_id}_tile_${tileType}_x${state.playerPosition.x}_y${state.playerPosition.y}_opened`];
  const hasMatchingAltInteract = Boolean(
    tileData?.alt_onInteract?.some(alt => {
      const req = alt.requiredFlag;
      const neg = req.startsWith('!');
      const key = neg ? req.substring(1) : req;
      const val = !!state.stateFlags?.[key];
      return neg ? !val : val;
    })
  );
  if (hasInteract && tileVisibleForInteraction && (!tileData?.item || !isOpened || hasMatchingAltInteract)) actions.push('interact');
  if ((tileData?.enemy && !state.stateFlags[`${tileType.replace(/^enemy_/, '')}_defeated`]) || entityEnemy) {
    actions.push('attack');
  }
  if (state.inventory && state.inventory.length > 0) {
    actions.push('use');
  }

  return actions;
}

/**
 * Get the initial welcome messages for the game.
 */
export function getWelcomeMessages(roomData) {
  return [
    { text: getWelcomeMessage(), type: 'system' },
    { text: describeRoom(roomData, roomData.state_flags), type: 'narrative' },

    { text: describeTile(
        roomData.grid[roomData.player_start.y][roomData.player_start.x],
        roomData.tiles[roomData.grid[roomData.player_start.y][roomData.player_start.x]],
        { stateFlags: roomData.state_flags },
        roomData.tiles,
        roomData.room_id
      ), type: 'narrative' },
  ];
}
export class RoomEngine {
  /**
   * @param {object} store - Zustand store created by createStore()
   * @param {object} worldData - Loaded world data JSON
   */
  constructor(store, worldData) {
    this.store = store;
    this.worldData = worldData;
    const state = this.store.getState();
    if (!state.room) {
      const initState = initGameState(this.worldData);
      this.store.setState(initState);
    }
  }

  /**
   * Process a command string using the engine logic.
   * Updates store state and returns result { state, messages }.
   */
  processCommand(command) {
    const current = this.store.getState();
    const result = processCommand(current, command);
    this.store.setState(result.state);
    return result;
  }
}

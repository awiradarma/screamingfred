/**
 * commandParser.js
 * Pure-function command parser for the MUD text adventure.
 * Accepts raw user input, returns structured { action, target, raw } object.
 */

const DIRECTION_ALIASES = {
  n: 'north', north: 'north', up: 'north',
  s: 'south', south: 'south', down: 'south',
  e: 'east',  east: 'east',  right: 'east',
  w: 'west',  west: 'west',  left: 'west',
};

const ACTION_ALIASES = {
  look:     'look',     l: 'look',     examine: 'look',
  move:     'move',     go: 'move',    walk: 'move',
  interact: 'interact', open: 'interact', search: 'interact', touch: 'interact',
  scream:   'scream',   yell: 'scream', shout: 'scream',
  inventory:'inventory', i: 'inventory', items: 'inventory',
  help:     'help',     '?': 'help',   commands: 'help',
  talk:     'talk',     speak: 'talk',  chat: 'talk',
  attack:   'attack',   hit: 'attack',  fight: 'attack',
  use:      'use',      apply: 'use',   consume: 'use',
  stare:    'stare',    glare: 'stare', gaze: 'stare',
  deduce:   'deduce',   magnify: 'deduce', scan: 'deduce',
  lah:      'lah',
  bridge:   'bridge',   lay: 'bridge',
  hint:     'hint',     clue: 'hint',  tip: 'hint',
};

/**
 * Parse raw text input into a structured command object.
 * @param {string} rawInput - The player's typed input
 * @returns {{ action: string, target: string|null, raw: string }}
 */
export function parseCommand(rawInput) {
  const raw = rawInput.trim();
  if (!raw) return { action: 'empty', target: null, raw };

  const parts = raw.toLowerCase().split(/\s+/);
  const firstWord = parts[0];
  const rest = parts.slice(1).join(' ') || null;

  // Check if it's a bare direction shortcut (e.g., just "n" or "north")
  if (DIRECTION_ALIASES[firstWord] && parts.length === 1) {
    return { action: 'move', target: DIRECTION_ALIASES[firstWord], raw };
  }

  // Resolve the action
  const action = ACTION_ALIASES[firstWord] || 'unknown';

  // If it's a move or stare command, resolve the direction target
  if ((action === 'move' || action === 'stare') && rest) {
    const dir = DIRECTION_ALIASES[rest];
    return { action, target: dir || rest, raw };
  }

  return { action, target: rest, raw };
}

/**
 * Returns the list of available commands with descriptions for the help screen.
 * When `state` is provided, hides character-specific abilities (`stare`, `deduce`)
 * until they are actually usable (companion recruited in Story Mode or active in Adventure Mode).
 */
export function getHelpText(state = null) {
  const baseCommands = [
    { cmd: 'look / l',               desc: 'Examine your current surroundings' },
    { cmd: 'move <dir> / n/s/e/w',   desc: 'Move north, south, east, or west' },
    { cmd: 'interact <object>',      desc: 'Interact with an object on your tile' },
    { cmd: 'talk',                   desc: 'Talk to an NPC on your tile' },
    { cmd: 'use <item>',             desc: 'Use an item from your inventory' },
    { cmd: 'scream',                 desc: 'Use Fred\'s Sonic Scream ability' },
    { cmd: 'attack',                 desc: 'Attack an enemy on your tile' },
    { cmd: 'inventory / i',          desc: 'Check your inventory' },
  ];

  const canUseStare = !state
    || state.activeCharacter === 'freddista'
    || (!state.generatedWorld && Boolean(state.stateFlags?.freddista_joined));
  const canUseDeduce = !state
    || state.activeCharacter === 'willy'
    || (!state.generatedWorld && Boolean(state.stateFlags?.willy_joined));

  if (canUseStare) {
    baseCommands.push({
      cmd: 'stare <dir>',
      desc: state?.generatedWorld
        ? 'Freddista\'s directional petrifying stare'
        : 'Call on Freddista\'s directional petrifying stare (e.g. stare north)',
    });
  }
  if (canUseDeduce) {
    baseCommands.push({
      cmd: 'deduce',
      desc: state?.generatedWorld
        ? 'Willy\'s clue & room deduction scan'
        : 'Ask Willy to scan the room for clues, items, and enemies',
    });
  }

  baseCommands.push({ cmd: 'hint', desc: 'Get a helpful hint for your current room or quest' });
  baseCommands.push({ cmd: 'help / ?', desc: 'Show this help message' });
  return baseCommands;
}

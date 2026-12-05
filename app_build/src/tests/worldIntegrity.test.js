import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import worldData, {
  worldCoordinateRegistry,
  getRoomData,
  getRoomAt,
  isValidCoordinate,
} from '../data/worldData.js';
import itemsData from '../data/items.json' with { type: 'json' };
import { validateRoom } from '../utils/roomSchema.js';
import { CONQUEST_REWARDS, applyConquestRewards } from '../engine/gameRules.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');

/**
 * Load all raw (unpreprocessed) room JSON files from src/data/ (excluding items.json).
 */
function loadRawRoomFiles() {
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'items.json')
    .sort();

  const rawRooms = {};
  for (const file of files) {
    const id = file.replace(/\.json$/, '');
    rawRooms[id] = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
  }
  return rawRooms;
}

const RAW_ROOMS = loadRawRoomFiles();
const RAW_ROOM_IDS = Object.keys(RAW_ROOMS).sort();
const WORLD_ROOM_IDS = Object.keys(worldData).sort();

/**
 * Interior sub-rooms inside the mechanical typewriter use a narrow 3x5 corridor
 * grid and omit `world_coord` (they are not plotted on the 30x30 world grid).
 */
const NARROW_CORRIDOR_ROOMS = new Set([
  'typewriter_deadend',
  'typewriter_keys',
  'typewriter_ribbon',
]);

/**
 * Intentional one-way story portals where the destination does not link directly back.
 */
const KNOWN_ONE_WAY_EXITS = new Set([
  'forest_exit -> forest_creek',
  'lava_chasms -> land_of_creativity',
  'land_of_creativity -> bridge_of_blah',
]);

/**
 * Collect every obtainable item object across worldData (tile items, containers,
 * NPC dialogue `givesItem`/`onComplete`, shop trades, enemy loot, and entity loot).
 */
function collectObtainableItems() {
  const obtainable = [];

  for (const [roomId, room] of Object.entries(worldData)) {
    for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
      // Direct tile item or container item
      if (tile.item) {
        const payload = tile.item.contains ?? tile.item;
        if (payload && (payload.itemId || payload.name)) {
          obtainable.push({
            itemId: payload.itemId || null,
            name: payload.name || (payload.itemId ? itemsData[payload.itemId]?.name : null),
            source: `${roomId}.tiles.${tileKey}.item`,
          });
        }
      }

      // NPC dialogue rewards & shop trade outputs
      if (tile.npc) {
        for (const [idx, stage] of (tile.npc.dialogue || []).entries()) {
          if (typeof stage.givesItem === 'string') {
            obtainable.push({
              itemId: stage.givesItem,
              name: itemsData[stage.givesItem]?.name || null,
              source: `${roomId}.tiles.${tileKey}.npc.dialogue[${idx}].givesItem`,
            });
          } else if (stage.givesItem && typeof stage.givesItem === 'object') {
            obtainable.push({
              itemId: stage.givesItem.itemId || null,
              name: stage.givesItem.name || itemsData[stage.givesItem.itemId]?.name || null,
              source: `${roomId}.tiles.${tileKey}.npc.dialogue[${idx}].givesItem`,
            });
          }

          if (stage.onComplete?.action === 'give_item' && stage.onComplete.itemId) {
            obtainable.push({
              itemId: stage.onComplete.itemId,
              name:
                stage.onComplete.name ||
                itemsData[stage.onComplete.itemId]?.name ||
                null,
              source: `${roomId}.tiles.${tileKey}.npc.dialogue[${idx}].onComplete`,
            });
          }
        }

        for (const trade of tile.npc.trades || []) {
          if (trade.receive?.type === 'item' && trade.receive.itemId) {
            obtainable.push({
              itemId: trade.receive.itemId,
              name:
                trade.receive.name ||
                itemsData[trade.receive.itemId]?.name ||
                null,
              source: `${roomId}.tiles.${tileKey}.npc.trades[${trade.id}].receive`,
            });
          }
        }
      }

      // Enemy tile loot (if present)
      if (tile.enemy?.loot) {
        const lootItems = Array.isArray(tile.enemy.loot)
          ? tile.enemy.loot
          : [tile.enemy.loot];
        for (const loot of lootItems) {
          const itemId = typeof loot === 'string' ? loot : loot.itemId || null;
          const name =
            typeof loot === 'string'
              ? itemsData[loot]?.name || null
              : loot.name || itemsData[loot.itemId]?.name || null;
          obtainable.push({
            itemId,
            name,
            source: `${roomId}.tiles.${tileKey}.enemy.loot`,
          });
        }
      }
    }

    // Entity loot (if present)
    for (const entity of room.entities || []) {
      if (entity.loot) {
        const lootItems = Array.isArray(entity.loot) ? entity.loot : [entity.loot];
        for (const loot of lootItems) {
          const itemId = typeof loot === 'string' ? loot : loot.itemId || null;
          const name =
            typeof loot === 'string'
              ? itemsData[loot]?.name || null
              : loot.name || itemsData[loot.itemId]?.name || null;
          obtainable.push({
            itemId,
            name,
            source: `${roomId}.entities[${entity.id}].loot`,
          });
        }
      }
    }
  }

  return obtainable;
}

describe('Tier 1: World & Data Integrity', () => {
  describe('1. Room JSON inventory & worldData exports', () => {
    it('exports every room JSON file in src/data/ (excluding items.json) in worldData', () => {
      expect(RAW_ROOM_IDS.length).toBeGreaterThan(0);
      expect(WORLD_ROOM_IDS).toEqual(RAW_ROOM_IDS);
    });

    it('matches every room room_id to its worldData key and filename', () => {
      const mismatches = [];
      for (const id of RAW_ROOM_IDS) {
        if (RAW_ROOMS[id].room_id !== id) {
          mismatches.push(`raw ${id}.json has room_id="${RAW_ROOMS[id].room_id}"`);
        }
        if (worldData[id]?.room_id !== id) {
          mismatches.push(`worldData.${id} has room_id="${worldData[id]?.room_id}"`);
        }
      }
      expect(mismatches).toEqual([]);
    });

    it('resolves every room via getRoomData and returns null for unknown IDs', () => {
      for (const id of WORLD_ROOM_IDS) {
        expect(getRoomData(id)).toBe(worldData[id]);
      }
      expect(getRoomData('nonexistent_room_id')).toBeNull();
    });

    it('makes every room in worldData reachable from freds_house via transitions', () => {
      const visited = new Set();
      const queue = ['freds_house'];

      while (queue.length > 0) {
        const currentId = queue.shift();
        if (visited.has(currentId) || !worldData[currentId]) continue;
        visited.add(currentId);

        const room = worldData[currentId];
        for (const tile of Object.values(room.tiles || {})) {
          if (
            tile.targetRoomId &&
            tile.targetRoomId !== 'victory_exit' &&
            worldData[tile.targetRoomId] &&
            !visited.has(tile.targetRoomId)
          ) {
            queue.push(tile.targetRoomId);
          }
        }
      }

      const unreachable = WORLD_ROOM_IDS.filter((id) => !visited.has(id));
      expect(unreachable).toEqual([]);
    });
  });

  describe('2. Room schema validation (validateRoom)', () => {
    it('passes validateRoom for every standard 5x5 room (both raw JSON and preprocessed worldData)', () => {
      const failures = [];

      for (const id of WORLD_ROOM_IDS) {
        if (NARROW_CORRIDOR_ROOMS.has(id)) continue;

        const rawResult = validateRoom(RAW_ROOMS[id]);
        if (!rawResult.valid) {
          failures.push({ roomId: id, stage: 'raw', errors: rawResult.errors });
        }

        const processedResult = validateRoom(worldData[id]);
        if (!processedResult.valid) {
          failures.push({ roomId: id, stage: 'processed', errors: processedResult.errors });
        }
      }

      expect(failures).toEqual([]);
    });

    it('validates narrow-corridor typewriter rooms structurally (5x3 grid, defined tiles, metadata, player_start)', () => {
      for (const id of NARROW_CORRIDOR_ROOMS) {
        const room = worldData[id];
        expect(room, `Missing room ${id}`).toBeDefined();
        expect(room.room_name).toBeTruthy();
        expect(room.theme).toBeTruthy();
        expect(room.grid).toHaveLength(5);

        room.grid.forEach((row, y) => {
          expect(row, `${id} row ${y}`).toHaveLength(3);
          row.forEach((tileKey, x) => {
            expect(
              room.tiles[tileKey],
              `${id} undefined tile "${tileKey}" at (${x},${y})`
            ).toBeDefined();
          });
        });

        expect(room.player_start).toBeDefined();
        expect(room.player_start.x).toBeGreaterThanOrEqual(0);
        expect(room.player_start.x).toBeLessThan(3);
        expect(room.player_start.y).toBeGreaterThanOrEqual(0);
        expect(room.player_start.y).toBeLessThan(5);

        // Confirm validateRoom only flags the known narrow-corridor width and omitted world_coord
        const validation = validateRoom(room);
        expect(validation.valid).toBe(false);
        expect(validation.errors).toEqual([
          "Missing 'world_coord'",
          'Row 0 must have exactly 5 columns',
          'Row 1 must have exactly 5 columns',
          'Row 2 must have exactly 5 columns',
          'Row 3 must have exactly 5 columns',
          'Row 4 must have exactly 5 columns',
        ]);
      }
    });

    it('ensures every hiddenTileType references a tile defined in the same room', () => {
      const brokenRefs = [];
      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          if (tile.hiddenTileType && !room.tiles[tile.hiddenTileType]) {
            brokenRefs.push(`${roomId}.tiles.${tileKey}.hiddenTileType="${tile.hiddenTileType}"`);
          }
        }
      }
      expect(brokenRefs).toEqual([]);
    });

    it('ensures every room entity is within grid bounds and has positive HP', () => {
      const entityIssues = [];
      for (const [roomId, room] of Object.entries(worldData)) {
        const height = room.grid.length;
        for (const entity of room.entities || []) {
          const width = room.grid[entity.y]?.length ?? 0;
          if (
            typeof entity.x !== 'number' ||
            typeof entity.y !== 'number' ||
            entity.y < 0 ||
            entity.y >= height ||
            entity.x < 0 ||
            entity.x >= width
          ) {
            entityIssues.push(`${roomId}:${entity.id} out of bounds (${entity.x},${entity.y})`);
          }
          if (typeof entity.hp !== 'number' || entity.hp <= 0) {
            entityIssues.push(`${roomId}:${entity.id} invalid hp=${entity.hp}`);
          }
        }
      }
      expect(entityIssues).toEqual([]);
    });
  });

  describe('3. worldCoordinateRegistry consistency', () => {
    it('maps every coordinate key to a valid in-bounds coord and existing room with matching world_coord', () => {
      const issues = [];

      for (const [coordKey, roomId] of Object.entries(worldCoordinateRegistry)) {
        if (!/^-?\d+,-?\d+,-?\d+$/.test(coordKey)) {
          issues.push(`Invalid coord key format: "${coordKey}"`);
          continue;
        }

        const [x, y, z] = coordKey.split(',').map(Number);
        if (!isValidCoordinate(x, y, z)) {
          issues.push(`Coord "${coordKey}" (${roomId}) is out of world bounds`);
        }

        const room = worldData[roomId];
        if (!room) {
          issues.push(`Coord "${coordKey}" points to missing room "${roomId}"`);
          continue;
        }

        if (room.world_coord !== coordKey) {
          issues.push(
            `Coord mismatch for "${roomId}": registry has "${coordKey}", room has "${room.world_coord}"`
          );
        }

        if (getRoomAt(x, y, z) !== room) {
          issues.push(`getRoomAt(${x}, ${y}, ${z}) did not return worldData.${roomId}`);
        }
      }

      expect(issues).toEqual([]);
    });

    it('registers every room that declares world_coord with no duplicate coordinates', () => {
      const seenCoords = new Map();
      const missingFromRegistry = [];
      const duplicates = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        if (!room.world_coord) {
          expect(
            NARROW_CORRIDOR_ROOMS.has(roomId),
            `Unexpected room without world_coord: ${roomId}`
          ).toBe(true);
          continue;
        }

        if (seenCoords.has(room.world_coord)) {
          duplicates.push(
            `Duplicate world_coord "${room.world_coord}" shared by ${seenCoords.get(room.world_coord)} and ${roomId}`
          );
        } else {
          seenCoords.set(room.world_coord, roomId);
        }

        if (worldCoordinateRegistry[room.world_coord] !== roomId) {
          missingFromRegistry.push(`${roomId} (${room.world_coord})`);
        }
      }

      expect(duplicates).toEqual([]);
      expect(missingFromRegistry).toEqual([]);
    });
  });

  describe('4. Exit & transition integrity', () => {
    it('ensures every tile targetRoomId points to a real room (excluding victory_exit) and appears on the grid', () => {
      const brokenTargets = [];
      const unplacedExits = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          if (!tile.targetRoomId || tile.targetRoomId === 'victory_exit') continue;

          if (!worldData[tile.targetRoomId]) {
            brokenTargets.push(`${roomId}.${tileKey} -> ${tile.targetRoomId}`);
          }

          const appearsOnGrid = room.grid.some((row) => row.includes(tileKey));
          if (!appearsOnGrid) {
            unplacedExits.push(`${roomId}.${tileKey} -> ${tile.targetRoomId}`);
          }
        }
      }

      expect(brokenTargets).toEqual([]);
      expect(unplacedExits).toEqual([]);
    });

    it('ensures every transition targetPosition is within the target room grid bounds', () => {
      const outOfBounds = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          if (!tile.targetRoomId || tile.targetRoomId === 'victory_exit') continue;

          const targetRoom = worldData[tile.targetRoomId];
          if (!targetRoom) continue;

          const pos = tile.targetPosition;
          if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') {
            outOfBounds.push(`${roomId}.${tileKey} -> ${tile.targetRoomId} missing targetPosition`);
            continue;
          }

          const height = targetRoom.grid.length;
          const width = targetRoom.grid[pos.y]?.length ?? 0;
          if (pos.y < 0 || pos.y >= height || pos.x < 0 || pos.x >= width) {
            outOfBounds.push(
              `${roomId}.${tileKey} -> ${tile.targetRoomId} (${pos.x},${pos.y}) outside ${width}x${height}`
            );
          }
        }
      }

      expect(outOfBounds).toEqual([]);
    });

    it('ensures every transition targetPosition lands on a passable tile', () => {
      const impassableLandings = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          if (!tile.targetRoomId || tile.targetRoomId === 'victory_exit') continue;

          const targetRoom = worldData[tile.targetRoomId];
          const pos = tile.targetPosition;
          if (!targetRoom || !pos) continue;

          const landTileKey = targetRoom.grid[pos.y]?.[pos.x];
          const landTileDef = targetRoom.tiles?.[landTileKey];

          if (!landTileDef || !landTileDef.passable) {
            impassableLandings.push(
              `${roomId}:${tileKey} -> ${tile.targetRoomId} (${pos.x},${pos.y}) [${landTileKey}]`
            );
          }
        }
      }

      expect(impassableLandings).toEqual([]);
    });

    it('enforces exit reciprocity except for the known intentional one-way story portals', () => {
      const oneWayFound = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const tile of Object.values(room.tiles || {})) {
          if (!tile.targetRoomId || tile.targetRoomId === 'victory_exit') continue;

          const targetRoom = worldData[tile.targetRoomId];
          if (!targetRoom) continue;

          const hasReturnPath = Object.values(targetRoom.tiles || {}).some(
            (targetTile) => targetTile.targetRoomId === roomId
          );

          if (!hasReturnPath) {
            oneWayFound.push(`${roomId} -> ${tile.targetRoomId}`);
          }
        }
      }

      expect(oneWayFound.sort()).toEqual([...KNOWN_ONE_WAY_EXITS].sort());
    });
  });

  describe('5. Item catalog & Conquest reachability', () => {
    it('ensures every entry in items.json has non-empty name, type, and description', () => {
      const malformed = [];
      for (const [itemId, def] of Object.entries(itemsData)) {
        if (!def.name || !def.type || !def.description) {
          malformed.push(itemId);
        }
      }
      expect(malformed).toEqual([]);
    });

    it('ensures every CONQUEST_REWARDS required item exists in items.json and is obtainable by exact itemId in worldData', () => {
      const obtainableItems = collectObtainableItems();
      const missingFromCatalog = [];
      const missingExactId = [];

      for (const conquest of CONQUEST_REWARDS) {
        conquest.requiredItems.forEach((reqId, index) => {
          const reqName = conquest.requiredItemNames?.[index] ?? null;

          if (!(reqId in itemsData)) {
            missingFromCatalog.push(`${conquest.id}:${reqId}`);
          }

          const hasExactId = obtainableItems.some((item) => item.itemId === reqId);
          if (!hasExactId) {
            missingExactId.push(`${conquest.id}:${reqId} (${reqName})`);
          }
        });
      }

      expect(missingFromCatalog).toEqual([]);
      expect(missingExactId).toEqual([]);

      // End-to-end check: feeding all obtainable world items into applyConquestRewards unlocks every conquest
      const { unlocked } = applyConquestRewards({
        inventory: obtainableItems.map(({ itemId, name }) => ({ itemId, name })),
        abilities: [],
      });
      expect(unlocked.sort()).toEqual(
        CONQUEST_REWARDS.map((c) => c.ability.id).sort()
      );
    });

    it('ensures every itemId referenced in shop trades, NPC onComplete, and tile conditions exists in items.json', () => {
      const unknownRefs = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          if (tile.conditions?.requiredItem && !(tile.conditions.requiredItem in itemsData)) {
            unknownRefs.push(
              `${roomId}.tiles.${tileKey}.conditions.requiredItem="${tile.conditions.requiredItem}"`
            );
          }

          for (const [idx, stage] of (tile.npc?.dialogue || []).entries()) {
            const onCompleteId = stage.onComplete?.itemId;
            if (onCompleteId && !(onCompleteId in itemsData)) {
              unknownRefs.push(
                `${roomId}.tiles.${tileKey}.npc.dialogue[${idx}].onComplete.itemId="${onCompleteId}"`
              );
            }
            if (typeof stage.givesItem === 'string' && !(stage.givesItem in itemsData)) {
              unknownRefs.push(
                `${roomId}.tiles.${tileKey}.npc.dialogue[${idx}].givesItem="${stage.givesItem}"`
              );
            }
          }

          for (const trade of tile.npc?.trades || []) {
            if (trade.give?.itemId && !(trade.give.itemId in itemsData)) {
              unknownRefs.push(
                `${roomId}.tiles.${tileKey}.npc.trades[${trade.id}].give.itemId="${trade.give.itemId}"`
              );
            }
            if (
              trade.receive?.type === 'item' &&
              trade.receive.itemId &&
              !(trade.receive.itemId in itemsData)
            ) {
              unknownRefs.push(
                `${roomId}.tiles.${tileKey}.npc.trades[${trade.id}].receive.itemId="${trade.receive.itemId}"`
              );
            }
          }
        }
      }

      expect(unknownRefs).toEqual([]);
    });

    it('ensures every tile item / container itemId exists in items.json', () => {
      const invalidTileItemIds = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          if (!tile.item) continue;
          const payload = tile.item.contains ?? tile.item;
          if (!payload?.itemId) continue;

          if (!(payload.itemId in itemsData)) {
            invalidTileItemIds.push(
              `${roomId}.tiles.${tileKey} itemId="${payload.itemId}" (name="${payload.name || ''}")`
            );
          }
        }
      }

      expect(invalidTileItemIds).toEqual([]);
    });

    it('ensures every dialogue hint referencing "use <item>" uses a human-readable item name from items.json (not raw IDs)', () => {
      const catalogNames = new Set(
        Object.values(itemsData).map((item) => item.name.toLowerCase())
      );
      const rawIdPrefixPattern = /^(?:tool|food|item|weapon|quest|consumable|ability|clue|flavor|map)_/i;
      const quotedUsePattern = /['"`]use\s+([^'"`]+)['"`]/gi;
      const bareRawIdUsePattern = /\buse\s+((?:tool|food|item|weapon|quest|consumable|ability|clue|flavor|map)_[a-z0-9_]+)/gi;

      const matchedHints = [];
      const violations = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        for (const [tileKey, tile] of Object.entries(room.tiles || {})) {
          for (const [idx, stage] of (tile.npc?.dialogue || []).entries()) {
            const hint = stage.hint;
            if (typeof hint !== 'string' || !hint) continue;

            const loc = `${roomId}.tiles.${tileKey}.npc.dialogue[${idx}].hint`;

            // Catch unquoted raw ID hints like "use tool_magnifying_glass"
            for (const match of hint.matchAll(bareRawIdUsePattern)) {
              violations.push(`${loc}: raw item ID "${match[1]}" in hint "${hint}"`);
            }

            // Validate every quoted 'use <item>' command hint
            for (const match of hint.matchAll(quotedUsePattern)) {
              const referenced = match[1].trim();
              matchedHints.push(`${loc} -> "${referenced}"`);

              if (rawIdPrefixPattern.test(referenced) || referenced in itemsData) {
                violations.push(
                  `${loc}: uses raw item ID "${referenced}" instead of a human-readable item name`
                );
              } else if (!catalogNames.has(referenced.toLowerCase())) {
                violations.push(
                  `${loc}: "use ${referenced}" does not match any item name in items.json`
                );
              }
            }
          }
        }
      }

      expect(matchedHints.length).toBeGreaterThan(0);
      expect(violations).toEqual([]);
    });
  });

  describe('6. worldData.js border preprocessor invariants', () => {
    it('preserves bridge_of_blah and lava_chasms grids completely intact', () => {
      expect(worldData.bridge_of_blah.grid).toEqual(RAW_ROOMS.bridge_of_blah.grid);
      expect(worldData.lava_chasms.grid).toEqual(RAW_ROOMS.lava_chasms.grid);

      // Confirm their impassable perimeter hazards remain un-replaced
      expect(worldData.bridge_of_blah.grid[0][0]).toBe('chasm_of_chaos');
      expect(worldData.bridge_of_blah.tiles.chasm_of_chaos.passable).toBe(false);
      expect(worldData.lava_chasms.grid[0][0]).toBe('lava_pool');
      expect(worldData.lava_chasms.tiles.lava_pool.passable).toBe(false);
    });

    it('converts all non-transition impassable border tiles in other rooms to passable floor tiles', () => {
      const unexpandedBorders = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        if (roomId === 'bridge_of_blah' || roomId === 'lava_chasms') continue;

        const height = room.grid.length;
        for (let y = 0; y < height; y++) {
          const width = room.grid[y].length;
          for (let x = 0; x < width; x++) {
            const isBorder = x === 0 || x === width - 1 || y === 0 || y === height - 1;
            if (!isBorder) continue;

            const tileKey = room.grid[y][x];
            const tileDef = room.tiles[tileKey];
            const isTransitionLike =
              tileDef?.targetRoomId ||
              tileKey.startsWith('exit') ||
              tileKey.startsWith('entrance') ||
              tileKey.startsWith('edge_') ||
              tileKey.startsWith('stairs_');

            if (!isTransitionLike && (!tileDef || tileDef.passable === false)) {
              unexpandedBorders.push(`${roomId} (${x},${y})="${tileKey}"`);
            }
          }
        }
      }

      expect(unexpandedBorders).toEqual([]);
    });

    it('places every room player_start within grid bounds on a passable tile', () => {
      const invalidStarts = [];

      for (const [roomId, room] of Object.entries(worldData)) {
        const start = room.player_start;
        if (!start || typeof start.x !== 'number' || typeof start.y !== 'number') {
          invalidStarts.push(`${roomId}: missing player_start`);
          continue;
        }

        const tileKey = room.grid[start.y]?.[start.x];
        const tileDef = tileKey ? room.tiles[tileKey] : null;
        if (!tileDef || tileDef.passable !== true) {
          invalidStarts.push(
            `${roomId}: player_start (${start.x},${start.y}) is "${tileKey}" (passable=${tileDef?.passable})`
          );
        }
      }

      expect(invalidStarts).toEqual([]);
    });
  });
});

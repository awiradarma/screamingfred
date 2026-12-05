import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const firebaseMocks = vi.hoisted(() => {
  const firestoreStore = new Map();
  const configState = { db: null, auth: null };

  const collection = vi.fn((_db, name) => ({ type: 'collection', name }));
  const doc = vi.fn((_db, collName, id) => ({ type: 'doc', collName, id, key: `${collName}/${id}` }));
  const setDoc = vi.fn(async (docRef, payload) => {
    firestoreStore.set(docRef.key, { ...payload });
  });
  const getDoc = vi.fn(async (docRef) => {
    const exists = firestoreStore.has(docRef.key);
    const data = exists ? { ...firestoreStore.get(docRef.key) } : undefined;
    return {
      id: docRef.id,
      exists: () => exists,
      data: () => data,
    };
  });
  const getDocs = vi.fn(async (collRef) => {
    const prefix = `${collRef.name}/`;
    const snaps = [];
    for (const [key, value] of firestoreStore.entries()) {
      if (key.startsWith(prefix)) {
        const id = key.slice(prefix.length);
        snaps.push({
          id,
          data: () => ({ ...value }),
        });
      }
    }
    return {
      forEach: (cb) => snaps.forEach(cb),
    };
  });
  const serverTimestamp = vi.fn(() => '__SERVER_TIMESTAMP__');
  const signInAnonymously = vi.fn(async (authObj) => {
    authObj.currentUser = { uid: 'anon_test_uid' };
    return { user: authObj.currentUser };
  });

  return {
    firestoreStore,
    configState,
    collection,
    doc,
    setDoc,
    getDoc,
    getDocs,
    serverTimestamp,
    signInAnonymously,
  };
});

vi.mock('../firebase/config.js', () => ({
  get db() {
    return firebaseMocks.configState.db;
  },
  get auth() {
    return firebaseMocks.configState.auth;
  },
  app: null,
  analytics: null,
}));

vi.mock('firebase/firestore', () => ({
  collection: firebaseMocks.collection,
  doc: firebaseMocks.doc,
  setDoc: firebaseMocks.setDoc,
  getDoc: firebaseMocks.getDoc,
  getDocs: firebaseMocks.getDocs,
  serverTimestamp: firebaseMocks.serverTimestamp,
}));

vi.mock('firebase/auth', () => ({
  signInAnonymously: firebaseMocks.signInAnonymously,
}));

import { validateRoom, ROOM_TEMPLATE } from '../utils/roomSchema.js';
import {
  getDefaultProfile,
  loadPlayerProfile,
  savePlayerProfile,
} from '../firebase/profilePersistence.js';
import { saveRoomToWorld, fetchWorldRooms } from '../firebase/worldPersistence.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: vi.fn((key) => (map.has(key) ? map.get(key) : null)),
    setItem: vi.fn((key, value) => {
      map.set(key, String(value));
    }),
    removeItem: vi.fn((key) => {
      map.delete(key);
    }),
    clear: vi.fn(() => {
      map.clear();
    }),
  };
}

function cloneTemplate(overrides = {}) {
  return {
    ...JSON.parse(JSON.stringify(ROOM_TEMPLATE)),
    ...overrides,
  };
}

describe('Room Schema Validation (validateRoom)', () => {
  it('accepts ROOM_TEMPLATE as valid', () => {
    const res = validateRoom(ROOM_TEMPLATE);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('accepts negative integer coordinates in world_coord', () => {
    const room = cloneTemplate({ world_coord: '-3,-1,2' });
    const res = validateRoom(room);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('reports error when room_name is missing', () => {
    const room = cloneTemplate({ room_name: '' });
    const res = validateRoom(room);
    expect(res.valid).toBe(false);
    expect(res.errors).toContain("Missing 'room_name'");
  });

  it('reports error when world_coord is missing', () => {
    const room = cloneTemplate();
    delete room.world_coord;
    const res = validateRoom(room);
    expect(res.valid).toBe(false);
    expect(res.errors).toContain("Missing 'world_coord'");
  });

  it('reports error when world_coord is malformed', () => {
    for (const badCoord of ['0,0', 'a,b,c', '0, 0, 0', '1.5,0,0', '0,0,0,0']) {
      const room = cloneTemplate({ world_coord: badCoord });
      const res = validateRoom(room);
      expect(res.valid, `world_coord="${badCoord}" should fail`).toBe(false);
      expect(res.errors).toContain("'world_coord' must be 'x,y,z' integers (e.g. '0,0,0')");
    }
  });

  it('reports error when theme is missing', () => {
    const room = cloneTemplate({ theme: '' });
    const res = validateRoom(room);
    expect(res.valid).toBe(false);
    expect(res.errors).toContain("Missing 'theme'");
  });

  it('reports errors for non-5x5 grids and non-array grid', () => {
    const nonArray = cloneTemplate({ grid: 'not-a-grid' });
    const nonArrayRes = validateRoom(nonArray);
    expect(nonArrayRes.valid).toBe(false);
    expect(nonArrayRes.errors).toContain("'grid' must be an array of arrays");

    const fourRows = cloneTemplate({
      grid: Array(4)
        .fill()
        .map(() => Array(5).fill('grass')),
    });
    const fourRowsRes = validateRoom(fourRows);
    expect(fourRowsRes.valid).toBe(false);
    expect(fourRowsRes.errors).toContain("'grid' height must be 5 rows");

    const badRow = cloneTemplate();
    badRow.grid[2] = ['grass', 'grass', 'grass', 'grass'];
    const badRowRes = validateRoom(badRow);
    expect(badRowRes.valid).toBe(false);
    expect(badRowRes.errors).toContain('Row 2 must have exactly 5 columns');
  });

  it('reports error when a tile in grid is not defined in tiles dictionary', () => {
    const room = cloneTemplate();
    room.grid[1][3] = 'mystery_pit';
    const res = validateRoom(room);
    expect(res.valid).toBe(false);
    expect(res.errors).toContain("Tile 'mystery_pit' at (3,1) is not defined in 'tiles' dictionary");
  });

  it('reports error when player_start is missing or invalid', () => {
    const missingStart = cloneTemplate();
    delete missingStart.player_start;
    expect(validateRoom(missingStart).valid).toBe(false);
    expect(validateRoom(missingStart).errors).toContain("Missing or invalid 'player_start' {x, y}");

    const invalidStart = cloneTemplate({ player_start: { x: '2', y: 2 } });
    expect(validateRoom(invalidStart).valid).toBe(false);
    expect(validateRoom(invalidStart).errors).toContain("Missing or invalid 'player_start' {x, y}");
  });

  it('reports error when tiles object is missing', () => {
    const room = cloneTemplate();
    delete room.tiles;
    const res = validateRoom(room);
    expect(res.valid).toBe(false);
    expect(res.errors).toContain("Missing 'tiles' definition object");
  });
});

describe('Profile Persistence (profilePersistence.js)', () => {
  const STORAGE_KEY = 'screamingfred_local_profile';
  let originalLocalStorage;
  let mockStorage;

  beforeEach(() => {
    originalLocalStorage = globalThis.localStorage;
    mockStorage = createMemoryStorage();
    globalThis.localStorage = mockStorage;
    firebaseMocks.configState.db = null;
    firebaseMocks.configState.auth = null;
    firebaseMocks.firestoreStore.clear();
    vi.clearAllMocks();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
    vi.restoreAllMocks();
  });

  it('returns expected default profile structure and fresh clones per call', () => {
    const p1 = getDefaultProfile();
    const p2 = getDefaultProfile();

    expect(p1).toEqual({
      totalEXP: 0,
      unlockedConquests: [],
      startingItemsPool: {},
      characters: {
        fred: { level: 1, maxHP: 10, abilities: [] },
        freddista: { level: 1, maxHP: 12, abilities: [] },
        willy: { level: 1, maxHP: 10, abilities: [] },
      },
      runHistory: [],
    });

    p1.totalEXP = 999;
    p1.characters.fred.level = 3;
    expect(p2.totalEXP).toBe(0);
    expect(p2.characters.fred.level).toBe(1);
  });

  it('returns default profile when offline and localStorage is empty', async () => {
    const loaded = await loadPlayerProfile();
    expect(loaded).toEqual(getDefaultProfile());
  });

  it('round-trips savePlayerProfile -> loadPlayerProfile via localStorage when Firebase DB is absent', async () => {
    const customProfile = {
      ...getDefaultProfile(),
      totalEXP: 55,
      unlockedConquests: ['detective_intuition'],
      startingItemsPool: { food_potato: 2 },
      characters: {
        fred: { level: 2, maxHP: 12, abilities: ['sonic_splash'] },
        freddista: { level: 1, maxHP: 12, abilities: [] },
        willy: { level: 3, maxHP: 10, abilities: ['ultimate_deduction'] },
      },
      runHistory: [{ runId: 'run_1', outcome: 'victory', expGained: 15 }],
    };

    const saved = await savePlayerProfile(customProfile);
    expect(saved).toBe(true);
    expect(mockStorage.setItem).toHaveBeenCalledWith(STORAGE_KEY, expect.any(String));

    const loaded = await loadPlayerProfile();
    expect(loaded.totalEXP).toBe(55);
    expect(loaded.unlockedConquests).toEqual(['detective_intuition']);
    expect(loaded.startingItemsPool).toEqual({ food_potato: 2 });
    expect(loaded.characters.fred.level).toBe(2);
    expect(loaded.characters.willy.level).toBe(3);
    expect(loaded.runHistory).toEqual([{ runId: 'run_1', outcome: 'victory', expGained: 15 }]);
    expect(typeof loaded.lastUpdated).toBe('string');
  });

  it('merges missing default keys when saving a partial profile offline and when loading a partial Firestore profile', async () => {
    // 1. Offline save with partial profile fills in default keys before persisting
    const saved = await savePlayerProfile({ totalEXP: 42 });
    expect(saved).toBe(true);

    const offlineLoaded = await loadPlayerProfile();
    expect(offlineLoaded.totalEXP).toBe(42);
    expect(offlineLoaded.unlockedConquests).toEqual([]);
    expect(offlineLoaded.startingItemsPool).toEqual({});
    expect(offlineLoaded.characters).toEqual(getDefaultProfile().characters);
    expect(offlineLoaded.runHistory).toEqual([]);

    // 2. Cloud load with partial stored profile merges with getDefaultProfile()
    mockStorage.clear();
    firebaseMocks.configState.db = { mock: true };
    firebaseMocks.configState.auth = { currentUser: { uid: 'uid_partial' } };
    firebaseMocks.firestoreStore.set('player_profiles/uid_partial', { totalEXP: 120 });

    const cloudLoaded = await loadPlayerProfile();
    expect(cloudLoaded.totalEXP).toBe(120);
    expect(cloudLoaded.characters).toEqual(getDefaultProfile().characters);
    expect(cloudLoaded.startingItemsPool).toEqual({});
    expect(cloudLoaded.unlockedConquests).toEqual([]);
    expect(cloudLoaded.runHistory).toEqual([]);
  });

  it('recovers gracefully to default profile when localStorage contains corrupt JSON', async () => {
    mockStorage.setItem(STORAGE_KEY, '{corrupt_json:::not_valid');

    const loaded = await loadPlayerProfile();
    expect(loaded).toEqual(getDefaultProfile());
  });
});

describe('World Persistence Array-Stringification (worldPersistence.js)', () => {
  beforeEach(() => {
    firebaseMocks.firestoreStore.clear();
    firebaseMocks.configState.db = null;
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('no-ops safely when Firebase DB is absent', async () => {
    const saved = await saveRoomToWorld(0, 0, ROOM_TEMPLATE);
    expect(saved).toBeUndefined();

    const rooms = await fetchWorldRooms();
    expect(rooms).toEqual({});
  });

  it('stringifies top-level arrays (grid, entities) on saveRoomToWorld and restores them cleanly on fetchWorldRooms', async () => {
    firebaseMocks.configState.db = { mock: true };

    const sampleRoom = {
      room_id: 'gen_east',
      room_name: 'Deep Woods',
      world_coord: '1,0,0',
      theme: 'Shoebox Forest',
      description: '[ADVENTURE RUN] A dim clearing covered in shoelace vines.',
      grid: [
        ['wall', 'wall', 'floor', 'wall', 'wall'],
        ['wall', 'floor', 'floor', 'floor', 'wall'],
        ['exit_west', 'floor', 'floor', 'floor', 'wall'],
        ['wall', 'floor', 'floor', 'floor', 'wall'],
        ['wall', 'wall', 'floor', 'wall', 'wall'],
      ],
      player_start: { x: 2, y: 2 },
      tiles: {
        wall: { passable: false, description: 'Tangled shoelaces.' },
        floor: { passable: true, description: 'Mossy soil.' },
        exit_west: { passable: true, description: 'Path west.' },
      },
      entities: [
        {
          id: 'snake_procedural_2_2',
          name: 'Keeper of the Key (Shoelace Snake)',
          x: 2,
          y: 2,
          hp: 4,
          maxHP: 4,
          damage: 1,
          behavior: 'stalk',
          loot: 'item_portal_key',
        },
      ],
      state_flags: { custom_flag: true },
    };

    const coordKey = await saveRoomToWorld(1, 0, sampleRoom);
    expect(coordKey).toBe('1,0,0');

    // Verify raw payload stored in Firestore has stringified arrays (no nested arrays)
    const rawStored = firebaseMocks.firestoreStore.get('world_rooms/1,0,0');
    expect(rawStored).toBeDefined();
    expect(typeof rawStored.grid).toBe('string');
    expect(typeof rawStored.entities).toBe('string');
    expect(rawStored.world_x).toBe(1);
    expect(rawStored.world_y).toBe(0);
    expect(rawStored.tiles).toEqual(sampleRoom.tiles);

    // Fetch back and verify nested arrays & non-JSON bracketed strings survive round-trip
    const fetchedRooms = await fetchWorldRooms();
    const restored = fetchedRooms['1,0,0'];

    expect(restored).toBeDefined();
    expect(restored.grid).toEqual(sampleRoom.grid);
    expect(restored.entities).toEqual(sampleRoom.entities);
    expect(restored.tiles).toEqual(sampleRoom.tiles);
    expect(restored.state_flags).toEqual(sampleRoom.state_flags);
    expect(restored.description).toBe(sampleRoom.description);
    expect(validateRoom(restored).valid).toBe(true);
  });

  it('reconstructs legacy 1D grids using gridSize on fetchWorldRooms', async () => {
    firebaseMocks.configState.db = { mock: true };
    const flatGrid = Array(25).fill('grass');
    firebaseMocks.firestoreStore.set('world_rooms/2,3,0', {
      room_name: 'Legacy Room',
      world_coord: '2,3,0',
      theme: 'forest',
      grid: JSON.stringify(flatGrid),
      gridSize: 5,
      player_start: { x: 2, y: 2 },
      tiles: { grass: { passable: true } },
    });

    const fetched = await fetchWorldRooms();
    const room = fetched['2,3,0'];
    expect(room.grid).toHaveLength(5);
    room.grid.forEach((row) => expect(row).toEqual(['grass', 'grass', 'grass', 'grass', 'grass']));
    expect(validateRoom(room).valid).toBe(true);
  });
});

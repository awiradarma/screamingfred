import { create } from 'zustand';
import { initGameState, processCommand, getWelcomeMessages, getEnemyIdleAttacks } from '../engine/roomEngine.js';
import { describeRoom } from '../engine/textGenerator.js';
import { worldData, getRoomAt, getRoomData } from '../data/worldData.js';
import { fetchWorldRooms } from '../firebase/worldPersistence.js';
import { fetchItemRegistry, loadRegistryFromLocal, migrateStaticItems } from '../firebase/registryPersistence.js';
import { savePlayerSession, loadPlayerSession, clearPlayerSession, verifyAdminSecret } from '../firebase/sessionPersistence.js';
import { loadPlayerProfile, savePlayerProfile } from '../firebase/profilePersistence.js';
import { generateAdventureWorld } from '../utils/proceduralWorldGenerator.js';
import staticItems from '../data/items.json' with { type: 'json' };
import {
  CONQUEST_REWARDS,
  applyAutoRevive,
  applyConquestRewards,
  tickActiveEffects,
  executeShopTrade,
  calculateAdventureRunRewards,
} from '../engine/gameRules.js';
import { 
  playSynthSFX, 
  playDialogueBleeps, 
  speakDialogue, 
  setBgmVolume, 
  transitionBGM,
  BGM_THEME_MAPS
} from '../utils/audioManager.js';

// Helper to resolve BGM from room theme name
function getBgmForTheme(theme) {
  if (!theme) return BGM_THEME_MAPS.adventure;
  const lower = theme.toLowerCase();
  if (lower.includes('home') || lower.includes('house') || lower.includes('bedroom')) return BGM_THEME_MAPS.home;
  if (lower.includes('desert') || lower.includes('sand')) return BGM_THEME_MAPS.desert;
  if (lower.includes('mountain') || lower.includes('peak')) return BGM_THEME_MAPS.mountain;
  if (lower.includes('forest') || lower.includes('swamp') || lower.includes('woods')) return BGM_THEME_MAPS.forest;
  if (lower.includes('factory') || lower.includes('industrial') || lower.includes('stage')) return BGM_THEME_MAPS.factory;
  if (lower.includes('shoeboxlandia') || lower.includes('town') || lower.includes('street')) return BGM_THEME_MAPS.home;
  return BGM_THEME_MAPS.adventure;
}

// Play corresponding game sound effects or vocalizations based on game engine messages
function playAudioForMessages(messages, activeAction, storeState) {
  if (!messages || messages.length === 0) return;
  const { audioSettings } = storeState;
  if (!audioSettings) return;

  const master = audioSettings.masterVolume;
  const sfxVol = audioSettings.sfxVolume * master;
  const voiceVol = audioSettings.voiceVolume * master;
  const mode = audioSettings.mode || 'bleeps'; // 'voice', 'bleeps', or 'muted'

  // If the player explicitly chose to scream, play the synthesized scream SFX
  if (activeAction === 'scream') {
    playSynthSFX('scream', sfxVol);
  }

  messages.forEach(msg => {
    if (!msg) return;
    const type = msg.type;
    switch (type) {
      case 'loot':
        playSynthSFX('loot', sfxVol);
        break;
      case 'danger':
      case 'damage':
        playSynthSFX('danger', sfxVol);
        break;
      case 'defeat':
        playSynthSFX('defeat', sfxVol);
        break;
      case 'victory':
        playSynthSFX('victory', sfxVol);
        break;
      case 'dialogue':
        if (mode === 'voice') {
          speakDialogue(msg.speaker || 'unknown', msg.text || '', voiceVol);
        } else if (mode === 'bleeps') {
          playDialogueBleeps(msg.speaker || 'unknown', msg.text || '', voiceVol);
        }
        break;
      default:
        break;
    }
  });
}

export { CONQUEST_REWARDS };

/**
 * Zustand store for the MUD text adventure.
 * Manages game state, message log, and command processing.
 */
export const useStore = create((set, get) => ({
  // Game state
  gameState: null,       // initialized via initGame()
  gameLog: [],           // array of { text, type, timestamp }
  isGameStarted: false,
  idleTimer: null,
  worldRooms: {},        // Cache for Firestore-backed rooms
  itemRegistry: {},      // Cache for Item templates
  isSyncing: false,      // background sync status
  shopActive: null,      // active shop: { npcId, npcName, trades } or null
  activeMode: 'story',   // 'story' | 'adventure'
  storySession: null,
  adventureSession: null,
  storyLog: [],
  adventureLog: [],
  playerProfile: null,
  selectedAdventureCharacter: 'fred',
  adventureEquippedItems: [],
  lastRunSummary: null,

  // Audio Settings State
  audioSettings: (() => {
    const defaults = {
      masterVolume: 0.7,
      bgmVolume: 0.5,
      sfxVolume: 0.6,
      voiceVolume: 0.8,
      mode: 'bleeps',
    };
    if (typeof localStorage === 'undefined') return defaults;
    try {
      const saved = localStorage.getItem('screamingfred_audio_settings');
      if (saved) {
        return { ...defaults, ...JSON.parse(saved) };
      }
    } catch (e) {
      console.warn("Failed to load audio settings from localStorage:", e);
    }
    return defaults;
  })(),

  // UI / View State
  activeView: 'game',    // 'game' | 'world_map' | 'editor'
  isAdmin: false,        // admin mode toggled via /admin
  openMenus: {},         // tracks open UI menus/modals to pause idle enemy attacks

  setMenuOpen: (menuKey, isOpen) => {
    set(state => {
      const nextMenus = { ...state.openMenus };
      if (isOpen) {
        nextMenus[menuKey] = true;
      } else {
        delete nextMenus[menuKey];
      }
      return { openMenus: nextMenus };
    });
    // Reset the idle grace window when closing menus so players aren't immediately bitten
    if (!isOpen) {
      get().startIdleTimer();
    }
  },

  /**
   * Initialize the game. Checks for existing sessions first.
   */
  initGame: async (forceNew = false) => {
    console.log(`initGame called. forceNew: ${forceNew}`);
    // 1. Ensure Registry is loaded
    let registry = get().itemRegistry;
    if (Object.keys(registry).length === 0 || !registry.item_potato_battery) {
      const localRegistry = await loadRegistryFromLocal();
      // Merge static items OVER localRegistry so updated static item texts take precedence
      registry = { 
        ...localRegistry, 
        ...staticItems,
        // Register custom Adventure Mode consumable items
        "item_potato_battery": {
          "name": "Potato Battery",
          "description": "A starchy battery that prevents half of an enemy or effect's damage for one turn.",
          "type": "food",
          "onUse": {
            "action": "apply_effect",
            "effect": {
              "name": "Starchy Shield",
              "type": "damage_reduction",
              "duration": 1,
              "value": 0.5
            },
            "consume": true,
            "successMessage": "You consume the Potato Battery! A starchy energy field surrounds you, blocking half of incoming damage for one turn!"
          }
        },
        "item_portal_key": {
          "name": "Portal Key",
          "description": "A glowing, starchy golden key pulsating with cosmic energy. Defeat the Keeper of the Key to loot it and unlock the victory portal!",
          "type": "quest"
        }
      };
      set({ itemRegistry: registry });
    }

    // 2. Load player profile
    let profile = await loadPlayerProfile();
    set({ playerProfile: profile });

    // 3. Check for existing session
    let session = forceNew ? null : await loadPlayerSession();
    console.log(`Session found: ${!!session}`);
    
    let activeMode = 'story';
    let storySession = null;
    let adventureSession = null;
    let startRoom;
    let initialState = null;
    let targetView = 'game';

    let restoredLog = null;

    if (session) {
      activeMode = session.activeMode || 'story';
      storySession = session.storySession || null;
      adventureSession = session.adventureSession || null;

      if (activeMode === 'story') {
        if ((session.playerHP ?? 10) <= 0) {
          // Never drop a returning player into a dead 0 HP run — start fresh cleanly
          await clearPlayerSession();
          startRoom = getRoomAt(15, 15, 0) || worldData.freds_house;
          initialState = initGameState(startRoom);
          initialState.discoveredRooms = [startRoom.world_coord || "15,15,0"];
          initialState.abilities = [];
          initialState.activeEffects = [];
          const welcomeMessages = getWelcomeMessages(startRoom);
          restoredLog = [
            { text: "Welcome back, Fred! Your previous adventure ended, so we've started a fresh run for you.", type: 'system', timestamp: Date.now() },
            ...welcomeMessages.map(m => ({ ...m, timestamp: Date.now() })),
          ];
        } else {
          // Reconstitute room from session coordinates
          const [sx, sy, sz] = session.roomCoordinates.replace(/[()]/g, '').split(',').map(s => parseInt(s.trim()));
          const z = Number.isNaN(sz) ? 0 : sz;
          startRoom = get().worldRooms[`${sx},${sy},${z}`] || (z === 0 ? get().worldRooms[`${sx},${sy}`] : null) || getRoomAt(sx, sy, z);

          if (!startRoom) {
            console.warn(`Room at ${sx},${sy},${sz} not found! Resetting to Fred's house.`);
            startRoom = getRoomAt(15, 15, 0) || worldData.freds_house;
          }

          initialState = {
            room: startRoom,
            playerPosition: session.playerPosition,
            playerHP: session.playerHP,
            maxHP: session.maxHP,
            inventory: session.inventory,
            stateFlags: session.stateFlags,
            npcStages: session.npcStages || {},
            enemyHP: {}, 
            entities: (startRoom.entities || []).map(e => ({ ...e })),
            turnCount: session.turnCount || 0,
            discoveredRooms: session.discoveredRooms || [startRoom.world_coord || "15,15,0"],
            abilities: session.abilities || [],
            activeEffects: session.activeEffects || [],
          };
          
          restoredLog = [
            ...get().gameLog,
            { text: 'Welcome back, Fred! Your progress has been restored.', type: 'system', timestamp: Date.now() }
          ];
        }
      } else {
        // Hydrate active adventure session
        if (adventureSession) {
          initialState = adventureSession;
          targetView = 'game';
          restoredLog = [
            ...get().gameLog,
            { text: 'Adventure run restored!', type: 'system', timestamp: Date.now() }
          ];
        } else {
          // No active adventure run, send to hub
          initialState = null;
          targetView = 'adventure_hub';
        }
      }
    } else {
      // Start fresh in Story Mode
      startRoom = getRoomAt(15, 15, 0) || worldData.freds_house;
      initialState = initGameState(startRoom);
      initialState.discoveredRooms = [startRoom.world_coord || "15,15,0"];
      initialState.abilities = [];
      initialState.activeEffects = [];
      const welcomeMessages = getWelcomeMessages(startRoom);
      restoredLog = welcomeMessages.map(m => ({ ...m, timestamp: Date.now() }));
    }

    set({
      activeMode,
      storySession,
      adventureSession,
      gameState: initialState,
      ...(restoredLog !== null ? {
        gameLog: restoredLog,
        ...(activeMode === 'story' ? { storyLog: restoredLog } : { adventureLog: restoredLog }),
      } : {}),
      isGameStarted: true,
      activeView: targetView,
    });

    if (initialState && initialState.room) {
      get().handleRoomBgmTransition(initialState.room);
    }
    get().startIdleTimer();
  },

  /**
   * Fetch rooms and registry from Firestore.
   */
  loadWorldData: async () => {
    set({ isSyncing: true });
    try {
      const [rooms, items] = await Promise.all([
        fetchWorldRooms(),
        fetchItemRegistry()
      ]);
      set({ 
        worldRooms: rooms,
        itemRegistry: { ...(Object.keys(items).length > 0 ? items : get().itemRegistry), ...staticItems }
      });
    } catch (e) {
      console.error("Failed to load world data:", e);
    } finally {
      set({ isSyncing: false });
    }
  },

  /**
   * Sync static items to Cloud (Manual trigger for admin)
   */
  syncRegistryToCloud: async () => {
    set({ isSyncing: true });
    try {
      await migrateStaticItems(staticItems);
      const items = await fetchItemRegistry();
      set({ itemRegistry: items });
      get().addMessage('Success: Item Registry synced to Cloud!', 'system');
    } catch {
      get().addMessage('Failed to sync registry.', 'warning');
    } finally {
      set({ isSyncing: false });
    }
  },

  /**
   * Switch between Play, World Map, and Editor.
   */
  setView: (view) => set({ activeView: view }),

  openShop: (npcId, npcName, trades) => {
    set({ shopActive: { npcId, npcName, trades } });
  },

  closeShop: () => {
    set({ shopActive: null });
  },

  executeTrade: (tradeId) => {
    const { addMessage, gameState, itemRegistry } = get();
    if (!gameState || !get().shopActive) return;

    const { trades } = get().shopActive;
    const trade = trades.find(t => t.id === tradeId);
    if (!trade) return;

    const result = executeShopTrade(gameState, trade, itemRegistry);
    result.messages.forEach(m => addMessage(m.text, m.type));
    if (!result.success) return;

    // Play retro SFX for successful trade
    const { audioSettings } = get();
    const sfxVol = (audioSettings.sfxVolume || 0.6) * (audioSettings.masterVolume || 0.7);
    playSynthSFX('loot', sfxVol);

    set({ gameState: result.state });
    savePlayerSession(get());

    // Refresh active shop trades dynamically
    const updatedTrades = trades.map(t => t);
    set(state => ({
      shopActive: { ...state.shopActive, trades: updatedTrades }
    }));
  },

  /**
   * Update audio settings and persist them.
   */
  updateAudioSettings: (updates) => {
    set(state => {
      const newSettings = { ...state.audioSettings, ...updates };
      try {
        localStorage.setItem('screamingfred_audio_settings', JSON.stringify(newSettings));
      } catch (e) {
        console.warn("Failed to save audio settings to localStorage:", e);
      }
      
      // Update BGM player volume dynamically
      if (updates.masterVolume !== undefined || updates.bgmVolume !== undefined) {
        const effectiveBgmVolume = newSettings.bgmVolume * newSettings.masterVolume;
        setBgmVolume(effectiveBgmVolume);
      }
      
      return { audioSettings: newSettings };
    });
  },

  /**
   * Transitions BGM loop cleanly for a room's theme
   */
  handleRoomBgmTransition: (room) => {
    if (!room) return;
    const { audioSettings } = get();
    const bgmUrl = getBgmForTheme(room.theme);
    const effectiveVolume = audioSettings.bgmVolume * audioSettings.masterVolume;
    transitionBGM(bgmUrl, effectiveVolume);
  },

  /**
   * Directly load a room definition and start playing it.
   */
  teleportToRoom: (roomData) => {
    if (!roomData) return;
    const prevState = get().gameState;
    const initialState = initGameState(roomData);
    const welcomeMessages = getWelcomeMessages(roomData);

    const newState = {
      ...initialState,
      // Preserve player stats, progression, and session metadata across fast travel
      playerHP: prevState?.playerHP ?? initialState.playerHP,
      maxHP: prevState?.maxHP ?? initialState.maxHP,
      turnCount: prevState?.turnCount ?? 0,
      npcStages: prevState?.npcStages ?? {},
      inventory: prevState?.inventory || initialState.inventory,
      stateFlags: prevState?.stateFlags || initialState.stateFlags,
      discoveredRooms: prevState?.discoveredRooms || [],
      abilities: prevState?.abilities || [],
      activeEffects: prevState?.activeEffects || [],
      ...(prevState?.activeCharacter ? { activeCharacter: prevState.activeCharacter } : {}),
      ...(prevState?.characterLevel ? { characterLevel: prevState.characterLevel } : {}),
      ...(prevState?.generatedWorld ? { generatedWorld: prevState.generatedWorld } : {}),
    };

    // Add current room to discovered rooms if not already present
    const coordKey = roomData.world_coord || "15,15,0";
    if (!newState.discoveredRooms.includes(coordKey)) {
      newState.discoveredRooms = [...newState.discoveredRooms, coordKey];
    }

    set({
      gameState: newState,
      gameLog: [
        ...get().gameLog,
        { text: `✨ Teleported to ${roomData.room_name}`, type: 'system', timestamp: Date.now() },
        ...welcomeMessages.map(m => ({ ...m, timestamp: Date.now() }))
      ],
      activeView: 'game',
    });

    get().handleRoomBgmTransition(newState.room);
    savePlayerSession(get());
    get().startIdleTimer();
  },

  /**
   * Teleport directly to a room by its room_id.
   */
  teleportToRoomId: (roomId) => {
    const { worldRooms, activeMode, gameState } = get();
    if (activeMode === 'adventure' && gameState?.generatedWorld) {
      const advRoom = gameState.generatedWorld[roomId];
      if (advRoom) {
        get().teleportToRoom(advRoom);
        return;
      }
    }
    const dynamicRoom = Object.values(worldRooms || {}).find(r => r?.room_id === roomId);
    const room = dynamicRoom || getRoomData(roomId);
    if (room) {
      get().teleportToRoom(room);
    } else {
      get().addMessage(`No room found with ID "${roomId}".`, 'warning');
    }
  },

  /**
   * Teleport to a room by its world coordinates.
   */
  teleportToCoordinate: (x, y, z = 0) => {
    const { worldRooms, activeMode, gameState } = get();
    const coordKey = `${x},${y}`;
    
    if (activeMode === 'adventure' && gameState && gameState.generatedWorld) {
      const fullKey = `${x},${y},${z}`;
      const matchingRoomId = Object.keys(gameState.generatedWorld).find(roomId => {
        return gameState.generatedWorld[roomId].world_coord === fullKey;
      });
      const room = matchingRoomId ? gameState.generatedWorld[matchingRoomId] : null;
      if (room) {
        get().teleportToRoom(room);
      } else {
        get().addMessage(`No room found at coordinate (${x}, ${y}, ${z}).`, 'warning');
      }
      return;
    }

    // Check Firestore cache first (3D key, with 2D fallback only for surface z === 0), then static worldData
    const dynamicRoom = worldRooms[`${x},${y},${z}`] || (z === 0 ? worldRooms[coordKey] : null);
    const room = dynamicRoom || getRoomAt(x, y, z);

    if (room) {
      get().teleportToRoom(room);
    } else {
      get().addMessage(`No room found at coordinate (${x}, ${y}, ${z}).`, 'warning');
    }
  },

  /**
   * Process a player command string.
   */
  submitCommand: async (rawInput) => {
    const { resetGame } = get();
    if (!rawInput) return;

    const normalized = rawInput.toLowerCase().trim();
    if (normalized === 'restart') {
      if (window.confirm('Are you sure you want to restart your adventure? All current progress will be lost.')) {
        resetGame();
      }
      return;
    }

    if (normalized === '/admin') {
      const { isAdmin } = get();
      if (!isAdmin) {
        const secret = window.prompt("Enter admin secret phrase:");
        if (secret) {
          const success = await verifyAdminSecret(secret);
          if (success) {
            set(state => ({
              isAdmin: true,
              gameLog: [...state.gameLog, { text: "Admin mode is now ON.", type: "system", timestamp: Date.now() }]
            }));
          } else {
            set(state => ({
              gameLog: [...state.gameLog, { text: "Incorrect secret phrase. Admin mode denied.", type: "danger", timestamp: Date.now() }]
            }));
          }
        }
      } else {
        set(state => ({
          isAdmin: false,
          gameLog: [...state.gameLog, { text: "Admin mode is now OFF.", type: "system", timestamp: Date.now() }]
        }));
      }
      return;
    }

    const oldRoomCoord = get().gameState?.room?.world_coord;
    let allGeneratedMessages = [];
    const action = rawInput.toLowerCase().trim().split(/\s+/)[0];

    // Process game command with functional update to avoid stale state bugs
    set(state => {
      const { gameState, gameLog, itemRegistry } = state;
      if (!gameState) return {};

      // Guard: Prevent actions if player is dead
      if (gameState.playerHP <= 0) {
        const deadMsg = {
          text: 'Fred needs a breather! Click Restart (or type RESTART) to begin a fresh adventure.',
          type: 'danger',
          timestamp: Date.now()
        };
        return { gameLog: [...gameLog, deadMsg] };
      }

      // Echo the player's command
      const echoMsg = { text: rawInput, type: 'player', timestamp: Date.now() };

      // Process through the engine
      const engineResult = processCommand(gameState, rawInput, itemRegistry);
      let newState = engineResult.state;
      const messages = [...engineResult.messages];

      // Auto-Revive check (Magical Pasta)
      const reviveResult = applyAutoRevive(newState);
      newState = reviveResult.state;
      messages.push(...reviveResult.messages);

      // Check for Conquest Rewards
      const conquestResult = applyConquestRewards(newState);
      newState = conquestResult.state;
      messages.push(...conquestResult.messages);

      // Decrement active effects
      const effectResult = tickActiveEffects(newState, rawInput);
      newState = effectResult.state;
      const tickMessages = effectResult.messages;

      const timestampedMessages = messages.map(m => ({ ...m, timestamp: Date.now() }));
      
      allGeneratedMessages = [...messages, ...tickMessages];

      const isAdventure = state.activeMode === 'adventure';
      return {
        gameState: newState,
        gameLog: [...gameLog, echoMsg, ...timestampedMessages, ...tickMessages],
        ...(isAdventure ? {
          adventureSession: {
            ...state.adventureSession,
            ...newState
          }
        } : {})
      };
    });

    // Side effects after state is updated
    const updatedState = get().gameState;
    if (updatedState) {
      const { audioSettings } = get();
      const sfxVol = audioSettings.sfxVolume * audioSettings.masterVolume;

      // 1. Check if coordinate changed -> transition BGM and play footstep SFX
      const newRoomCoord = updatedState.room?.world_coord;
      if (oldRoomCoord && newRoomCoord !== oldRoomCoord) {
        get().handleRoomBgmTransition(updatedState.room);
        playSynthSFX('footstep', sfxVol);
      }

      // 2. Play audio corresponding to generated messages and the user's action
      playAudioForMessages(allGeneratedMessages, action, get());

      savePlayerSession(get());
      get().startIdleTimer();

      // Check for Adventure Mode run completion
      if (updatedState.adventureCompleted) {
        setTimeout(() => {
          get().endAdventureRun(updatedState.adventureOutcome);
        }, 100);
      }
    }
  },

  /**
   * Start or reset the idle timer (15s grace period for younger readers).
   */
  startIdleTimer: () => {
    const { idleTimer, triggerIdleAttack } = get();
    if (idleTimer) clearTimeout(idleTimer);

    const newTimer = setTimeout(() => {
      triggerIdleAttack();
    }, 15000); // 15 seconds idle threshold

    set({ idleTimer: newTimer });
  },

  /**
   * Trigger the idle attack logic from the engine.
   * Automatically pauses while menus, shops, modals, or non-game views are open.
   */
  triggerIdleAttack: () => {
    const { gameState, startIdleTimer, activeView, shopActive, openMenus } = get();
    if (!gameState || gameState.playerHP <= 0) return;

    const anyMenuOpen = Boolean(shopActive) || activeView !== 'game' || Object.values(openMenus || {}).some(Boolean);
    if (anyMenuOpen) {
      // Keep polling gently without biting while the player is in a menu
      startIdleTimer();
      return;
    }

    const idleResult = getEnemyIdleAttacks(gameState);
    let newState = idleResult.state;
    const messages = [...idleResult.messages];
    
    if (messages.length > 0) {
      // Auto-Revive check (Magical Pasta)
      const reviveResult = applyAutoRevive(newState);
      newState = reviveResult.state;
      messages.push(...reviveResult.messages);
      const timestampedMessages = messages.map(m => ({ ...m, timestamp: Date.now() }));
      const isAdventure = get().activeMode === 'adventure';
      set(state => ({
        gameState: newState,
        gameLog: [...state.gameLog, ...timestampedMessages],
        ...(isAdventure ? {
          adventureSession: {
            ...state.adventureSession,
            ...newState
          }
        } : {})
      }));
      playAudioForMessages(messages, 'idle', get());
    }

    // Always restart the timer to allow for repeated attacks if still idle
    startIdleTimer();
  },

  /**
   * Reset the game to its initial state.
   */
  resetGame: async () => {
    console.info("resetGame triggered: clearing session and re-initializing...");
    const { initGame, addMessage } = get();
    
    // 1. Clear the cloud session first before atomically resetting state/logs
    await clearPlayerSession();
    
    // 2. Reset mode/sessions cleanly and re-init fresh
    set({
      shopActive: null,
      storySession: null,
      adventureSession: null,
      storyLog: [],
      adventureLog: [],
      activeMode: 'story',
      activeView: 'game',
    });
    await initGame(true);
    
    addMessage('--- Game Restarted ---', 'system');
  },

  /**
   * Add a system message to the log.
   */
  addMessage: (text, type = 'system') => {
    set(state => ({
      gameLog: [...state.gameLog, { text, type, timestamp: Date.now() }],
    }));
  },

  /**
   * Toggle between Story Mode and Adventure Mode, suspending state
   */
  toggleGameMode: async () => {
    const { activeMode, gameState, storySession, adventureSession, gameLog, storyLog, adventureLog } = get();
    const newMode = activeMode === 'story' ? 'adventure' : 'story';
    console.log(`toggleGameMode called. Swapping from ${activeMode} to ${newMode}`);

    if (activeMode === 'story') {
      // Suspending Story Mode & preserving its terminal log
      const storySnapshot = gameState ? {
        playerHP: gameState.playerHP,
        maxHP: gameState.maxHP,
        playerPosition: gameState.playerPosition,
        roomCoordinates: gameState.room?.world_coord || "(15, 15, 0)",
        inventory: gameState.inventory,
        stateFlags: gameState.stateFlags,
        npcStages: gameState.npcStages || {},
        turnCount: gameState.turnCount || 0,
        discoveredRooms: gameState.discoveredRooms || [],
        abilities: gameState.abilities || [],
        activeEffects: gameState.activeEffects || [],
      } : null;

      // Hydrating Adventure Mode with isolated Adventure log
      const adventureActive = adventureSession !== null;
      const nextLog = adventureActive
        ? [...(adventureLog || []), { text: 'Resumed Adventure run!', type: 'system', timestamp: Date.now() }]
        : [];
      
      set({
        activeMode: 'adventure',
        storySession: storySnapshot,
        storyLog: gameLog,
        gameLog: nextLog,
        gameState: adventureActive ? adventureSession : null,
        activeView: adventureActive ? 'game' : 'adventure_hub'
      });
    } else {
      // Suspending Adventure Mode & preserving its terminal log
      const adventureSnapshot = gameState ? {
        ...gameState
      } : null;

      // Hydrating Story Mode
      let restoredStoryState = null;
      if (storySession) {
        const [sx, sy, sz] = storySession.roomCoordinates.replace(/[()]/g, '').split(',').map(s => parseInt(s.trim()));
        const z = Number.isNaN(sz) ? 0 : sz;
        const room = get().worldRooms[`${sx},${sy},${z}`] || (z === 0 ? get().worldRooms[`${sx},${sy}`] : null) || getRoomAt(sx, sy, z) || worldData.freds_house;
        restoredStoryState = {
          room,
          playerPosition: storySession.playerPosition,
          playerHP: storySession.playerHP,
          maxHP: storySession.maxHP,
          inventory: storySession.inventory,
          stateFlags: storySession.stateFlags,
          npcStages: storySession.npcStages || {},
          enemyHP: {},
          entities: (room.entities || []).map(e => ({ ...e })),
          turnCount: storySession.turnCount || 0,
          discoveredRooms: storySession.discoveredRooms || [],
          abilities: storySession.abilities || [],
          activeEffects: storySession.activeEffects || [],
        };
      } else {
        // Fallback start room
        const startRoom = getRoomAt(15, 15, 0) || worldData.freds_house;
        restoredStoryState = initGameState(startRoom);
        restoredStoryState.discoveredRooms = [startRoom.world_coord || "15,15,0"];
      }

      const restoredStoryLog = [
        ...(storyLog || []),
        { text: 'Switched back to Story Mode. Fred resumes his starchy quest!', type: 'system', timestamp: Date.now() }
      ];

      set({
        activeMode: 'story',
        adventureSession: adventureSnapshot,
        adventureLog: gameLog,
        gameLog: restoredStoryLog,
        gameState: restoredStoryState,
        activeView: 'game'
      });

      get().handleRoomBgmTransition(restoredStoryState.room);
    }

    // Persist full Zustand state to Firestore
    await savePlayerSession(get());
  },

  /**
   * Character selection for adventure run
   */
  selectAdventureCharacter: (charId) => {
    set({ selectedAdventureCharacter: charId });
  },

  /**
   * Toggle equipping a starting item for the next run
   */
  toggleEquipStartingItem: (itemId) => {
    const { playerProfile, adventureEquippedItems } = get();
    if (!playerProfile) return;

    const poolCount = playerProfile.startingItemsPool[itemId] || 0;
    const currentlyEquippedCount = adventureEquippedItems.filter(id => id === itemId).length;

    if (adventureEquippedItems.includes(itemId)) {
      // Unequip one instance of this item
      const idx = adventureEquippedItems.indexOf(itemId);
      const updated = [...adventureEquippedItems];
      updated.splice(idx, 1);
      set({ adventureEquippedItems: updated });
    } else {
      // Equip one instance of this item
      if (currentlyEquippedCount >= poolCount) {
        get().addMessage(`Cannot equip: No more ${itemId.replace('item_', '').replace(/_/g, ' ')}s available in your pool!`, 'warning');
        return;
      }
      if (adventureEquippedItems.length >= 2) {
        get().addMessage(`Cannot equip: You can only pack a maximum of 2 starting items for a run!`, 'warning');
        return;
      }
      set({ adventureEquippedItems: [...adventureEquippedItems, itemId] });
    }
  },

  /**
   * Spend EXP to buy a starting consumable item in the EXP Shop
   */
  buyStartingItem: async (itemId, price) => {
    const { playerProfile } = get();
    if (!playerProfile) return;

    if (playerProfile.totalEXP < price) {
      get().addMessage(`Not enough EXP! Required: ${price} XP, You have: ${playerProfile.totalEXP} XP`, 'warning');
      return;
    }

    const updatedProfile = {
      ...playerProfile,
      totalEXP: playerProfile.totalEXP - price,
      startingItemsPool: {
        ...playerProfile.startingItemsPool,
        [itemId]: (playerProfile.startingItemsPool[itemId] || 0) + 1
      }
    };

    set({ playerProfile: updatedProfile });
    await savePlayerProfile(updatedProfile);
    get().addMessage(`🛒 Purchased 1x ${itemId.replace('item_', '').replace(/_/g, ' ')}!`, 'loot');
    
    // Play SFX
    const { audioSettings } = get();
    const sfxVol = (audioSettings.sfxVolume || 0.6) * (audioSettings.masterVolume || 0.7);
    playSynthSFX('loot', sfxVol);
  },

  /**
   * Spend EXP to level up an adventure character
   */
  levelUpCharacter: async (charId) => {
    const { playerProfile } = get();
    if (!playerProfile) return;

    const char = playerProfile.characters[charId];
    if (!char) return;

    if (char.level >= 3) {
      get().addMessage(`${charId.toUpperCase()} is already at max level (Level 3)!`, 'warning');
      return;
    }

    const price = char.level === 1 ? 15 : 30;

    if (playerProfile.totalEXP < price) {
      get().addMessage(`Not enough EXP! Required: ${price} XP, You have: ${playerProfile.totalEXP} XP`, 'warning');
      return;
    }

    const updatedProfile = {
      ...playerProfile,
      totalEXP: playerProfile.totalEXP - price,
      characters: {
        ...playerProfile.characters,
        [charId]: {
          ...char,
          level: char.level + 1,
          maxHP: charId === 'freddista' ? (char.level === 1 ? 16 : 20) : (char.level === 1 ? 12 : 15)
        }
      }
    };

    set({ playerProfile: updatedProfile });
    await savePlayerProfile(updatedProfile);
    get().addMessage(`🎉 ${charId.toUpperCase()} leveled up to Level ${char.level + 1}! Max HP increased!`, 'loot');

    // Play SFX
    const { audioSettings } = get();
    const sfxVol = (audioSettings.sfxVolume || 0.6) * (audioSettings.masterVolume || 0.7);
    playSynthSFX('victory', sfxVol);
  },

  /**
   * Generate map and launch procedural Adventure run
   */
  startAdventureRun: async () => {
    const { selectedAdventureCharacter, adventureEquippedItems, playerProfile, itemRegistry } = get();
    if (!playerProfile) return;

    const char = playerProfile.characters[selectedAdventureCharacter];
    
    // Calculate victories to scale procedural difficulty (Roguelike Ascension)
    const victories = playerProfile.runHistory 
      ? playerProfile.runHistory.filter(r => r.outcome === 'victory').length 
      : 0;

    // 1. Generate the procedural world
    const { rooms, theme } = generateAdventureWorld(selectedAdventureCharacter, char.level, victories);
    
    // 2. Build adventure active session state
    const startRoom = rooms.gen_start;
    const initialState = {
      room: startRoom,
      playerPosition: { ...startRoom.player_start },
      playerHP: char.maxHP || 10,
      maxHP: char.maxHP || 10,
      inventory: [],
      stateFlags: {},
      npcStages: {},
      enemyHP: {},
      entities: (startRoom.entities || []).map(e => ({ ...e })),
      turnCount: 0,
      discoveredRooms: ["0,0,0"],
      abilities: [],
      activeEffects: [],
      generatedWorld: rooms // Store so transitions look up correctly!
    };

    // 3. Inject selected equipped items into player's inventory
    adventureEquippedItems.forEach(itemId => {
      const template = itemRegistry[itemId];
      if (template) {
        initialState.inventory.push({
          ...template,
          itemId,
          type: template.type || 'food'
        });
      }
    });

    // 4. Update player profile: deduct equipped items from starting items pool
    const updatedPool = { ...playerProfile.startingItemsPool };
    adventureEquippedItems.forEach(itemId => {
      if (updatedPool[itemId] > 0) {
        updatedPool[itemId] -= 1;
      }
    });

    const updatedProfile = {
      ...playerProfile,
      startingItemsPool: updatedPool
    };

    // Keep a snapshot for refund logic and tracking Exp gained inside adventureSession
    const adventureSessionData = {
      ...initialState,
      activeCharacter: selectedAdventureCharacter,
      characterLevel: char.level || 1,
      startingItemsSelected: [...adventureEquippedItems],
      startingItemsRefundPool: [...adventureEquippedItems],
      accumulatedExp: 0,
      generatedWorld: rooms
    };

    const rank = victories === 0 ? "Novice" : victories < 3 ? "Adept" : victories < 7 ? "Veteran" : "Grandmaster";
    const freshAdventureLog = [
      { text: `🌲 Run Launched! Entering the procedural ${theme} as ${selectedAdventureCharacter.toUpperCase()} (Lvl ${char.level || 1}, Difficulty: ${rank} - ${victories} Wins)...`, type: 'system', timestamp: Date.now() },
      { text: describeRoom(startRoom, {}), type: 'narrative', timestamp: Date.now() },
    ];

    set({
      playerProfile: updatedProfile,
      gameState: adventureSessionData,
      adventureSession: adventureSessionData,
      gameLog: freshAdventureLog,
      adventureLog: freshAdventureLog,
      activeView: 'game'
    });

    get().handleRoomBgmTransition(startRoom);
    get().startIdleTimer();

    // Persist full Zustand state + Profile to Firestore
    await Promise.all([
      savePlayerProfile(updatedProfile),
      savePlayerSession(get())
    ]);
  },

  /**
   * Complete Adventure Mode run, payout XP, execute starting item refunds, and update history log.
   */
  endAdventureRun: async (outcome) => {
    const { gameState, playerProfile } = get();
    if (!gameState || !playerProfile) return;

    console.log(`endAdventureRun called. Outcome: ${outcome}`);

    const {
      updatedProfile,
      runSummary,
      refundedCount,
      breakdown: { baseXP, enemyXP, lootXP, totalXPGained },
    } = calculateAdventureRunRewards(gameState, playerProfile, outcome);

    // Transition View
    set({
      playerProfile: updatedProfile,
      lastRunSummary: runSummary,
      gameState: null,
      adventureSession: null,
      adventureEquippedItems: [], // Reset packing pool for next run
      activeView: 'adventure_summary'
    });

    get().addMessage(`--- Run Ended (${outcome.toUpperCase()}) ---`, 'system');
    get().addMessage(`⭐ Earned: ${totalXPGained} XP! (Base: ${baseXP}, Enemies: ${enemyXP}, Loot: ${lootXP})`, 'loot');
    if (refundedCount > 0) {
      get().addMessage(`📦 Refunded ${refundedCount} unused starting items back to your pool!`, 'system');
    }

    // Persist full state to Cloud Firestore
    await Promise.all([
      savePlayerProfile(updatedProfile),
      savePlayerSession(get())
    ]);
  },
}));
export const createStore = () => useStore;

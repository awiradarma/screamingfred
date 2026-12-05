import { describe, it, expect } from 'vitest';
import itemsData from '../data/items.json' with { type: 'json' };
import {
  CONQUEST_REWARDS,
  TURN_TAKING_ACTIONS,
  applyAutoRevive,
  applyConquestRewards,
  tickActiveEffects,
  executeShopTrade,
  calculateAdventureRunRewards,
} from '../engine/gameRules.js';

describe('gameRules', () => {
  describe('applyAutoRevive', () => {
    it('leaves an alive player untouched even when holding Magical Pasta', () => {
      const state = {
        playerHP: 4,
        maxHP: 10,
        inventory: [{ itemId: 'magical_pasta', name: 'Magical Pasta', type: 'consumable' }],
      };

      const result = applyAutoRevive(state);
      expect(result.revived).toBe(false);
      expect(result.messages).toEqual([]);
      expect(result.state).toBe(state);
      expect(result.state.inventory).toHaveLength(1);
    });

    it('handles null/undefined state safely', () => {
      const result = applyAutoRevive(null);
      expect(result).toEqual({ state: null, messages: [], revived: false });
    });

    it('leaves a dead player untouched when Magical Pasta is absent', () => {
      const state = {
        playerHP: 0,
        maxHP: 12,
        inventory: [{ itemId: 'food_potato', name: 'Wild Potato', type: 'food' }],
      };

      const result = applyAutoRevive(state);
      expect(result.revived).toBe(false);
      expect(result.messages).toEqual([]);
      expect(result.state.playerHP).toBe(0);
      expect(result.state.inventory).toHaveLength(1);
    });

    it('revives a dead player to maxHP and consumes exactly 1 pasta when holding 2', () => {
      const originalInventory = [
        { itemId: 'food_potato', name: 'Wild Potato', type: 'food' },
        { itemId: 'magical_pasta', name: 'Magical Pasta', type: 'consumable' },
        { itemId: 'magical_pasta', name: 'Magical Pasta', type: 'consumable' },
      ];
      const state = {
        playerHP: 0,
        maxHP: 14,
        inventory: originalInventory,
      };

      const result = applyAutoRevive(state);
      expect(result.revived).toBe(true);
      expect(result.state.playerHP).toBe(14);
      expect(result.state.inventory).toHaveLength(2);
      expect(result.state.inventory.filter(i => i.itemId === 'magical_pasta')).toHaveLength(1);
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].type).toBe('loot');
      expect(result.messages[0].text).toContain('Magical Pasta');
      // Does not mutate original inventory
      expect(originalInventory).toHaveLength(3);
    });

    it('matches Magical Pasta by itemId alone or by name alone and handles negative HP', () => {
      const byIdState = {
        playerHP: -3,
        maxHP: 15,
        inventory: [{ itemId: 'magical_pasta', name: 'Enchanted Noodle', type: 'consumable' }],
      };
      const byIdResult = applyAutoRevive(byIdState);
      expect(byIdResult.revived).toBe(true);
      expect(byIdResult.state.playerHP).toBe(15);
      expect(byIdResult.state.inventory).toEqual([]);

      const byNameState = {
        playerHP: 0,
        inventory: [{ name: 'Magical Pasta', type: 'consumable' }],
      };
      const byNameResult = applyAutoRevive(byNameState);
      expect(byNameResult.revived).toBe(true);
      expect(byNameResult.state.playerHP).toBe(10); // defaults to 10 when maxHP is omitted
      expect(byNameResult.state.inventory).toEqual([]);
    });
  });

  describe('applyConquestRewards', () => {
    it('consumes required items and grants passive ability when a conquest is completed', () => {
      const state = {
        inventory: [
          { itemId: 'clue_empty_fridge', name: 'Empty Fridge Clue', type: 'quest' },
          { itemId: 'flavor_photo', name: 'Old Photo', type: 'quest' },
          { itemId: 'quest_note', name: "Freddista's Note", type: 'quest' },
          { itemId: 'food_potato', name: 'Wild Potato', type: 'food' },
        ],
        abilities: [],
      };

      const result = applyConquestRewards(state);
      expect(result.unlocked).toEqual(['detectives_intuition']);
      expect(result.state.abilities).toHaveLength(1);
      expect(result.state.abilities[0].id).toBe('detectives_intuition');
      expect(result.state.inventory).toEqual([
        { itemId: 'food_potato', name: 'Wild Potato', type: 'food' },
      ]);
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0].type).toBe('system');
      expect(result.messages[1].type).toBe('loot');
      // Original arrays untouched
      expect(state.inventory).toHaveLength(4);
      expect(state.abilities).toHaveLength(0);
    });

    it('matches conquest requirements by requiredItemNames (exact or substring)', () => {
      const state = {
        inventory: [
          { name: 'Magnifying Lens', type: 'quest' },
          { name: 'Polished Shiny Reflector Shard', type: 'quest' },
        ],
        abilities: [],
      };

      const result = applyConquestRewards(state);
      expect(result.unlocked).toEqual(['thermal_sight']);
      expect(result.state.inventory).toHaveLength(0);
    });

    it('does not trigger or consume items when only partial items are present', () => {
      const state = {
        inventory: [
          { itemId: 'clue_empty_fridge', name: 'Empty Fridge Clue', type: 'quest' },
          { itemId: 'flavor_photo', name: 'Old Photo', type: 'quest' },
        ],
        abilities: [],
      };

      const result = applyConquestRewards(state);
      expect(result.unlocked).toEqual([]);
      expect(result.messages).toEqual([]);
      expect(result.state.abilities).toEqual([]);
      expect(result.state.inventory).toHaveLength(2);
    });

    it('does not duplicate or re-consume items if the ability is already owned', () => {
      const existingAbility = CONQUEST_REWARDS[0].ability;
      const state = {
        inventory: [
          { itemId: 'clue_empty_fridge', name: 'Empty Fridge Clue', type: 'quest' },
          { itemId: 'flavor_photo', name: 'Old Photo', type: 'quest' },
          { itemId: 'quest_note', name: "Freddista's Note", type: 'quest' },
        ],
        abilities: [existingAbility],
      };

      const result = applyConquestRewards(state);
      expect(result.unlocked).toEqual([]);
      expect(result.messages).toEqual([]);
      expect(result.state.abilities).toHaveLength(1);
      expect(result.state.inventory).toHaveLength(3);
    });

    it('can unlock multiple conquests in a single evaluation', () => {
      const state = {
        inventory: [
          { itemId: 'item_magnifying_lens', name: 'Magnifying Lens', type: 'quest' },
          { itemId: 'item_shiny_reflector', name: 'Shiny Reflector', type: 'quest' },
          { itemId: 'item_berries', name: 'Rubber Berries', type: 'quest' },
          { itemId: 'item_pollen', name: 'Yellow Pollen', type: 'quest' },
          { itemId: 'item_pillow', name: 'Soft Pillow', type: 'quest' },
        ],
        abilities: [],
      };

      const result = applyConquestRewards(state);
      expect(result.unlocked).toEqual(['natures_bounty_vision', 'thermal_sight']);
      expect(result.state.abilities.map(a => a.id)).toEqual([
        'natures_bounty_vision',
        'thermal_sight',
      ]);
      expect(result.state.inventory).toEqual([]);
      expect(result.messages).toHaveLength(4);
    });

    it('defines all 7 CONQUEST_REWARDS with unique IDs and valid passive ability shapes', () => {
      expect(CONQUEST_REWARDS).toHaveLength(7);

      const conquestIds = new Set();
      const abilityIds = new Set();

      for (const reward of CONQUEST_REWARDS) {
        expect(typeof reward.id).toBe('string');
        expect(reward.id.length).toBeGreaterThan(0);
        expect(conquestIds.has(reward.id)).toBe(false);
        conquestIds.add(reward.id);

        expect(typeof reward.name).toBe('string');
        expect(reward.name.length).toBeGreaterThan(0);
        expect(Array.isArray(reward.requiredItems)).toBe(true);
        expect(reward.requiredItems.length).toBeGreaterThanOrEqual(2);
        expect(Array.isArray(reward.requiredItemNames)).toBe(true);
        expect(reward.requiredItemNames).toHaveLength(reward.requiredItems.length);
        expect(typeof reward.rewardMessage).toBe('string');
        expect(reward.rewardMessage.length).toBeGreaterThan(0);

        const { ability } = reward;
        expect(ability).toBeDefined();
        expect(typeof ability.id).toBe('string');
        expect(ability.id.length).toBeGreaterThan(0);
        expect(abilityIds.has(ability.id)).toBe(false);
        abilityIds.add(ability.id);
        expect(typeof ability.name).toBe('string');
        expect(typeof ability.description).toBe('string');
        expect(ability.type).toBe('passive');
        expect(typeof ability.icon).toBe('string');
        expect(ability.icon.length).toBeGreaterThan(0);
      }
    });
  });

  describe('tickActiveEffects', () => {
    it('ticks reduce_max_hp, clamps maxHP to >= 1 and playerHP <= maxHP, and attaches timestamp', () => {
      const originalEffect = {
        name: 'Energy Drain',
        type: 'reduce_max_hp',
        value: 3,
        duration: 2,
      };
      const state = {
        playerHP: 5,
        maxHP: 5,
        activeEffects: [originalEffect],
      };

      const fixedNow = 1700000000000;
      const tick1 = tickActiveEffects(state, 'move north', fixedNow);

      expect(tick1.state.maxHP).toBe(2);
      expect(tick1.state.playerHP).toBe(2);
      expect(tick1.state.activeEffects).toHaveLength(1);
      expect(tick1.state.activeEffects[0].duration).toBe(1);
      expect(tick1.messages).toHaveLength(1);
      expect(tick1.messages[0]).toMatchObject({
        type: 'danger',
        timestamp: fixedNow,
      });
      // Original effect object must not be mutated
      expect(originalEffect.duration).toBe(2);

      // Second tick clamps maxHP at 1 and expires the effect
      const tick2 = tickActiveEffects(tick1.state, 'attack', fixedNow + 1000);
      expect(tick2.state.maxHP).toBe(1);
      expect(tick2.state.playerHP).toBe(1);
      expect(tick2.state.activeEffects).toEqual([]);
      expect(tick2.messages).toHaveLength(2);
      expect(tick2.messages[0].type).toBe('danger');
      expect(tick2.messages[1]).toEqual({
        text: 'The effect of Energy Drain has worn off.',
        type: 'system',
        timestamp: fixedNow + 1000,
      });
    });

    it('decrements duration of non-drain effects and emits wear-off message on expiration', () => {
      const buff = { name: 'Double Damage', type: 'double_damage', duration: 1 };
      const state = {
        playerHP: 8,
        maxHP: 10,
        activeEffects: [buff],
      };

      const result = tickActiveEffects(state, 'scream', 42);
      expect(result.state.maxHP).toBe(10);
      expect(result.state.playerHP).toBe(8);
      expect(result.state.activeEffects).toEqual([]);
      expect(result.messages).toEqual([
        { text: 'The effect of Double Damage has worn off.', type: 'system', timestamp: 42 },
      ]);
      expect(buff.duration).toBe(1);
    });

    it('does NOT tick effects for non-turn actions like look, help, inventory, or empty input', () => {
      const effect = { name: 'Energy Drain', type: 'reduce_max_hp', value: 2, duration: 3 };
      const state = {
        playerHP: 10,
        maxHP: 10,
        activeEffects: [effect],
      };

      for (const cmd of ['look', 'help', 'inventory', 'l', 'i', 'unknown', '']) {
        const result = tickActiveEffects(state, cmd, 1234);
        expect(result.state).toBe(state);
        expect(result.messages).toEqual([]);
        expect(effect.duration).toBe(3);
      }
    });

    it('ticks effects for every command listed in TURN_TAKING_ACTIONS', () => {
      for (const action of TURN_TAKING_ACTIONS) {
        const state = {
          playerHP: 10,
          maxHP: 10,
          activeEffects: [{ name: 'Focus', type: 'buff', duration: 2 }],
        };
        const result = tickActiveEffects(state, `  ${action.toUpperCase()}  `, 999);
        expect(result.state.activeEffects[0].duration).toBe(1);
      }
    });
  });

  describe('executeShopTrade', () => {
    it('executes an item trade using itemRegistry template and falls back when absent', () => {
      const state = {
        inventory: [
          { itemId: 'item_berries', name: 'Rubber Berries', type: 'resource' },
          { itemId: 'item_berries', name: 'Rubber Berries', type: 'resource' },
        ],
        stateFlags: {},
      };

      const registryTrade = {
        id: 'trade_potato',
        give: { itemId: 'item_berries', name: 'Rubber Berries', count: 2 },
        receive: { type: 'item', itemId: 'food_potato', name: 'Wild Potato', count: 1 },
      };

      const res1 = executeShopTrade(state, registryTrade, itemsData);
      expect(res1.success).toBe(true);
      expect(res1.state.inventory).toHaveLength(1);
      expect(res1.state.inventory[0]).toMatchObject({
        itemId: 'food_potato',
        name: 'Wild Potato',
        type: 'food',
        onUse: itemsData.food_potato.onUse,
      });
      expect(res1.messages[0].type).toBe('loot');

      const fallbackTrade = {
        id: 'trade_mystery',
        give: { itemId: 'food_potato', name: 'Wild Potato', count: 1 },
        receive: { type: 'item', itemId: 'custom_unregistered', name: 'Mystery Cog', count: 1 },
      };

      const res2 = executeShopTrade(res1.state, fallbackTrade, itemsData);
      expect(res2.success).toBe(true);
      expect(res2.state.inventory).toEqual([
        { itemId: 'custom_unregistered', name: 'Mystery Cog', type: 'resource' },
      ]);
    });

    it('executes a max_hp trade boosting maxHP and healing playerHP', () => {
      const state = {
        playerHP: 6,
        maxHP: 10,
        inventory: [{ itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' }],
        stateFlags: {},
      };
      const trade = {
        id: 'hp_upgrade',
        give: { itemId: 'item_coin', name: 'Shiny Coin', count: 1 },
        receive: { type: 'max_hp', value: 5 },
      };

      const result = executeShopTrade(state, trade);
      expect(result.success).toBe(true);
      expect(result.state.maxHP).toBe(15);
      expect(result.state.playerHP).toBe(11);
      expect(result.state.inventory).toEqual([]);
      expect(result.messages[0].type).toBe('loot');
      expect(result.messages[0].text).toContain('Max HP is now 15');
    });

    it('executes an ability trade and appends the new ability', () => {
      const state = {
        inventory: [{ itemId: 'item_rubber', name: 'Rubber Piece', type: 'resource' }],
        abilities: [],
        stateFlags: {},
      };
      const zapAbility = {
        id: 'zap_immunity',
        name: 'Rubber Boots',
        icon: '🥾',
        type: 'passive',
      };
      const trade = {
        id: 'rubber_boots_trade',
        give: { itemId: 'item_rubber', name: 'Rubber Piece', count: 1 },
        receive: { type: 'ability', ability: zapAbility },
      };

      const result = executeShopTrade(state, trade);
      expect(result.success).toBe(true);
      expect(result.state.abilities).toEqual([zapAbility]);
      expect(result.messages[0].text).toContain('Rubber Boots');
    });

    it('rejects trade when player has insufficient items', () => {
      const state = {
        inventory: [{ itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' }],
        stateFlags: {},
      };
      const trade = {
        id: 'expensive_trade',
        give: { itemId: 'item_coin', name: 'Shiny Coin', count: 3 },
        receive: { type: 'max_hp', value: 5 },
      };

      const result = executeShopTrade(state, trade);
      expect(result.success).toBe(false);
      expect(result.state).toBe(state);
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].type).toBe('warning');
      expect(result.messages[0].text).toContain('Required: 3, Have: 1');
    });

    it('enforces maxTrades: 1 via stateFlags and blocks repeat purchases', () => {
      const state = {
        inventory: [
          { itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' },
          { itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' },
        ],
        maxHP: 10,
        playerHP: 10,
        stateFlags: {},
      };
      const uniqueTrade = {
        id: 'one_time_boost',
        maxTrades: 1,
        give: { itemId: 'item_coin', name: 'Shiny Coin', count: 1 },
        receive: { type: 'max_hp', value: 2 },
      };

      const first = executeShopTrade(state, uniqueTrade);
      expect(first.success).toBe(true);
      expect(first.state.stateFlags.trade_completed_one_time_boost).toBe(true);
      expect(first.state.inventory).toHaveLength(1);

      const second = executeShopTrade(first.state, uniqueTrade);
      expect(second.success).toBe(false);
      expect(second.state).toBe(first.state);
      expect(second.messages[0].type).toBe('warning');
      expect(second.messages[0].text).toContain('already completed');
    });

    it('deducts exact requiredCount when player holds surplus matching items and keeps unrelated items', () => {
      const state = {
        inventory: [
          { itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' },
          { itemId: 'keep_me', name: 'Lucky Lace', type: 'quest' },
          { name: 'Shiny Coin', type: 'resource' }, // matches by name
          { itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' },
          { itemId: 'item_coin', name: 'Shiny Coin', type: 'resource' },
        ],
        maxHP: 10,
        playerHP: 10,
        stateFlags: {},
      };
      const trade = {
        id: 'bulk_trade',
        give: { itemId: 'item_coin', name: 'Shiny Coin', count: 2 },
        receive: { type: 'max_hp', value: 3 },
      };

      const result = executeShopTrade(state, trade);
      expect(result.success).toBe(true);
      expect(result.state.inventory).toHaveLength(3);
      expect(result.state.inventory.filter(i => i.itemId === 'keep_me')).toHaveLength(1);
      expect(
        result.state.inventory.filter(i => i.itemId === 'item_coin' || i.name === 'Shiny Coin')
      ).toHaveLength(2);
    });

    it('returns failure cleanly for missing gameState or trade', () => {
      expect(executeShopTrade(null, null)).toEqual({
        success: false,
        state: null,
        messages: [],
      });
    });
  });

  describe('calculateAdventureRunRewards', () => {
    it('computes victory XP formula (base + 2*enemies + 1*newLoot) and deterministic metadata', () => {
      const gameState = {
        room: { theme: 'Electric Desert' },
        activeCharacter: 'freddista',
        turnCount: 27,
        playerHP: 8,
        maxHP: 12,
        stateFlags: {
          goblin_defeated: true,
          barry_defeated: true,
          slime_defeated: false,
          door_unlocked: true,
        },
        startingItemsRefundPool: [],
        inventory: [
          { itemId: 'food_potato', name: 'Wild Potato' },
          { itemId: 'item_obsidian_shard', name: 'Obsidian Shard' },
          { itemId: 'item_berries', name: 'Rubber Berries' },
        ],
      };
      const profile = {
        totalEXP: 40,
        startingItemsPool: { food_potato: 1 },
        runHistory: [],
      };

      const result = calculateAdventureRunRewards(gameState, profile, 'victory', {
        now: 1700000123456,
        isoTimestamp: '2026-05-01T12:00:00.000Z',
        seed: 987654,
      });

      expect(result.breakdown).toEqual({
        baseXP: 10,
        enemyXP: 4,
        lootXP: 3,
        totalXPGained: 17,
      });
      expect(result.refundedCount).toBe(0);
      expect(result.runSummary).toEqual({
        runId: 'run_1700000123456',
        timestamp: '2026-05-01T12:00:00.000Z',
        theme: 'Electric Desert',
        character: 'freddista',
        outcome: 'victory',
        expGained: 17,
        enemiesDefeated: 2,
        turnsTaken: 27,
        finalHP: '8/12',
        finalInventory: ['Wild Potato', 'Obsidian Shard', 'Rubber Berries'],
        seed: 987654,
      });
      expect(result.updatedProfile.totalEXP).toBe(57);
      expect(result.updatedProfile.runHistory).toHaveLength(1);
    });

    it('computes defeat XP formula (base=3, enemy=1 each, loot=0)', () => {
      const gameState = {
        room: {},
        playerHP: 0,
        maxHP: 10,
        turnCount: 9,
        stateFlags: {
          snake_defeated: true,
          rat_defeated: true,
          spider_defeated: true,
        },
        inventory: [
          { itemId: 'food_potato', name: 'Wild Potato' },
          { itemId: 'item_berries', name: 'Rubber Berries' },
        ],
      };
      const profile = { totalEXP: 5, startingItemsPool: {}, runHistory: [] };

      const result = calculateAdventureRunRewards(gameState, profile, 'defeat', {
        now: 1000,
        isoTimestamp: '2026-05-01T00:00:00.000Z',
        seed: 123,
      });

      expect(result.breakdown).toEqual({
        baseXP: 3,
        enemyXP: 3,
        lootXP: 0,
        totalXPGained: 6,
      });
      expect(result.runSummary.theme).toBe('Shoebox Forest');
      expect(result.runSummary.character).toBe('fred');
      expect(result.updatedProfile.totalEXP).toBe(11);
    });

    it('refunds unused starting items without double-refunding when packed twice and only 1 remains', () => {
      const gameState = {
        room: { theme: 'Shoebox Forest' },
        activeCharacter: 'willy',
        playerHP: 10,
        maxHP: 10,
        turnCount: 12,
        stateFlags: {},
        startingItemsRefundPool: ['food_potato', 'food_potato', 'magical_pasta'],
        inventory: [
          { itemId: 'food_potato', name: 'Wild Potato' }, // 1 of 2 packed remains -> refund 1
          { itemId: 'item_berries', name: 'Rubber Berries' }, // newly scavenged -> counts as loot
        ],
      };
      const profile = {
        totalEXP: 0,
        startingItemsPool: { food_potato: 2 },
        runHistory: [],
      };

      const result = calculateAdventureRunRewards(gameState, profile, 'victory', {
        now: 5000,
        isoTimestamp: '2026-05-02T00:00:00.000Z',
        seed: 777,
      });

      expect(result.refundedCount).toBe(1);
      expect(result.updatedProfile.startingItemsPool).toEqual({
        food_potato: 3,
      });
      // Only Rubber Berries counts as new loot (refunded potato excluded)
      expect(result.runSummary.finalInventory).toEqual(['Rubber Berries']);
      expect(result.breakdown.lootXP).toBe(1);
      expect(result.breakdown.totalXPGained).toBe(11);
      // Original inventory and profile pool not mutated
      expect(gameState.inventory).toHaveLength(2);
      expect(profile.startingItemsPool.food_potato).toBe(2);
    });

    it('prepends newest run to runHistory and enforces the 50-entry cap', () => {
      const existingHistory = Array.from({ length: 50 }, (_, i) => ({
        runId: `run_old_${i}`,
        outcome: 'victory',
      }));
      const profile = {
        totalEXP: 100,
        startingItemsPool: {},
        runHistory: existingHistory,
      };
      const gameState = {
        room: { theme: 'Textlandia' },
        playerHP: 10,
        maxHP: 10,
        stateFlags: {},
        inventory: [],
      };

      const result = calculateAdventureRunRewards(gameState, profile, 'victory', {
        now: 999999,
        isoTimestamp: '2026-06-01T00:00:00.000Z',
        seed: 42,
      });

      expect(result.updatedProfile.runHistory).toHaveLength(50);
      expect(result.updatedProfile.runHistory[0].runId).toBe('run_999999');
      expect(result.updatedProfile.runHistory[1].runId).toBe('run_old_0');
      expect(result.updatedProfile.runHistory[49].runId).toBe('run_old_48');
      expect(result.updatedProfile.runHistory.some(r => r.runId === 'run_old_49')).toBe(false);
    });
  });
});

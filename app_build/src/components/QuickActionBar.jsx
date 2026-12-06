import React, { useState, useEffect, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { getAvailableActions, hasMoreDialogue } from '../engine/roomEngine';
import { getConquestForItem } from '../engine/gameRules';
import './QuickActionBar.css';

const STARE_DIRECTIONS = [
  { dir: 'north', label: '⬆ North' },
  { dir: 'south', label: '⬇ South' },
  { dir: 'west', label: '⬅ West' },
  { dir: 'east', label: '➡ East' },
];

function getItemIcon(item) {
  if (item?.icon) return item.icon;
  const name = (item?.name || '').toLowerCase();
  const type = item?.type || '';
  if (name.includes('waffle')) return '🧇';
  if (name.includes('ramen') || name.includes('noodle')) return '🍜';
  if (name.includes('pasta') || type === 'pasta') return '🍝';
  if (name.includes('potato') || type === 'potato') return '🥔';
  if (name.includes('bread') || name.includes('roll')) return '🥖';
  if (name.includes('glowcap') || name.includes('mushroom')) return '🍄';
  if (name.includes('pepper')) return '🌶️';
  if (name.includes('energy drink') || name.includes('drink') || name.includes('potion')) return '⚡';
  if (name.includes('battery') || name.includes('power core')) return '🔋';
  if (name.includes('stick') || name.includes('sword') || type === 'weapon') return '⚔️';
  if (name.includes('lantern') || name.includes('flashlight')) return '🔦';
  if (name.includes('magnifying') || name.includes('lens')) return '🔍';
  if (name.includes('boot')) return '🥾';
  if (name.includes('key')) return '🔑';
  if (name.includes('map')) return '🗺️';
  if (name.includes('note') || name.includes('letter') || name.includes('clue') || name.includes('message')) return '📜';
  if (name.includes('shoelace') || name.includes('lace')) return '🪢';
  if (name.includes('crystal') || name.includes('shard')) return '💎';
  if (name.includes('berries') || name.includes('berry')) return '🍒';
  if (type === 'food') return '🥪';
  if (type === 'tool') return '🔧';
  return '📦';
}

function getItemEffectTag(item) {
  const name = (item?.name || '').toLowerCase();
  const onUse = item?.onUse;

  if (
    item?.itemId === 'food_ultra_potato' ||
    name.includes('ultra golden potato') ||
    (onUse?.action === 'heal' && onUse.value >= 50)
  ) {
    return { label: 'Full HP / 50 Max', tone: 'heal-ultra' };
  }
  if ((onUse?.action === 'heal' || onUse?.action === 'heal_and_cleanse') && onUse.value) {
    return { label: `+${onUse.value} HP`, tone: 'heal' };
  }
  if (name.includes('wild potato')) return { label: '+5 HP', tone: 'heal' };
  if (name.includes('syrup waffle')) return { label: '+8 HP', tone: 'heal' };
  if (name.includes('instant ramen')) return { label: '+4 HP', tone: 'heal' };
  if (name.includes('stale breadroll') || name.includes('glowcap') || name.includes('energy drink')) {
    return { label: '+3 HP', tone: 'heal' };
  }
  if (onUse?.action === 'apply_effect') {
    if (onUse.effect?.type === 'double_damage') return { label: '2x DMG', tone: 'buff' };
    if (onUse.effect?.type === 'damage_reduction') return { label: 'Shield', tone: 'buff' };
    return { label: 'Buff', tone: 'buff' };
  }
  if (onUse?.action === 'grant_ability') return { label: 'Tool', tone: 'tool' };
  if (item?.type === 'weapon' || (onUse?.action === 'damage_enemy' && item?.type !== 'tool')) {
    return { label: 'Weapon', tone: 'weapon' };
  }
  if (item?.type === 'tool' || onUse?.action === 'unlock') {
    return { label: 'Tool', tone: 'tool' };
  }
  if (getConquestForItem(item)) {
    return { label: 'Conquest', tone: 'quest' };
  }
  if (item?.type === 'quest') {
    return { label: 'Quest', tone: 'quest' };
  }
  return { label: item?.type ? item.type.charAt(0).toUpperCase() + item.type.slice(1) : 'Item', tone: 'quest' };
}

export default function QuickActionBar({ onSubmit, disabled }) {
  const gameState = useStore((s) => s.gameState);
  const openShop = useStore((s) => s.openShop);
  const setMenuOpen = useStore((s) => s.setMenuOpen);

  // 'items' | 'stare' | null
  const [activeTray, setActiveTray] = useState(null);

  const currentTileType = gameState?.room?.grid?.[gameState?.playerPosition?.y]?.[gameState?.playerPosition?.x];
  const currentTileData = currentTileType ? gameState?.room?.tiles?.[currentTileType] : null;
  const inventory = useMemo(() => gameState?.inventory || [], [gameState?.inventory]);

  const availableActions = useMemo(
    () => (gameState ? getAvailableActions(gameState) : []),
    [gameState]
  );

  const moreDialogue = Boolean(
    gameState &&
    currentTileType &&
    typeof hasMoreDialogue === 'function' &&
    hasMoreDialogue(gameState, currentTileType)
  );

  const canTalk = moreDialogue || availableActions.includes('talk');
  const canInteract = availableActions.includes('interact');
  const canTrade = availableActions.includes('trade') && Boolean(currentTileData?.npc?.trades);
  const canAttack = availableActions.includes('attack');
  const canScream = availableActions.includes('scream');
  const canStare = availableActions.includes('stare');
  const canDeduce = availableActions.includes('deduce');
  const canLah = availableActions.includes('lah');
  const canBridge = availableActions.includes('bridge');
  const hasInventory = inventory.length > 0;

  const isItemTrayOpen = !disabled && activeTray === 'items' && hasInventory;
  const isStareStripOpen = !disabled && activeTray === 'stare' && canStare;
  const isTrayOpen = isItemTrayOpen || isStareStripOpen;

  // Pause 15s enemy idle attack timer while the inline tray or stare strip is open
  useEffect(() => {
    setMenuOpen?.('quick_action_tray', isTrayOpen);
    return () => {
      setMenuOpen?.('quick_action_tray', false);
    };
  }, [isTrayOpen, setMenuOpen]);

  const groupedInventory = useMemo(() => {
    const groups = [];
    inventory.forEach((item) => {
      const existing = groups.find((g) => g.name === item.name);
      if (existing) {
        existing.count += 1;
      } else {
        groups.push({ ...item, count: 1 });
      }
    });

    // Sort usable items (item.onUse) FIRST, with healing items right at the front
    groups.sort((a, b) => {
      const aUsable = Boolean(a.onUse);
      const bUsable = Boolean(b.onUse);
      if (aUsable !== bUsable) return aUsable ? -1 : 1;
      const aHeal = a.onUse?.action === 'heal' || a.onUse?.action === 'heal_and_cleanse';
      const bHeal = b.onUse?.action === 'heal' || b.onUse?.action === 'heal_and_cleanse';
      if (aHeal !== bHeal) return aHeal ? -1 : 1;
      return 0;
    });

    return groups;
  }, [inventory]);

  if (!gameState) return null;

  const runCommand = (cmd) => {
    if (disabled) return;
    setActiveTray(null);
    onSubmit(cmd);
  };

  const handleTrade = () => {
    if (disabled || !currentTileData?.npc?.trades) return;
    setActiveTray(null);
    openShop?.(currentTileType, currentTileData.npc.name, currentTileData.npc.trades);
  };

  const toggleTray = (trayName) => {
    if (disabled) return;
    setActiveTray((prev) => (prev === trayName ? null : trayName));
  };

  return (
    <div className={`quick-action-bar-wrapper ${disabled ? 'is-disabled' : ''}`}>
      {/* Inline Stare Direction Strip */}
      {isStareStripOpen && (
        <div className="qab-tray qab-stare-strip" role="region" aria-label="Choose stare direction">
          <span className="qab-tray-label">👁️ Stare where?</span>
          <div className="qab-stare-buttons">
            {STARE_DIRECTIONS.map(({ dir, label }) => (
              <button
                key={dir}
                type="button"
                className="qab-dir-btn"
                onClick={() => runCommand(`stare ${dir}`)}
                disabled={disabled}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="qab-tray-close"
            onClick={() => setActiveTray(null)}
            aria-label="Close stare direction strip"
          >
            ✕
          </button>
        </div>
      )}

      {/* Inline 1-Tap Item Tray */}
      {isItemTrayOpen && (
        <div className="qab-tray qab-item-tray" role="region" aria-label="Use an item">
          <div className="qab-tray-header">
            <span className="qab-tray-label">🎒 Tap an item to use it</span>
            <button
              type="button"
              className="qab-tray-close"
              onClick={() => setActiveTray(null)}
              aria-label="Close item tray"
            >
              ✕
            </button>
          </div>
          <div className="qab-item-grid">
            {groupedInventory.map((item, idx) => {
              const icon = getItemIcon(item);
              const tag = getItemEffectTag(item);
              const isUsable = Boolean(item.onUse);
              return (
                <button
                  key={`${item.itemId || item.name}-${idx}`}
                  type="button"
                  className={`qab-item-btn ${isUsable ? 'is-usable' : 'is-passive'}`}
                  onClick={() => runCommand(`use ${item.name}`)}
                  disabled={disabled}
                  title={item.description || item.name}
                >
                  <span className="qab-item-icon">{icon}</span>
                  <span className="qab-item-name">
                    {item.name}
                    {item.count > 1 ? ` ×${item.count}` : ''}
                  </span>
                  <span className={`qab-item-tag tag-${tag.tone}`}>{tag.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Contextual Action Row */}
      <div className="quick-action-bar" role="toolbar" aria-label="Quick actions">
        {canTalk && (
          <button
            type="button"
            className={`qab-btn ${moreDialogue ? 'qab-keep-talking' : 'qab-talk'}`}
            onClick={() => runCommand('talk')}
            disabled={disabled}
          >
            {moreDialogue ? '💬 Keep Talking!' : '💬 Talk'}
          </button>
        )}

        {canInteract && (
          <button
            type="button"
            className="qab-btn qab-interact"
            onClick={() => runCommand('interact')}
            disabled={disabled}
          >
            ✋ Interact
          </button>
        )}

        {canTrade && (
          <button
            type="button"
            className="qab-btn qab-trade"
            onClick={handleTrade}
            disabled={disabled}
          >
            🛒 Trade
          </button>
        )}

        {canAttack && (
          <button
            type="button"
            className="qab-btn qab-attack"
            onClick={() => runCommand('attack')}
            disabled={disabled}
          >
            ⚔️ Attack
          </button>
        )}

        {canScream && (
          <button
            type="button"
            className="qab-btn qab-scream"
            onClick={() => runCommand('scream')}
            disabled={disabled}
          >
            😱 Scream
          </button>
        )}

        {canStare && (
          <button
            type="button"
            className={`qab-btn qab-stare ${isStareStripOpen ? 'is-active' : ''}`}
            onClick={() => toggleTray('stare')}
            disabled={disabled}
            aria-expanded={isStareStripOpen}
          >
            👁️ Stare
          </button>
        )}

        {canDeduce && (
          <button
            type="button"
            className="qab-btn qab-deduce"
            onClick={() => runCommand('deduce')}
            disabled={disabled}
          >
            🕵️ Deduce
          </button>
        )}

        {canLah && (
          <button
            type="button"
            className="qab-btn qab-special"
            onClick={() => runCommand('lah')}
            disabled={disabled}
          >
            📢 Yell Lah
          </button>
        )}

        {canBridge && (
          <button
            type="button"
            className="qab-btn qab-special"
            onClick={() => runCommand('bridge')}
            disabled={disabled}
          >
            🍌 Form Bridge
          </button>
        )}

        {hasInventory && (
          <button
            type="button"
            className={`qab-btn qab-use ${isItemTrayOpen ? 'is-active' : ''}`}
            onClick={() => toggleTray('items')}
            disabled={disabled}
            aria-expanded={isItemTrayOpen}
          >
            🎒 Use Item
            <span className="qab-count-pill">{inventory.length}</span>
          </button>
        )}

        <button
          type="button"
          className="qab-btn qab-look"
          onClick={() => runCommand('look')}
          disabled={disabled}
        >
          👁️ Look
        </button>

        <button
          type="button"
          className="qab-btn qab-hint"
          onClick={() => runCommand('hint')}
          disabled={disabled}
        >
          💡 Hint
        </button>
      </div>
    </div>
  );
}

import React, { useState, useRef, useEffect } from 'react';
import { useStore } from '../store/useStore';
import './MobileController.css';

import { getAvailableActions, hasMoreDialogue } from '../engine/roomEngine';

/**
 * MobileController — Floating touch controls for movement and actions.
 * Only visible on small screens.
 */
const checkBlocking = (lastActionTimeRef, update = true) => {
  const now = Date.now();
  if (now - lastActionTimeRef.current < 150) return true;
  if (update) lastActionTimeRef.current = now;
  return false;
};

const STARE_DIRECTIONS = [
  { dir: 'north', label: '⬆ North' },
  { dir: 'south', label: '⬇ South' },
  { dir: 'west', label: '⬅ West' },
  { dir: 'east', label: '➡ East' },
];

function getItemHealTag(item) {
  const name = (item?.name || '').toLowerCase();
  if (
    item?.itemId === 'food_ultra_potato' ||
    name.includes('ultra golden potato') ||
    (item?.onUse?.action === 'heal' && item.onUse.value >= 50)
  ) {
    return 'Full HP / 50 Max';
  }
  if ((item?.onUse?.action === 'heal' || item?.onUse?.action === 'heal_and_cleanse') && item.onUse.value) {
    return `+${item.onUse.value} HP`;
  }
  if (name.includes('wild potato')) return '+5 HP';
  if (name.includes('syrup waffle')) return '+8 HP';
  if (name.includes('instant ramen')) return '+4 HP';
  if (name.includes('stale breadroll') || name.includes('glowcap') || name.includes('energy drink')) return '+3 HP';
  if (item?.onUse?.action === 'apply_effect') {
    if (item.onUse.effect?.type === 'double_damage') return '2x DMG';
    if (item.onUse.effect?.type === 'damage_reduction') return 'Shield';
    return 'Buff';
  }
  return '';
}

export default function MobileController({ onSubmit, disabled }) {
  const [showActions, setShowActions] = useState(false);
  const [showItemSelection, setShowItemSelection] = useState(false);
  const [showStareDirs, setShowStareDirs] = useState(false);
  const { gameState, openShop, setMenuOpen } = useStore();
  const inventory = gameState?.inventory || [];

  const isAnyMenuOpen = showActions || showItemSelection || showStareDirs;

  useEffect(() => {
    setMenuOpen?.('mobile_controller', isAnyMenuOpen);
    return () => {
      setMenuOpen?.('mobile_controller', false);
    };
  }, [isAnyMenuOpen, setMenuOpen]);

  const groupedInventory = [];
  inventory.forEach(item => {
    const existing = groupedInventory.find(g => g.name === item.name);
    if (existing) {
      existing.count += 1;
    } else {
      groupedInventory.push({ ...item, count: 1 });
    }
  });
  groupedInventory.sort((a, b) => Number(Boolean(b.onUse)) - Number(Boolean(a.onUse)));

  // Track last interaction time to prevent ghost clicks/rapid fire
  const lastActionTime = useRef(0);

  const handleMove = (dir) => {
    if (disabled || checkBlocking(lastActionTime, true)) return;
    onSubmit(dir);
    setShowActions(false);
    setShowItemSelection(false);
    setShowStareDirs(false);
  };

  const handleAction = (action) => {
    if (disabled || checkBlocking(lastActionTime)) return;

    if (action === 'trade') {
      if (gameState) {
        const tileType = gameState.room.grid[gameState.playerPosition.y]?.[gameState.playerPosition.x];
        const tileData = gameState.room.tiles?.[tileType];
        if (tileData?.npc?.trades) {
          openShop(tileType, tileData.npc.name, tileData.npc.trades);
        }
      }
      setShowActions(false);
      setShowItemSelection(false);
      setShowStareDirs(false);
      return;
    }

    if (action === 'use') {
      if (inventory.length === 0) {
        setShowActions(false);
        return;
      }
      setShowStareDirs(false);
      setShowItemSelection(true);
      return;
    }

    if (action === 'stare') {
      setShowItemSelection(false);
      setShowStareDirs(true);
      return;
    }

    onSubmit(action);
    setShowActions(false);
    setShowItemSelection(false);
    setShowStareDirs(false);
  };

  const handleStareDir = (dir) => {
    if (disabled || checkBlocking(lastActionTime)) return;
    onSubmit(`stare ${dir}`);
    setShowActions(false);
    setShowItemSelection(false);
    setShowStareDirs(false);
  };

  const handleUseItem = (item) => {
    if (disabled || checkBlocking(lastActionTime)) return;
    onSubmit(`use ${item.name}`);
    setShowActions(false);
    setShowItemSelection(false);
    setShowStareDirs(false);
  };

  const toggleActions = (e) => {
    e.stopPropagation();
    // Don't update the timer for menu toggles, just check it
    if (disabled || checkBlocking(lastActionTime, false)) return;

    if (showItemSelection) {
      setShowItemSelection(false);
    } else if (showStareDirs) {
      setShowStareDirs(false);
    } else {
      setShowActions(!showActions);
    }
  };

  const closeMenus = () => {
    setShowActions(false);
    setShowItemSelection(false);
    setShowStareDirs(false);
  };

  const currentTileType = gameState?.room?.grid?.[gameState?.playerPosition?.y]?.[gameState?.playerPosition?.x];
  const hasMoreNpcDialogue = Boolean(
    gameState && currentTileType && typeof hasMoreDialogue === 'function' && hasMoreDialogue(gameState, currentTileType)
  );
  const availableActionIds = gameState ? getAvailableActions(gameState) : [];
  const allActions = [
    { id: 'interact', label: 'Interact', icon: '✋' },
    { id: 'talk', label: hasMoreNpcDialogue ? 'Keep Talking' : 'Talk', icon: '💬' },
    { id: 'trade', label: 'Trade', icon: '🛒' },
    { id: 'use', label: 'Use', icon: '🎒' },
    { id: 'attack', label: 'Attack', icon: '⚔️' },
    { id: 'scream', label: 'Scream', icon: '😱' },
    { id: 'stare', label: 'Stare', icon: '👁️' },
    { id: 'deduce', label: 'Deduce', icon: '🕵️' },
    { id: 'lah', label: 'Yell Lah', icon: '📢' },
    { id: 'bridge', label: 'Form Bridge', icon: '🍌' },
    { id: 'hint', label: 'Hint', icon: '💡' },
  ];

  const actions = allActions.filter(
    a => availableActionIds.includes(a.id) || (a.id === 'talk' && hasMoreNpcDialogue) || a.id === 'hint'
  );

  return (
    <div className={`mobile-controller ${disabled ? 'is-disabled' : ''}`}>
      {/* Backdrop for catching stray clicks and closing menus */}
      <div
        className={`controller-backdrop ${isAnyMenuOpen ? 'is-visible' : ''}`}
        onClick={closeMenus}
      />

      {/* Action Menu (Main) - Positioned Left */}
      <div className={`action-menu ${showActions && !showItemSelection && !showStareDirs ? 'is-visible' : ''}`}>
        {actions.map(action => (
          <button
            key={action.id}
            className={`action-btn btn-${action.id}`}
            onClick={(e) => {
              e.stopPropagation();
              handleAction(action.id);
            }}
            disabled={action.id === 'use' && inventory.length === 0}
            aria-label={action.label}
          >
            <span className="action-icon">{action.icon}</span>
            <span className="action-label">{action.label}</span>
          </button>
        ))}
      </div>

      {/* Item Selection Menu - Positioned Right (Above D-Pad) */}
      <div className={`action-menu item-selection-menu ${showItemSelection ? 'is-visible' : ''}`}>
        <div className="menu-header">Use what?</div>
        <div className="item-list-scroll">
          {groupedInventory.map((item, idx) => {
            const healTag = getItemHealTag(item);
            return (
              <button
                key={`${item.itemId || item.name}-${idx}`}
                className="action-btn item-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  handleUseItem(item);
                }}
              >
                <span className="action-label">
                  {item.name}
                  {healTag ? ` (${healTag})` : ''}
                  {item.count > 1 ? ` x${item.count}` : ''}
                </span>
              </button>
            );
          })}
        </div>
        <button
          className="action-btn cancel-btn btn-back"
          onClick={(e) => {
            e.stopPropagation();
            setShowItemSelection(false);
          }}
        >
          <span className="action-label">Back</span>
        </button>
      </div>

      {/* Stare Direction Picker */}
      <div className={`action-menu item-selection-menu stare-dir-menu ${showStareDirs ? 'is-visible' : ''}`}>
        <div className="menu-header">Stare where?</div>
        <div className="item-list-scroll">
          {STARE_DIRECTIONS.map(({ dir, label }) => (
            <button
              key={dir}
              className="action-btn item-btn"
              onClick={(e) => {
                e.stopPropagation();
                handleStareDir(dir);
              }}
              aria-label={`Stare ${dir}`}
            >
              <span className="action-label">{label}</span>
            </button>
          ))}
        </div>
        <button
          className="action-btn cancel-btn btn-back"
          onClick={(e) => {
            e.stopPropagation();
            setShowStareDirs(false);
          }}
        >
          <span className="action-label">Back</span>
        </button>
      </div>

      {/* D-Pad controls */}
      <div className="dpad-container" onClick={e => e.stopPropagation()}>
        <button
          className="dpad-btn dpad-n"
          onClick={() => handleMove('north')}
          aria-label="Move North"
        >
          <span className="arrow">▲</span>
        </button>
        <button
          className="dpad-btn dpad-w"
          onClick={() => handleMove('west')}
          aria-label="Move West"
        >
          <span className="arrow">◀</span>
        </button>

        {/* Central Action Toggle */}
        <button
          className={`dpad-center ${isAnyMenuOpen ? 'is-active' : ''}`}
          onClick={toggleActions}
          aria-label="Toggle Actions"
        >
          <div className="btn-inner">
            {isAnyMenuOpen ? '✕' : 'ACT'}
          </div>
        </button>

        <button
          className="dpad-btn dpad-e"
          onClick={() => handleMove('east')}
          aria-label="Move East"
        >
          <span className="arrow">▶</span>
        </button>
        <button
          className="dpad-btn dpad-s"
          onClick={() => handleMove('south')}
          aria-label="Move South"
        >
          <span className="arrow">▼</span>
        </button>
      </div>
    </div>
  );
}

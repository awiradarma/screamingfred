import { describe, it, expect } from 'vitest';
import { parseCommand, getHelpText } from '../engine/commandParser.js';

describe('commandParser', () => {
  describe('bare direction shortcuts', () => {
    it.each([
      ['n', 'north'],
      ['north', 'north'],
      ['up', 'north'],
      ['s', 'south'],
      ['south', 'south'],
      ['down', 'south'],
      ['e', 'east'],
      ['east', 'east'],
      ['right', 'east'],
      ['w', 'west'],
      ['west', 'west'],
      ['left', 'west'],
    ])('parses bare direction "%s" as move %s', (input, expectedDirection) => {
      const result = parseCommand(input);
      expect(result).toEqual({
        action: 'move',
        target: expectedDirection,
        raw: input,
      });
    });

    it('does not treat multi-word input starting with a direction as a bare direction shortcut', () => {
      const result = parseCommand('north pole');
      expect(result).toEqual({
        action: 'unknown',
        target: 'pole',
        raw: 'north pole',
      });
    });
  });

  describe('explicit move commands', () => {
    it.each([
      ['move', 'n', 'north'],
      ['move', 'north', 'north'],
      ['move', 'up', 'north'],
      ['go', 's', 'south'],
      ['go', 'south', 'south'],
      ['go', 'down', 'south'],
      ['walk', 'e', 'east'],
      ['walk', 'east', 'east'],
      ['walk', 'right', 'east'],
      ['move', 'w', 'west'],
      ['go', 'west', 'west'],
      ['walk', 'left', 'west'],
    ])('parses "%s %s" as move %s', (verb, dir, expectedDirection) => {
      const input = `${verb} ${dir}`;
      expect(parseCommand(input)).toEqual({
        action: 'move',
        target: expectedDirection,
        raw: input,
      });
    });

    it('preserves invalid direction targets for downstream handler validation', () => {
      expect(parseCommand('move diagonally')).toEqual({
        action: 'move',
        target: 'diagonally',
        raw: 'move diagonally',
      });
      expect(parseCommand('go nowhere fast')).toEqual({
        action: 'move',
        target: 'nowhere fast',
        raw: 'go nowhere fast',
      });
    });

    it('returns null target when move verb is given without a direction', () => {
      expect(parseCommand('move')).toEqual({ action: 'move', target: null, raw: 'move' });
      expect(parseCommand('go')).toEqual({ action: 'move', target: null, raw: 'go' });
      expect(parseCommand('walk')).toEqual({ action: 'move', target: null, raw: 'walk' });
    });
  });

  describe('action aliases', () => {
    it.each([
      ['look', 'look'],
      ['l', 'look'],
      ['examine', 'look'],
      ['interact', 'interact'],
      ['open', 'interact'],
      ['search', 'interact'],
      ['touch', 'interact'],
      ['scream', 'scream'],
      ['yell', 'scream'],
      ['shout', 'scream'],
      ['inventory', 'inventory'],
      ['i', 'inventory'],
      ['items', 'inventory'],
      ['help', 'help'],
      ['?', 'help'],
      ['commands', 'help'],
      ['talk', 'talk'],
      ['speak', 'talk'],
      ['chat', 'talk'],
      ['attack', 'attack'],
      ['hit', 'attack'],
      ['fight', 'attack'],
      ['use', 'use'],
      ['apply', 'use'],
      ['consume', 'use'],
      ['stare', 'stare'],
      ['glare', 'stare'],
      ['gaze', 'stare'],
      ['deduce', 'deduce'],
      ['magnify', 'deduce'],
      ['scan', 'deduce'],
      ['lah', 'lah'],
      ['bridge', 'bridge'],
      ['lay', 'bridge'],
    ])('resolves alias "%s" to action "%s"', (alias, expectedAction) => {
      expect(parseCommand(alias)).toEqual({
        action: expectedAction,
        target: null,
        raw: alias,
      });
    });
  });

  describe('whitespace, casing, targets, and edge cases', () => {
    it('trims leading/trailing whitespace and collapses internal whitespace', () => {
      expect(parseCommand('   use   Ultra   Golden   Potato   ')).toEqual({
        action: 'use',
        target: 'ultra golden potato',
        raw: 'use   Ultra   Golden   Potato',
      });
      expect(parseCommand('\t\n  n \t')).toEqual({
        action: 'move',
        target: 'north',
        raw: 'n',
      });
    });

    it('handles mixed-case commands and multi-word targets', () => {
      expect(parseCommand('Use Ultra Golden Potato')).toEqual({
        action: 'use',
        target: 'ultra golden potato',
        raw: 'Use Ultra Golden Potato',
      });
      expect(parseCommand('GO   RIGHT')).toEqual({
        action: 'move',
        target: 'east',
        raw: 'GO   RIGHT',
      });
      expect(parseCommand('SEARCH Empty Fridge')).toEqual({
        action: 'interact',
        target: 'empty fridge',
        raw: 'SEARCH Empty Fridge',
      });
      expect(parseCommand('GLARE North')).toEqual({
        action: 'stare',
        target: 'north',
        raw: 'GLARE North',
      });
    });

    it('handles empty or whitespace-only input', () => {
      expect(parseCommand('')).toEqual({ action: 'empty', target: null, raw: '' });
      expect(parseCommand('     ')).toEqual({ action: 'empty', target: null, raw: '' });
      expect(parseCommand('\t\n  ')).toEqual({ action: 'empty', target: null, raw: '' });
    });

    it('marks unrecognized commands as unknown while preserving target and raw', () => {
      expect(parseCommand('dance')).toEqual({
        action: 'unknown',
        target: null,
        raw: 'dance',
      });
      expect(parseCommand('teleport home now')).toEqual({
        action: 'unknown',
        target: 'home now',
        raw: 'teleport home now',
      });
    });
  });

  describe('getHelpText', () => {
    it('returns structured command help entries covering core actions', () => {
      const help = getHelpText();
      expect(Array.isArray(help)).toBe(true);
      expect(help.length).toBeGreaterThanOrEqual(10);

      for (const entry of help) {
        expect(typeof entry.cmd).toBe('string');
        expect(entry.cmd.length).toBeGreaterThan(0);
        expect(typeof entry.desc).toBe('string');
        expect(entry.desc.length).toBeGreaterThan(0);
      }

      const joinedCommands = help.map(h => h.cmd).join(' ');
      expect(joinedCommands).toContain('look');
      expect(joinedCommands).toContain('move');
      expect(joinedCommands).toContain('interact');
      expect(joinedCommands).toContain('talk');
      expect(joinedCommands).toContain('use');
      expect(joinedCommands).toContain('scream');
      expect(joinedCommands).toContain('attack');
      expect(joinedCommands).toContain('inventory');
      expect(joinedCommands).toContain('stare');
      expect(joinedCommands).toContain('deduce');
      expect(joinedCommands).toContain('help');
    });
  });
});

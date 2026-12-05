import React, { useState, useRef, useCallback } from 'react';

/**
 * CommandInput — Text input bar with command history.
 */
export default function CommandInput({ onSubmit, disabled }) {
  const [value, setValue] = useState('');
  const [history, setHistory] = useState([]);
  const [, setHistoryIndex] = useState(-1);
  const inputRef = useRef(null);

  const handleSubmit = useCallback((e) => {
    e.preventDefault();
    if (disabled) return;
    const trimmed = value.trim();
    if (!trimmed) return;

    onSubmit(trimmed);
    setHistory(prev => [trimmed, ...prev].slice(0, 50));
    setHistoryIndex(-1);
    setValue('');
  }, [value, onSubmit, disabled]);

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHistoryIndex(prev => {
        const next = Math.min(prev + 1, history.length - 1);
        if (next >= 0 && history[next]) setValue(history[next]);
        return next;
      });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHistoryIndex(prev => {
        const next = prev - 1;
        if (next < 0) {
          setValue('');
          return -1;
        }
        if (history[next]) setValue(history[next]);
        return next;
      });
    }
  }, [history]);

  // Auto-focus on mount and after submit
  React.useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const isSendDisabled = disabled || !value.trim();

  return (
    <form className="command-input-form" onSubmit={handleSubmit}>
      <span className="command-prompt">&gt;</span>
      <input
        ref={inputRef}
        type="text"
        className="command-input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Enter command..."
        disabled={disabled}
        autoComplete="off"
        spellCheck="false"
        autoFocus
      />
      <button
        type="submit"
        className="command-send-btn"
        disabled={isSendDisabled}
        aria-label="Send command"
        style={{
          marginLeft: '8px',
          minHeight: '36px',
          minWidth: '64px',
          padding: '6px 14px',
          borderRadius: '6px',
          border: `1px solid ${isSendDisabled ? 'rgba(255, 255, 255, 0.14)' : 'var(--accent-cyan)'}`,
          background: isSendDisabled ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 229, 255, 0.18)',
          color: isSendDisabled ? 'var(--text-muted)' : 'var(--accent-cyan)',
          fontFamily: 'var(--font-display)',
          fontSize: '0.85rem',
          fontWeight: 700,
          letterSpacing: '0.03em',
          cursor: isSendDisabled ? 'not-allowed' : 'pointer',
          opacity: isSendDisabled ? 0.55 : 1,
          flexShrink: 0,
          touchAction: 'manipulation',
          transition: 'background 0.15s ease, color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease',
        }}
      >
        Send
      </button>
    </form>
  );
}

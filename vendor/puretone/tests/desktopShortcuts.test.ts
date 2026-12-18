import { describe, expect, it, vi } from 'vitest';
import {
  dispatchDesktopKeydown,
  isEditableKeyboardTarget,
  type DesktopShortcutHandlers,
} from '@/desktop/useDesktopShortcuts';

function createHandlers(): DesktopShortcutHandlers {
  return {
    onTogglePlay: vi.fn(),
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onVolumeUp: vi.fn(),
    onVolumeDown: vi.fn(),
    onFocusSearch: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onEscape: vi.fn(),
    onHistoryBack: vi.fn(),
    onHistoryForward: vi.fn(),
  };
}

function makeKeyEvent(overrides: Partial<Parameters<typeof dispatchDesktopKeydown>[0]> = {}) {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: { tagName: 'DIV' } as unknown as EventTarget,
    preventDefault: vi.fn(),
    ...overrides,
  };
}

describe('Desktop Keyboard Shortcuts Controller', () => {
  it('identifies editable input/textarea/contentEditable targets safely', () => {
    expect(isEditableKeyboardTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: 'textarea' } as unknown as EventTarget)).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
  });

  it('dispatches playback, volume, search, fullscreen, history, and Escape shortcuts', () => {
    const h = createHandlers();

    expect(dispatchDesktopKeydown(makeKeyEvent({ code: 'Space', key: ' ' }), h)).toBe(true);
    expect(h.onTogglePlay).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'ArrowRight', ctrlKey: true }), h)).toBe(true);
    expect(h.onNext).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'ArrowLeft', ctrlKey: true }), h)).toBe(true);
    expect(h.onPrevious).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'ArrowUp', ctrlKey: true }), h)).toBe(true);
    expect(h.onVolumeUp).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'ArrowDown', ctrlKey: true }), h)).toBe(true);
    expect(h.onVolumeDown).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'k', ctrlKey: true }), h)).toBe(true);
    expect(h.onFocusSearch).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'F11' }), h)).toBe(true);
    expect(h.onToggleFullscreen).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'ArrowLeft', altKey: true }), h)).toBe(true);
    expect(h.onHistoryBack).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'Escape' }), h)).toBe(true);
    expect(h.onEscape).toHaveBeenCalledTimes(1);
  });

  it('ignores Space and transport shortcuts while typing inside INPUT, but still honors Ctrl+K and Esc', () => {
    const h = createHandlers();
    const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;

    expect(dispatchDesktopKeydown(makeKeyEvent({ code: 'Space', key: ' ', target: inputTarget }), h)).toBe(false);
    expect(h.onTogglePlay).not.toHaveBeenCalled();

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'k', ctrlKey: true, target: inputTarget }), h)).toBe(true);
    expect(h.onFocusSearch).toHaveBeenCalledTimes(1);

    expect(dispatchDesktopKeydown(makeKeyEvent({ key: 'Escape', target: inputTarget }), h)).toBe(true);
    expect(h.onEscape).toHaveBeenCalledTimes(1);
  });
});

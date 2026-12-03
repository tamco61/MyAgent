import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_SIDEBAR_WIDTH = 272;
export const MIN_SIDEBAR_WIDTH = 200;
export const MAX_SIDEBAR_WIDTH = 480;
export const DEFAULT_CHAT_WIDTH = 420;
export const MIN_CHAT_WIDTH = 320;
export const MAX_CHAT_WIDTH = 760;
export const MIN_CENTER_WIDTH = 320;

const LS_SIDEBAR_KEY = 'synapse.layout.sidebarWidth';
const LS_CHAT_KEY = 'synapse.layout.chatWidth';
const LS_SIDEBAR_OPEN_KEY = 'synapse.layout.sidebarOpen';
const LS_CHAT_OPEN_KEY = 'synapse.layout.chatOpen';

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  } catch {
    return fallback;
  }
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export type MobilePane = 'sidebar' | 'workspace' | 'chat';
export type DragPane = 'sidebar' | 'chat';

export function useWorkspaceLayout({ showCenter }: { showCenter: boolean }) {
  const [mobilePane, setMobilePane] = useState<MobilePane>('chat');
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readStoredWidth(LS_SIDEBAR_KEY, DEFAULT_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
  );
  const [chatWidth, setChatWidth] = useState(() =>
    readStoredWidth(LS_CHAT_KEY, DEFAULT_CHAT_WIDTH, MIN_CHAT_WIDTH, MAX_CHAT_WIDTH)
  );
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    readStoredBool(LS_SIDEBAR_OPEN_KEY, true)
  );
  const [chatOpen, setChatOpen] = useState(() =>
    readStoredBool(LS_CHAT_OPEN_KEY, true)
  );
  const [draggingPane, setDraggingPane] = useState<DragPane | null>(null);

  const layoutRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    pane: DragPane;
    startX: number;
    startWidth: number;
  } | null>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const chatWidthRef = useRef(chatWidth);
  chatWidthRef.current = chatWidth;

  const showWorkspaceCenter = showCenter || !chatOpen;

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SIDEBAR_KEY, String(sidebarWidth));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_CHAT_KEY, String(chatWidth));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [chatWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SIDEBAR_OPEN_KEY, String(sidebarOpen));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [sidebarOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_CHAT_OPEN_KEY, String(chatOpen));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [chatOpen]);

  useEffect(() => {
    if (!showCenter && mobilePane === 'workspace') {
      setMobilePane('chat');
    }
  }, [showCenter, mobilePane]);

  useEffect(() => {
    if (!draggingPane) return;

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (ev: MouseEvent) => {
      const drag = dragStartRef.current;
      const total = layoutRef.current?.clientWidth ?? window.innerWidth;
      if (!drag) return;

      if (drag.pane === 'sidebar') {
        const rightReserve = showWorkspaceCenter
          ? MIN_CENTER_WIDTH + (chatOpen ? chatWidthRef.current : 0)
          : MIN_CHAT_WIDTH;
        const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, total - rightReserve);
        const clampedMax = Math.max(MIN_SIDEBAR_WIDTH, maxAllowed);
        const next = Math.min(
          clampedMax,
          Math.max(MIN_SIDEBAR_WIDTH, drag.startWidth + (ev.clientX - drag.startX))
        );
        setSidebarWidth(next);
      } else {
        const usedLeft = sidebarOpen ? sidebarWidthRef.current : 0;
        const maxAllowed = Math.min(
          MAX_CHAT_WIDTH,
          total - usedLeft - MIN_CENTER_WIDTH
        );
        const clampedMax = Math.max(MIN_CHAT_WIDTH, maxAllowed);
        const next = Math.min(
          clampedMax,
          Math.max(MIN_CHAT_WIDTH, drag.startWidth + (drag.startX - ev.clientX))
        );
        setChatWidth(next);
      }
    };

    const onMouseUp = () => {
      dragStartRef.current = null;
      setDraggingPane(null);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [draggingPane, sidebarOpen, chatOpen, showWorkspaceCenter]);

  useEffect(() => {
    if (draggingPane) return;
    const clampWidthsToViewport = () => {
      if (window.innerWidth < 1024) return;
      const total = layoutRef.current?.clientWidth ?? window.innerWidth;

      if (sidebarOpen) {
        const rightReserve = showWorkspaceCenter
          ? MIN_CENTER_WIDTH + (chatOpen ? chatWidth : 0)
          : MIN_CHAT_WIDTH;
        const maxSide = Math.max(
          MIN_SIDEBAR_WIDTH,
          Math.min(MAX_SIDEBAR_WIDTH, total - rightReserve)
        );
        if (sidebarWidth > maxSide) {
          setSidebarWidth(maxSide);
        }
        const effectiveSide = Math.min(sidebarWidth, maxSide);
        if (showWorkspaceCenter && chatOpen) {
          const maxChat = Math.max(
            MIN_CHAT_WIDTH,
            Math.min(MAX_CHAT_WIDTH, total - effectiveSide - MIN_CENTER_WIDTH)
          );
          if (chatWidth > maxChat) {
            setChatWidth(maxChat);
          }
        }
      } else if (showWorkspaceCenter && chatOpen) {
        const maxChat = Math.max(
          MIN_CHAT_WIDTH,
          Math.min(MAX_CHAT_WIDTH, total - MIN_CENTER_WIDTH)
        );
        if (chatWidth > maxChat) {
          setChatWidth(maxChat);
        }
      }
    };

    clampWidthsToViewport();
    window.addEventListener('resize', clampWidthsToViewport);
    return () => window.removeEventListener('resize', clampWidthsToViewport);
  }, [draggingPane, sidebarOpen, chatOpen, showWorkspaceCenter, sidebarWidth, chatWidth]);

  const startDragging = useCallback(
    (pane: DragPane, startX: number) => {
      dragStartRef.current = {
        pane,
        startX,
        startWidth: pane === 'sidebar' ? sidebarWidthRef.current : chatWidthRef.current,
      };
      setDraggingPane(pane);
    },
    []
  );

  const toggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  const toggleChat = useCallback(() => setChatOpen((v) => !v), []);
  const resetSidebarWidth = useCallback(() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH), []);
  const resetChatWidth = useCallback(() => setChatWidth(DEFAULT_CHAT_WIDTH), []);

  return {
    sidebarWidth,
    chatWidth,
    sidebarOpen,
    chatOpen,
    setSidebarOpen,
    setChatOpen,
    toggleSidebar,
    toggleChat,
    mobilePane,
    setMobilePane,
    draggingPane,
    layoutRef,
    showWorkspaceCenter,
    startDragging,
    resetSidebarWidth,
    resetChatWidth,
  };
}

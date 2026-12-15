import { Suspense, useEffect, useRef } from 'react';
import { Outlet, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { WS } from '@testhub/shared-types';
import { getSocket } from '@/lib/socket';
import { useUi } from '@/stores/ui';
import { LoadingRows } from '../common';
import { QuickRun } from '../run/QuickRun';
import { CommandPalette } from './CommandPalette';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { ALL_NAV } from './nav';

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || !!t.closest('.monaco-editor'));
}

/** Global shortcuts: ⌘K/Ctrl+K palette, "[" sidebar, "r" quick run, "g x" navigation chords. */
function useShortcuts() {
  const navigate = useNavigate();
  const { setCommandOpen, toggleSidebar, setQuickRunOpen } = useUi();
  const chord = useRef<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen(true);
        return;
      }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (chord.current === 'g') {
        chord.current = null;
        const target = ALL_NAV.find((n) => n.shortcut === `g ${e.key}`);
        if (target) navigate(target.to);
        return;
      }
      if (e.key === 'g') {
        chord.current = 'g';
        setTimeout(() => (chord.current = null), 1000);
      } else if (e.key === '[') toggleSidebar();
      else if (e.key === 'r') setQuickRunOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, setCommandOpen, toggleSidebar, setQuickRunOpen]);
}

/** Keeps execution lists fresh from socket events (user/project/admin rooms are joined server-side). */
function useExecutionInvalidation() {
  const qc = useQueryClient();
  useEffect(() => {
    const s = getSocket();
    let t: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      t ??= setTimeout(() => {
        t = null;
        void qc.invalidateQueries({ queryKey: ['executions'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
        void qc.invalidateQueries({ queryKey: ['queue'] });
      }, 750);
    };
    s.on(WS.activity, bump);
    s.on('connect', bump);
    return () => {
      s.off(WS.activity, bump);
      s.off('connect', bump);
      if (t) clearTimeout(t);
    };
  }, [qc]);
}

export function AppLayout() {
  useShortcuts();
  useExecutionInvalidation();
  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-1 focus:text-primary-foreground">
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          <Suspense fallback={<LoadingRows rows={8} />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <CommandPalette />
      <QuickRun />
    </div>
  );
}

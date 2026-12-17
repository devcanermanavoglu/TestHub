import { Suspense, useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { WS } from '@testhub/shared-types';
import { useDocumentLang, useT } from '@/lib/i18n';
import { useCurrentProject } from '@/lib/queries';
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

/** Pages whose content belongs to the selected project: they carry `?project=<slug>` so links and reloads keep the project. */
const PROJECT_SCOPED = ['/tests', '/postman', '/openapi', '/test-data', '/performance', '/recorder', '/suites', '/environments', '/schedules'];

function useProjectInUrl() {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const { project, projects, setProject } = useCurrentProject();
  const slug = params.get('project');
  // list pages only: a detail page (/openapi/:id) may show another project's item, so it must not stamp the sidebar project on its link
  const scoped = PROJECT_SCOPED.includes(pathname);
  // last slug both sides agreed on: tells a URL change (link, back button) from a sidebar switch
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (!project) return;
    if (!scoped) {
      // track switches made on other pages, so a later link to the old project still reads as a URL change
      synced.current = project.slug;
      return;
    }
    if (slug && slug !== synced.current) {
      synced.current = slug;
      const target = projects.find((p) => p.slug === slug);
      if (target && target.id !== project.id) {
        setProject(target.id);
        return;
      }
    }
    if (slug !== project.slug) {
      synced.current = project.slug;
      setParams(
        (prev) => {
          prev.set('project', project.slug);
          return prev;
        },
        { replace: true },
      );
    }
  }, [scoped, slug, project, projects, setProject, setParams]);
}

/** Small screens: the sidebar becomes a drawer that closes on navigation and Escape. */
function MobileNav() {
  const { mobileNavOpen, setMobileNavOpen } = useUi();
  const { pathname } = useLocation();
  const t = useT();
  useEffect(() => setMobileNavOpen(false), [pathname, setMobileNavOpen]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobileNavOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen, setMobileNavOpen]);
  if (!mobileNavOpen) return null;
  return (
    <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true" aria-label={t('Main navigation')}>
      <div className="h-full">
        <Sidebar mobile />
      </div>
      <button type="button" className="flex-1 bg-black/50" aria-label={t('Close menu')} onClick={() => setMobileNavOpen(false)} />
    </div>
  );
}

export function AppLayout() {
  useShortcuts();
  useExecutionInvalidation();
  useProjectInUrl();
  useDocumentLang();
  const t = useT();
  const { pathname } = useLocation();
  return (
    <div className="th-ambient flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-1 focus:text-primary-foreground">
        {t('Skip to content')}
      </a>
      <div className="hidden md:flex">
        <Sidebar />
      </div>
      <MobileNav />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          <Suspense fallback={<LoadingRows rows={8} />}>
            <div key={pathname} className="th-page h-full"><Outlet /></div>
          </Suspense>
        </main>
      </div>
      <CommandPalette />
      <QuickRun />
    </div>
  );
}

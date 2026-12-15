import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface UiState {
  theme: 'dark' | 'light';
  lang: 'en' | 'tr';
  sidebarCollapsed: boolean;
  /** Currently selected project (sidebar project switcher). null = all projects. */
  projectId: string | null;
  commandOpen: boolean;
  quickRunOpen: boolean;
  mobileNavOpen: boolean;
  onboardingDismissed: boolean;
  setTheme: (t: 'dark' | 'light') => void;
  toggleSidebar: () => void;
  setProject: (id: string | null) => void;
  setCommandOpen: (o: boolean) => void;
  setQuickRunOpen: (o: boolean) => void;
  setLang: (l: 'en' | 'tr') => void;
  setMobileNavOpen: (o: boolean) => void;
  dismissOnboarding: () => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      theme: 'dark',
      lang: navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en',
      sidebarCollapsed: false,
      projectId: null,
      commandOpen: false,
      quickRunOpen: false,
      mobileNavOpen: false,
      onboardingDismissed: false,
      setTheme: (theme) => {
        document.documentElement.classList.toggle('dark', theme === 'dark');
        set({ theme });
      },
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setProject: (projectId) => set({ projectId }),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      setQuickRunOpen: (quickRunOpen) => set({ quickRunOpen }),
      setLang: (lang) => set({ lang }),
      setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
      dismissOnboarding: () => set({ onboardingDismissed: true }),
    }),
    { name: 'testhub-ui', partialize: (s) => ({ theme: s.theme, lang: s.lang, sidebarCollapsed: s.sidebarCollapsed, projectId: s.projectId, onboardingDismissed: s.onboardingDismissed }) },
  ),
);

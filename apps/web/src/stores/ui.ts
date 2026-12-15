import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface UiState {
  theme: 'dark' | 'light';
  sidebarCollapsed: boolean;
  /** Currently selected project (sidebar project switcher). null = all projects. */
  projectId: string | null;
  commandOpen: boolean;
  quickRunOpen: boolean;
  setTheme: (t: 'dark' | 'light') => void;
  toggleSidebar: () => void;
  setProject: (id: string | null) => void;
  setCommandOpen: (o: boolean) => void;
  setQuickRunOpen: (o: boolean) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      theme: 'dark',
      sidebarCollapsed: false,
      projectId: null,
      commandOpen: false,
      quickRunOpen: false,
      setTheme: (theme) => {
        document.documentElement.classList.toggle('dark', theme === 'dark');
        set({ theme });
      },
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setProject: (projectId) => set({ projectId }),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      setQuickRunOpen: (quickRunOpen) => set({ quickRunOpen }),
    }),
    { name: 'testhub-ui', partialize: (s) => ({ theme: s.theme, sidebarCollapsed: s.sidebarCollapsed, projectId: s.projectId }) },
  ),
);

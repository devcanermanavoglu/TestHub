import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { FlaskConical, FolderKanban, History, Languages, Moon, Play, Webhook } from 'lucide-react';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@testhub/ui';
import { api, qs } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useCurrentProject } from '@/lib/queries';
import type { ExecutionRow, Paginated, TestCase } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { StatusIcon } from '../status';
import { NAV, useNavAllowed } from './nav';

type TestHit = TestCase & { file: { id: string; path: string } };

export function CommandPalette() {
  const { commandOpen, setCommandOpen, setQuickRunOpen, setTheme, theme, setProject, lang, setLang } = useUi();
  const t = useT();
  const allowed = useNavAllowed();
  const navigate = useNavigate();
  const { project, projects } = useCurrentProject();
  const [search, setSearch] = useState('');
  const term = search.trim();

  const tests = useQuery({
    queryKey: ['palette-tests', project?.id, term],
    queryFn: () => api.get<TestHit[]>(`/projects/${project!.id}/tests${qs({ search: term })}`).then((r) => r.slice(0, 8)),
    enabled: commandOpen && !!project && term.length >= 2,
  });
  const runs = useQuery({
    queryKey: ['palette-runs', term],
    queryFn: () => api.get<Paginated<ExecutionRow>>(`/executions${qs({ search: term, pageSize: 6 })}`),
    enabled: commandOpen && term.length >= 2,
  });

  const go = (to: string) => {
    setCommandOpen(false);
    setSearch('');
    navigate(to);
  };

  return (
    <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
      <CommandInput placeholder="Search pages, projects, tests, executions…" value={search} onValueChange={setSearch} />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem
            onSelect={() => {
              setCommandOpen(false);
              setQuickRunOpen(true);
            }}
          >
            <Play /> Quick run…
          </CommandItem>
          <CommandItem onSelect={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            <Moon /> {t('Toggle theme')}
          </CommandItem>
          <CommandItem value="language dil" onSelect={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
            <Languages /> {lang === 'tr' ? 'Switch to English' : 'Türkçe’ye geç'}
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Pages">
          {NAV.flatMap((g) => g.items)
            .filter((i) => allowed(i.permission))
            .map((i) => (
              <CommandItem key={i.to} value={`page ${i.label} ${t(i.label)}`} onSelect={() => go(i.to)}>
                <i.icon /> {t(i.label)}
              </CommandItem>
            ))}
        </CommandGroup>
        <CommandGroup heading="Projects">
          {projects.map((p) => (
            <CommandItem
              key={p.id}
              value={`project ${p.name}`}
              onSelect={() => {
                setProject(p.id);
                go(`/projects/${p.id}`);
              }}
            >
              <FolderKanban /> {p.name}
            </CommandItem>
          ))}
        </CommandGroup>
        {!!tests.data?.length && (
          <CommandGroup heading={`Tests in ${project?.name}`}>
            {tests.data.map((t) => (
              <CommandItem key={t.id} value={`test ${t.fullTitle} ${t.file.path}`} onSelect={() => go(`/tests?file=${t.file.id}&test=${t.id}`)}>
                <FlaskConical />
                <span className="flex-1 truncate">{t.title}</span>
                <span className="truncate text-xs text-muted-foreground">{t.file.path}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!runs.data?.items.length && (
          <CommandGroup heading="Executions">
            {runs.data.items.map((r) => (
              <CommandItem key={r.id} value={`run ${r.runNumber} ${r.name}`} onSelect={() => go(`/executions/${r.id}`)}>
                {r.kind === 'POSTMAN' ? <Webhook /> : <History />}
                <span className="font-mono text-xs text-muted-foreground">#{r.runNumber}</span>
                <span className="flex-1 truncate">{r.name}</span>
                <StatusIcon status={r.status} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}

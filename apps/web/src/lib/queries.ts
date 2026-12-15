import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Environment, Project, Repository, UserRef, Collection } from './types';
import { useUi } from '@/stores/ui';

export const useProjects = () => useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects'), staleTime: 30_000 });

export const useProject = (id: string | null | undefined) =>
  useQuery({ queryKey: ['project', id], queryFn: () => api.get<Project>(`/projects/${id}`), enabled: !!id, staleTime: 30_000 });

export const useEnvironments = (projectId: string | null | undefined) =>
  useQuery({ queryKey: ['environments', projectId], queryFn: () => api.get<Environment[]>(`/projects/${projectId}/environments`), enabled: !!projectId });

export const useRepositories = (projectId: string | null | undefined) =>
  useQuery({ queryKey: ['repositories', projectId], queryFn: () => api.get<Repository[]>(`/projects/${projectId}/repositories`), enabled: !!projectId });

export const useCollections = (projectId: string | null | undefined) =>
  useQuery({ queryKey: ['collections', projectId], queryFn: () => api.get<Collection[]>(`/projects/${projectId}/postman/collections`), enabled: !!projectId });

export const useDirectory = () => useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserRef[]>('/users/directory'), staleTime: 300_000 });

/**
 * Pages scoped to one project use the sidebar selection, falling back to the first accessible project.
 */
export function useCurrentProject() {
  const { projectId, setProject } = useUi();
  const projects = useProjects();
  const list = projects.data ?? [];
  const current = list.find((p) => p.id === projectId) ?? list[0] ?? null;
  return { project: current, projects: list, isLoading: projects.isLoading, setProject };
}

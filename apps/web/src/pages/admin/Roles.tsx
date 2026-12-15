import { Fragment, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { Button, Checkbox, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import type { Role } from '@/lib/types';
import { ErrorState, LoadingRows, PageHeader } from '@/components/common';

interface Permission {
  key: string;
  group: string;
  description: string;
}

export default function Roles() {
  const qc = useQueryClient();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/roles') });
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<Permission[]>('/roles/permissions') });
  const [matrix, setMatrix] = useState<Record<string, Set<string>>>({});
  useEffect(() => {
    if (roles.data) setMatrix(Object.fromEntries(roles.data.map((r) => [r.id, new Set(r.permissions.map((p) => p.key))])));
  }, [roles.data]);
  const dirty = useMemo(() => roles.data?.filter((r) => {
    const a = new Set(r.permissions.map((p) => p.key));
    const b = matrix[r.id];
    return b && (a.size !== b.size || [...a].some((k) => !b.has(k)));
  }) ?? [], [roles.data, matrix]);
  const save = useMutation({
    mutationFn: () => Promise.all(dirty.map((r) => api.put(`/roles/${r.id}/permissions`, { permissions: [...matrix[r.id]!] }))),
    onSuccess: () => {
      toast.success('Permissions updated', { description: 'Changes apply to the next request of every affected user.' });
      qc.invalidateQueries({ queryKey: ['roles'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Save failed'),
  });

  if (roles.isLoading || perms.isLoading) return <LoadingRows />;
  if (roles.error || perms.error) return <ErrorState error={roles.error ?? perms.error} />;
  const groups = [...new Set(perms.data!.map((p) => p.group))];

  return (
    <div>
      <PageHeader
        title="Roles & Permissions"
        description="Global role permissions. A project member can have a different role inside one project (Projects → Members). Every rule is enforced by the API."
        actions={
          <Button disabled={!dirty.length} loading={save.isPending} onClick={() => save.mutate()}>
            <Save /> Save{dirty.length ? ` (${dirty.length})` : ''}
          </Button>
        }
      />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Permission</TableHead>
            {roles.data!.map((r) => (
              <TableHead key={r.id} className="text-center">
                {r.name}
                <div className="text-[10px] font-normal">{r._count?.users ?? 0} users</div>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((g) => (
            <Fragment key={g}>
              <TableRow className="bg-muted/30 hover:bg-muted/30">
                <TableCell colSpan={roles.data!.length + 1} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {g}
                </TableCell>
              </TableRow>
              {perms.data!
                .filter((p) => p.group === g)
                .map((p) => (
                  <TableRow key={p.key}>
                    <TableCell>
                      <div className="font-mono text-xs">{p.key}</div>
                      <div className="text-xs text-muted-foreground">{p.description}</div>
                    </TableCell>
                    {roles.data!.map((r) => (
                      <TableCell key={r.id} className="text-center">
                        <Checkbox
                          checked={r.key === 'ADMIN' || !!matrix[r.id]?.has(p.key)}
                          disabled={r.key === 'ADMIN'}
                          aria-label={`${p.key} for ${r.name}`}
                          onCheckedChange={(v) =>
                            setMatrix((m) => {
                              const s = new Set(m[r.id]);
                              if (v === true) s.add(p.key);
                              else s.delete(p.key);
                              return { ...m, [r.id]: s };
                            })
                          }
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

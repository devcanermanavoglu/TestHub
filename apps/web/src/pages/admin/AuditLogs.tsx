import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ScrollText, Search } from 'lucide-react';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api, qs } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useDirectory } from '@/lib/queries';
import type { Paginated } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';

interface Audit {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  projectId: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  user: { id: string; name: string; email: string } | null;
}

const ENTITIES = ['User', 'Session', 'Role', 'Project', 'Environment', 'EnvironmentVariable', 'TestRepository', 'TestFile', 'PostmanCollection', 'TestSuite', 'Execution', 'Schedule', 'SystemSetting'];

export default function AuditLogs() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [entityType, setEntity] = useState('');
  const users = useDirectory();
  const q = useQuery({
    queryKey: ['audit', page, action, userId, entityType],
    queryFn: () => api.get<Paginated<Audit>>(`/audit-logs${qs({ page, pageSize: 50, action, userId, entityType })}`),
    placeholderData: keepPreviousData,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / 50)) : 1;
  return (
    <div>
      <PageHeader title="Audit Logs" description="Who did what and when. Secret values are never recorded.">
        <div className="flex flex-wrap gap-2">
          <div className="relative w-56">
            <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Action, e.g. execution." value={action} onChange={(e) => (setAction(e.target.value), setPage(1))} aria-label="Filter by action" />
          </div>
          <Select value={userId || 'all'} onValueChange={(v) => (setUserId(v === 'all' ? '' : v), setPage(1))}>
            <SelectTrigger className="w-44" aria-label="User filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All users</SelectItem>
              {users.data?.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={entityType || 'all'} onValueChange={(v) => (setEntity(v === 'all' ? '' : v), setPage(1))}>
            <SelectTrigger className="w-48" aria-label="Entity filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All entities</SelectItem>
              {ENTITIES.map((e) => (
                <SelectItem key={e} value={e}>
                  {e}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </PageHeader>
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={ScrollText} title="No audit entries" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>User</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Entity</TableHead>
              <TableHead>Details</TableHead>
              <TableHead>IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{dateTime(a.createdAt)}</TableCell>
                <TableCell className="text-sm">{a.user?.name ?? <span className="text-muted-foreground">system</span>}</TableCell>
                <TableCell className="font-mono text-xs">{a.action}</TableCell>
                <TableCell className="text-xs">
                  {a.entityType}
                  {a.entityId && <span className="block font-mono text-[10px] text-muted-foreground">{a.entityId.slice(0, 8)}</span>}
                </TableCell>
                <TableCell className="max-w-md">
                  {Object.keys(a.metadata ?? {}).length > 0 && (
                    <details>
                      <summary className="cursor-pointer truncate font-mono text-[11px] text-muted-foreground">{JSON.stringify(a.metadata).slice(0, 80)}</summary>
                      <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted/40 p-2 font-mono text-[11px]">{JSON.stringify(a.metadata, null, 2)}</pre>
                    </details>
                  )}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{a.ip}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="flex items-center justify-end gap-2 px-4 py-2 text-xs text-muted-foreground">
        Page {page} of {pages}
        <Button size="icon-sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
          <ChevronLeft />
        </Button>
        <Button size="icon-sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ChevronLeft, ChevronRight, Pencil, Plus, Search, Users as UsersIcon } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@testhub/ui';
import { api, ApiError, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago } from '@/lib/format';
import type { Paginated, Role } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';

interface UserRow {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  role: { id: string; key: string; name: string };
  _count: { memberships: number };
}

const PASSWORD = z
  .string()
  .min(8, 'At least 8 characters')
  .regex(/[A-Z]/, 'Needs an uppercase letter')
  .regex(/[a-z]/, 'Needs a lowercase letter')
  .regex(/\d/, 'Needs a digit');

function UserDialog({ user, roles, onClose }: { user: UserRow | null; roles: Role[]; onClose: () => void }) {
  const qc = useQueryClient();
  const schema = z.object({
    email: z.string().email(),
    name: z.string().min(2).max(100),
    roleId: z.string().uuid('Choose a role'),
    password: user ? z.union([z.literal(''), PASSWORD]) : PASSWORD,
    isActive: z.boolean(),
  });
  type Form = z.infer<typeof schema>;
  const form = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { email: user?.email ?? '', name: user?.name ?? '', roleId: user?.role.id ?? '', password: '', isActive: user?.isActive ?? true },
  });
  const save = useMutation({
    mutationFn: (v: Form) =>
      user ? api.patch(`/users/${user.id}`, { name: v.name, roleId: v.roleId, isActive: v.isActive, ...(v.password ? { password: v.password } : {}) }) : api.post('/users', { email: v.email, name: v.name, roleId: v.roleId, password: v.password }),
    onSuccess: () => {
      toast.success(user ? 'User updated' : 'User created');
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['directory'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Save failed'),
  });
  const { register, formState, watch, setValue, handleSubmit } = form;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form className="space-y-4" onSubmit={handleSubmit((v) => save.mutate(v))} noValidate>
          <DialogHeader>
            <DialogTitle>{user ? `Edit ${user.name}` : 'New user'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="u-email">Email</Label>
            <Input id="u-email" type="email" disabled={!!user} aria-invalid={!!formState.errors.email} {...register('email')} />
            <FieldError>{formState.errors.email?.message}</FieldError>
          </div>
          <div className="space-y-1">
            <Label htmlFor="u-name">Name</Label>
            <Input id="u-name" aria-invalid={!!formState.errors.name} {...register('name')} />
            <FieldError>{formState.errors.name?.message}</FieldError>
          </div>
          <div className="space-y-1">
            <Label>Role</Label>
            <Select value={watch('roleId')} onValueChange={(v) => setValue('roleId', v, { shouldValidate: true })}>
              <SelectTrigger aria-label="Role">
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError>{formState.errors.roleId?.message}</FieldError>
          </div>
          <div className="space-y-1">
            <Label htmlFor="u-pass">{user ? 'New password (optional)' : 'Initial password'}</Label>
            <Input id="u-pass" type="password" autoComplete="new-password" aria-invalid={!!formState.errors.password} {...register('password')} />
            <FieldError>{formState.errors.password?.message}</FieldError>
            {user && <p className="text-xs text-muted-foreground">Changing the password signs the user out of all sessions.</p>}
          </div>
          {user && (
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={watch('isActive')} onCheckedChange={(v) => setValue('isActive', v)} /> Active (inactive users cannot sign in)
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Users() {
  const { me } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleKey, setRoleKey] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<{ u: UserRow | null } | null>(null);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/roles') });
  const q = useQuery({
    queryKey: ['users', page, search, roleKey, status],
    queryFn: () => api.get<Paginated<UserRow>>(`/users${qs({ page, pageSize: 25, search, roleKey, status, sortBy: 'name', sortDir: 'asc' })}`),
    placeholderData: keepPreviousData,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / 25)) : 1;
  return (
    <div>
      <PageHeader
        title="Users"
        description={q.data ? `${q.data.total} users` : undefined}
        actions={
          <Button onClick={() => setEditing({ u: null })}>
            <Plus /> New user
          </Button>
        }
      >
        <div className="flex flex-wrap gap-2">
          <div className="relative w-64">
            <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Name or email" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} aria-label="Search users" />
          </div>
          <Select value={roleKey || 'all'} onValueChange={(v) => (setRoleKey(v === 'all' ? '' : v), setPage(1))}>
            <SelectTrigger className="w-44" aria-label="Role filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              {roles.data?.map((r) => (
                <SelectItem key={r.id} value={r.key}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status || 'all'} onValueChange={(v) => (setStatus(v === 'all' ? '' : v), setPage(1))}>
            <SelectTrigger className="w-36" aria-label="Status filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </PageHeader>
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={UsersIcon} title="No users found" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Projects</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last login</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((u) => (
              <TableRow key={u.id}>
                <TableCell className="font-medium">
                  {u.name} {u.id === me?.id && <span className="text-xs text-muted-foreground">(you)</span>}
                </TableCell>
                <TableCell className="text-muted-foreground">{u.email}</TableCell>
                <TableCell>
                  <Badge variant={u.role.key === 'ADMIN' ? 'default' : 'secondary'}>{u.role.name}</Badge>
                </TableCell>
                <TableCell className="tabular-nums">{u._count.memberships}</TableCell>
                <TableCell>{u.isActive ? <Badge variant="success">active</Badge> : <Badge variant="outline">inactive</Badge>}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{ago(u.lastLoginAt)}</TableCell>
                <TableCell>
                  <Button size="icon-sm" variant="ghost" aria-label={`Edit ${u.name}`} onClick={() => setEditing({ u })}>
                    <Pencil />
                  </Button>
                </TableCell>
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
      {editing && roles.data && <UserDialog user={editing.u} roles={roles.data} onClose={() => setEditing(null)} />}
    </div>
  );
}

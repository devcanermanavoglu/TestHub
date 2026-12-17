import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FlaskRound } from 'lucide-react';
import { Button, FieldError, Input, Label } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Me } from '@/lib/types';

const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
type Form = z.infer<typeof schema>;

export function LoginPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema) });
  const next = params.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  if (me) return <Navigate to={safeNext} replace />;

  const onSubmit = async (v: Form) => {
    setError(null);
    try {
      await api.post('/auth/login', v);
      const user = await api.get<Me>('/auth/me');
      qc.setQueryData(['me'], user);
      navigate(safeNext, { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? (e.status === 429 ? 'Too many attempts. Try again in a minute.' : e.message) : 'Network error');
    }
  };

  return (
    <div className="th-ambient flex min-h-full items-center justify-center p-6">
      <div className="th-page w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground th-logo">
            <FlaskRound className="size-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Sign in to TestHub</h1>
          <p className="text-sm text-muted-foreground">Centralized test automation platform</p>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 rounded-lg border border-border bg-card p-5" noValidate>
          <div className="space-y-1">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="username" autoFocus aria-invalid={!!formState.errors.email} {...register('email')} />
            <FieldError>{formState.errors.email?.message}</FieldError>
          </div>
          <div className="space-y-1">
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!formState.errors.password} {...register('password')} />
            <FieldError>{formState.errors.password?.message}</FieldError>
          </div>
          {error && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Sign in
          </Button>
        </form>
      </div>
    </div>
  );
}

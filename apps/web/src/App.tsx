import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './lib/auth';
import { AppLayout } from './components/layout/AppLayout';
import { LoadingRows } from './components/common';
import { useT } from './lib/i18n';
import { LoginPage } from './pages/Login';

const OpenApi = lazy(() => import('./pages/OpenApi'));
const AiTests = lazy(() => import('./pages/AiTests'));
const TestData = lazy(() => import('./pages/TestData'));
const Performance = lazy(() => import('./pages/Performance'));
const Recorder = lazy(() => import('./pages/Recorder'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Projects = lazy(() => import('./pages/Projects'));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail'));
const TestExplorer = lazy(() => import('./pages/TestExplorer'));
const PostmanExplorer = lazy(() => import('./pages/PostmanExplorer'));
const Suites = lazy(() => import('./pages/Suites'));
const SuiteEditor = lazy(() => import('./pages/SuiteEditor'));
const Environments = lazy(() => import('./pages/Environments'));
const LiveExecutions = lazy(() => import('./pages/LiveExecutions'));
const ExecutionHistory = lazy(() => import('./pages/ExecutionHistory'));
const ExecutionDetail = lazy(() => import('./pages/ExecutionDetail'));
const Schedules = lazy(() => import('./pages/Schedules'));
const QueueMonitor = lazy(() => import('./pages/QueueMonitor'));
const Reports = lazy(() => import('./pages/Reports'));
const Compare = lazy(() => import('./pages/Compare'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Users = lazy(() => import('./pages/admin/Users'));
const Roles = lazy(() => import('./pages/admin/Roles'));
const Workers = lazy(() => import('./pages/admin/Workers'));
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'));
const Settings = lazy(() => import('./pages/admin/Settings'));
const Profile = lazy(() => import('./pages/Profile'));

function Protected() {
  const { me, isLoading } = useAuth();
  const loc = useLocation();
  if (isLoading) return <LoadingRows rows={4} className="mx-auto mt-24 max-w-md" />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <AppLayout />;
}

function RequirePermission({ permission, children }: { permission: string; children: React.ReactNode }) {
  const { can } = useAuth();
  const t = useT();
  if (!can(permission))
    return (
      <div role="alert" className="p-10 text-center text-sm text-muted-foreground">
        {t('You do not have permission to view this page.')}
      </div>
    );
  return <>{children}</>;
}

function NotFound() {
  const t = useT();
  return <div className="p-10 text-center text-sm text-muted-foreground">{t('Page not found.')}</div>;
}

export function App() {
  return (
    <AuthProvider>
      <Suspense fallback={<LoadingRows rows={8} />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Protected />}>
            <Route index element={<Dashboard />} />
            <Route path="projects" element={<Projects />} />
            <Route path="projects/:id" element={<ProjectDetail />} />
            <Route path="tests" element={<TestExplorer />} />
            <Route path="postman" element={<PostmanExplorer />} />
            <Route path="openapi/:id?" element={<OpenApi />} />
            <Route path="ai-tests" element={<AiTests />} />
            <Route path="test-data" element={<TestData />} />
            <Route path="performance/:id?" element={<Performance />} />
            <Route path="recorder/:id?" element={<Recorder />} />
            <Route path="suites" element={<Suites />} />
            <Route path="suites/:id" element={<SuiteEditor />} />
            <Route path="environments" element={<Environments />} />
            <Route path="executions" element={<ExecutionHistory />} />
            <Route path="executions/live" element={<LiveExecutions />} />
            <Route path="executions/:id" element={<ExecutionDetail />} />
            <Route path="schedules" element={<Schedules />} />
            <Route path="queue" element={<RequirePermission permission="workers:read"><QueueMonitor /></RequirePermission>} />
            <Route path="reports" element={<Reports />} />
            <Route path="reports/compare" element={<Compare />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="admin/users" element={<RequirePermission permission="users:manage"><Users /></RequirePermission>} />
            <Route path="admin/roles" element={<RequirePermission permission="roles:manage"><Roles /></RequirePermission>} />
            <Route path="admin/workers" element={<RequirePermission permission="workers:read"><Workers /></RequirePermission>} />
            <Route path="admin/audit" element={<RequirePermission permission="audit:read"><AuditLogs /></RequirePermission>} />
            <Route path="admin/settings" element={<RequirePermission permission="settings:manage"><Settings /></RequirePermission>} />
            <Route path="profile" element={<Profile />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </AuthProvider>
  );
}

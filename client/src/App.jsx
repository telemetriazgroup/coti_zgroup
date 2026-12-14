import React from 'react';
import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { AppShell } from './layout/AppShell';
import { DashboardPage } from './pages/DashboardPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { ClientsPage } from './pages/ClientsPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { UsersPage } from './pages/UsersPage';
import { CatalogPage } from './pages/CatalogPage';
import { ProjectBudgetPage } from './pages/ProjectBudgetPage';
import { ProjectPlansPage } from './pages/ProjectPlansPage';
import { ProjectSvgPage } from './pages/ProjectSvgPage';
import { ProjectSkillPage } from './pages/ProjectSkillPage';
import { ProjectHtmlPage } from './pages/ProjectHtmlPage';
import { ProjectQuotePage } from './pages/ProjectQuotePage';
import { UserGuidePage } from './pages/UserGuidePage';
import { SuperuserPage } from './pages/SuperuserPage';
import { ImpersonatePage } from './pages/ImpersonatePage';
import { DbBrowserPage } from './pages/DbBrowserPage';
import { AdminAssignmentsPage } from './pages/AdminAssignmentsPage';
import { AdminGroupsPage } from './pages/AdminGroupsPage';
import { MeasuresPage } from './pages/MeasuresPage';
import { ProfilePage } from './pages/ProfilePage';
import { FinanceDefaultsPage } from './pages/FinanceDefaultsPage';
import { TelemetryPage } from './pages/TelemetryPage';
import { ContractConditionsPage } from './pages/ContractConditionsPage';
import { ContractTermsPage } from './pages/ContractTermsPage';

function RequireAuth() {
  const { user, ready } = useAuth();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p className="boot-text mono">Cargando sesión…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <Outlet />;
}

function RequireSuperuser() {
  const { user, ready, isSuperuser } = useAuth();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p className="boot-text mono">Cargando…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!isSuperuser()) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

function RequireUserManager() {
  const { user, ready, hasRole } = useAuth();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p className="boot-text mono">Cargando…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole('ADMIN', 'SEMIADMIN', 'SUPERUSER', 'COMERCIAL')) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

function RequireAdminPanel() {
  const { user, ready, hasAdminPanelAccess } = useAuth();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p className="boot-text mono">Cargando…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!hasAdminPanelAccess()) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

function RequireFullAdmin() {
  const { user, ready, isAdmin } = useAuth();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p className="boot-text mono">Cargando…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!isAdmin()) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

function RequireTeamAssign() {
  const { user, ready, hasRole } = useAuth();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p className="boot-text mono">Cargando…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole('SUPERUSER', 'SEMIADMIN')) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="projects/:projectId/presupuesto" element={<ProjectBudgetPage />} />
          <Route path="projects/:projectId/planos" element={<ProjectPlansPage />} />
          <Route path="projects/:projectId/svg" element={<ProjectSvgPage />} />
          <Route path="projects/:projectId/skill" element={<ProjectSkillPage />} />
          <Route path="projects/:projectId/html" element={<ProjectHtmlPage />} />
          <Route path="projects/:projectId/cotizacion" element={<ProjectQuotePage />} />
          <Route path="catalog" element={<CatalogPage />} />
          <Route path="clients" element={<ClientsPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="guia" element={<UserGuidePage />} />
          <Route element={<RequireSuperuser />}>
            <Route path="superusuario" element={<SuperuserPage />} />
            <Route path="superusuario/virtualizar" element={<ImpersonatePage />} />
            <Route path="superusuario/datos" element={<DbBrowserPage />} />
            <Route path="superusuario/asignaciones" element={<AdminAssignmentsPage />} />
            <Route path="superusuario/grupos" element={<AdminGroupsPage />} />
          </Route>
          <Route element={<RequireTeamAssign />}>
            <Route path="equipo" element={<AdminAssignmentsPage />} />
          </Route>
          <Route element={<RequireUserManager />}>
            <Route path="users" element={<UsersPage />} />
          </Route>
          <Route element={<RequireAdminPanel />}>
            <Route path="employees" element={<EmployeesPage />} />
            <Route path="measures" element={<MeasuresPage />} />
          </Route>
          <Route element={<RequireFullAdmin />}>
            <Route path="finance-defaults" element={<FinanceDefaultsPage />} />
            <Route path="telemetry" element={<TelemetryPage />} />
            <Route path="condiciones" element={<ContractConditionsPage />} />
            <Route path="terminos" element={<ContractTermsPage />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}

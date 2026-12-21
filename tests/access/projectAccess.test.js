const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  canReadProject,
  canWriteProject,
  canViewProjectAudit,
  canEditProjectKits,
  canManageProject,
  canEditProjectMetadata,
  canManagePlanFiles,
  canSeePlanHistory,
  canDeleteCurrentPlanFile,
} = require('../../server/utils/projectAccess');
const { canViewArchivedProjects, SHARE_TARGET_ROLES } = require('../../server/utils/userRoles');

describe('visibilidad de proyectos por rol', () => {
  const owner = { id: 'a1', role: 'COMERCIAL' };
  const other = { id: 'c9', role: 'COMERCIAL' };
  const admin = { id: 'adm', role: 'ADMIN' };
  const superu = { id: 'su', role: 'SUPERUSER' };
  const viewer = { id: 'v1', role: 'VIEWER' };
  const project = { id: 'p1', created_by: owner.id, assigned_viewer: viewer.id };

  it('ADMIN lee y escribe todos los proyectos', () => {
    assert.strictEqual(canReadProject(admin, project, {}), true);
    assert.strictEqual(canWriteProject(admin, project, {}), true);
    assert.strictEqual(canWriteProject(admin, { ...project, created_by: admin.id }, {}), true);
  });

  it('ADMIN comparte, edita y archiva proyectos ajenos', () => {
    assert.strictEqual(canManageProject(admin, project, {}), true);
    assert.strictEqual(canEditProjectMetadata(admin, project, {}), true);
    const otherAdmin = { id: 'adm2', role: 'ADMIN' };
    assert.strictEqual(canManageProject(admin, { ...project, created_by: otherAdmin.id }, {}), true);
    assert.strictEqual(canEditProjectMetadata(admin, { ...project, created_by: otherAdmin.id }, {}), true);
  });

  it('SEMIADMIN no gestiona un proyecto ajeno fuera de su equipo', () => {
    const semi = { id: 's1', role: 'SEMIADMIN' };
    assert.strictEqual(canManageProject(semi, project, {}), false);
    assert.strictEqual(canEditProjectMetadata(semi, project, {}), false);
    assert.strictEqual(canEditProjectMetadata(semi, project, { isTeamCommercial: true }), true);
  });

  it('COMERCIAL compartido no edita kits; ADMIN sí en proyectos ajenos', () => {
    assert.strictEqual(canEditProjectKits(other, project, { isSharedWithMe: true }), false);
    assert.strictEqual(canEditProjectKits(owner, project, {}), true);
    assert.strictEqual(canEditProjectKits(admin, project, {}), true);
  });

  it('VIEWER solo el asignado', () => {
    assert.strictEqual(canReadProject(viewer, project, {}), true);
    assert.strictEqual(canReadProject(viewer, { ...project, assigned_viewer: 'otro' }, {}), false);
    assert.strictEqual(canWriteProject(viewer, project, {}), false);
  });

  it('SEMIADMIN comparte los propios y los de su equipo, y puede elegir a otro SEMIADMIN', () => {
    const semi = { id: 's1', role: 'SEMIADMIN' };
    const own = { id: 'p2', created_by: semi.id };
    assert.strictEqual(canManageProject(semi, own), true);
    assert.strictEqual(canManageProject(semi, project), false);
    assert.strictEqual(canManageProject(semi, project, { isTeamCommercial: true }), true);
    assert.strictEqual(canManageProject(semi, project, { isGroupAccess: true }), true);
    assert.ok(SHARE_TARGET_ROLES.includes('SEMIADMIN'));
    assert.ok(SHARE_TARGET_ROLES.includes('COMERCIAL'));
    assert.ok(SHARE_TARGET_ROLES.includes('ADMIN'));
  });

  it('SEMIADMIN lee y escribe proyectos de su comercial de equipo y los compartidos', () => {
    const semi = { id: 's1', role: 'SEMIADMIN' };
    assert.strictEqual(canReadProject(semi, project, {}), false);
    assert.strictEqual(canReadProject(semi, project, { isTeamCommercial: true }), true);
    assert.strictEqual(canWriteProject(semi, project, { isTeamCommercial: true }), true);
    assert.strictEqual(canReadProject(semi, project, { isSharedWithMe: true }), true);
    assert.strictEqual(canWriteProject(semi, project, { isSharedWithMe: true }), true);
    assert.strictEqual(canReadProject(semi, project, { isGroupAccess: true }), true);
  });

  it('PLANOS lee cualquier proyecto, no escribe el presupuesto, y sí gestiona planos', () => {
    const planos = { id: 'pl1', role: 'PLANOS' };
    assert.strictEqual(canReadProject(planos, project, {}), true);
    assert.strictEqual(canWriteProject(planos, project, {}), false);
    assert.strictEqual(canManageProject(planos, project, {}), false);
    assert.strictEqual(canEditProjectMetadata(planos, project, {}), false);
    assert.strictEqual(canManagePlanFiles(planos, project, {}), true);
    assert.strictEqual(canSeePlanHistory(planos), true);
    assert.strictEqual(canDeleteCurrentPlanFile(planos), true);
    assert.strictEqual(canDeleteCurrentPlanFile(admin), true);
  });

  it('auditoría y archivados solo SUPERUSER', () => {
    assert.strictEqual(canViewProjectAudit(superu), true);
    assert.strictEqual(canViewProjectAudit(admin), false);
    assert.strictEqual(canViewArchivedProjects(superu), true);
    assert.strictEqual(canViewArchivedProjects(admin), false);
  });
});

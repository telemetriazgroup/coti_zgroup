const { isSuperuser, isAdminLikeRole, canViewArchivedProjects } = require('./userRoles');

function isProjectOwner(user, row) {
  if (isSuperuser(user)) return true;
  return row.created_by === user.id;
}

function canReadProject(user, row, ctx = {}) {
  if (isSuperuser(user)) return true;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'VIEWER' && row.assigned_viewer === user.id) return true;
  if (row.created_by === user.id) return true;
  if (ctx.isSharedWithMe) return true;
  if (isAdminLikeRole(user.role) && (ctx.isTeamCommercial || ctx.isGroupAccess)) return true;
  return false;
}

function canWriteProject(user, row, ctx = {}) {
  if (isSuperuser(user)) return true;
  // ADMIN gestiona el negocio: escribe cualquier proyecto activo que pueda ver.
  if (user.role === 'ADMIN') return true;
  if (row.created_by === user.id) return true;
  if (ctx.isSharedWithMe && (isAdminLikeRole(user.role) || user.role === 'COMERCIAL')) return true;
  if (isAdminLikeRole(user.role) && (ctx.isTeamCommercial || ctx.isGroupAccess)) return true;
  return false;
}

/**
 * Archivar y compartir.
 * ADMIN y superusuario: cualquier proyecto.
 * SEMIADMIN: los propios, y al compartir también los de su equipo o de su grupo.
 */
function canManageProject(user, row, ctx = {}) {
  if (isSuperuser(user)) return true;
  if (user.role === 'ADMIN') return true;
  if (isAdminLikeRole(user.role) && row.created_by === user.id) return true;
  if (user.role === 'SEMIADMIN' && (ctx.isTeamCommercial === true || ctx.isGroupAccess === true)) return true;
  return false;
}

/** Asignar VIEWER: comercial dueño o superusuario. ADMIN no asigna vista. */
function canAssignProjectViewer(user, row) {
  if (isSuperuser(user)) return true;
  if (user.role === 'COMERCIAL' && row.created_by === user.id) return true;
  return false;
}

function canCloneProject(user, row, ctx = {}) {
  if (canWriteProject(user, row, ctx)) return true;
  if (isAdminLikeRole(user.role) && canReadProject(user, row, ctx)) return true;
  return false;
}

/**
 * Kits: el dueño puede editarlos; un usuario solo compartido no.
 * ADMIN / SEMIADMIN / SUPERUSER sí, en cualquier proyecto que puedan ver.
 */
function canEditProjectKits(user, row, ctx = {}) {
  if (isSuperuser(user)) return true;
  if (isAdminLikeRole(user.role) && canReadProject(user, row, ctx)) return true;
  if (row.created_by === user.id && (user.role === 'COMERCIAL' || isAdminLikeRole(user.role))) {
    return true;
  }
  return false;
}

/** Editar nombre, cliente u Odoo: ADMIN cualquier proyecto; el resto, propio o comercial del equipo. */
function canEditProjectMetadata(user, row, ctx = {}) {
  if (isSuperuser(user)) return true;
  if (user.role === 'ADMIN') return true;
  if (row.created_by === user.id) return true;
  if (isAdminLikeRole(user.role) && ctx.isTeamCommercial === true) return true;
  return false;
}

function canViewProjectAudit(user) {
  return isSuperuser(user);
}

module.exports = {
  isProjectOwner,
  canReadProject,
  canWriteProject,
  canManageProject,
  canAssignProjectViewer,
  canCloneProject,
  canEditProjectKits,
  canEditProjectMetadata,
  canViewProjectAudit,
};

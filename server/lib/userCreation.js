/** Roles que cada tipo de usuario puede crear. */
function allowedCreateRoles(creatorRole) {
  if (creatorRole === 'SUPERUSER') return ['ADMIN', 'SEMIADMIN', 'COMERCIAL', 'PLANOS', 'VIEWER'];
  if (creatorRole === 'ADMIN') return ['ADMIN', 'SEMIADMIN', 'COMERCIAL', 'PLANOS', 'VIEWER'];
  if (creatorRole === 'SEMIADMIN') return ['COMERCIAL'];
  if (creatorRole === 'COMERCIAL') return ['VIEWER'];
  return [];
}

function canCreateRole(creatorRole, targetRole) {
  if (targetRole === 'SUPERUSER') return creatorRole === 'SUPERUSER';
  return allowedCreateRoles(creatorRole).includes(targetRole);
}

module.exports = { allowedCreateRoles, canCreateRole };

const { createVersionedFileRouter } = require('../lib/projectVersionedFiles');

function looksLikeHtml(buffer) {
  if (!buffer || !buffer.length) return false;
  const text = buffer.slice(0, 8000).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  return /<(?:!doctype\s+html|html|head|body|div|section|main|table|svg|script|style|p|h[1-6])\b/i.test(text);
}

module.exports = createVersionedFileRouter({
  table: 'project_htmls',
  route: 'htmls',
  listKey: 'htmls',
  extensions: ['html', 'htm'],
  rejectMessage: 'Solo se permiten archivos HTML',
  mimeType: 'text/html; charset=utf-8',
  inlineType: 'text/html; charset=utf-8',
  storagePrefix: 'html',
  fallbackName: 'archivo.html',
  validateBuffer: looksLikeHtml,
  auditUpload: 'HTML_UPLOAD',
  auditDelete: 'HTML_DELETE',
  notFoundMessage: 'HTML no encontrado',
  uploadRoles: ['ADMIN', 'SUPERUSER'],
});

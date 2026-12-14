const { createVersionedFileRouter } = require('../lib/projectVersionedFiles');

function looksLikePdf(buffer) {
  if (!buffer || buffer.length < 5) return false;
  return buffer.slice(0, 5).toString('latin1') === '%PDF-';
}

module.exports = createVersionedFileRouter({
  table: 'project_quotes',
  route: 'quotes',
  listKey: 'quotes',
  extensions: ['pdf'],
  rejectMessage: 'Solo se permiten archivos PDF',
  mimeType: 'application/pdf',
  inlineType: 'application/pdf',
  storagePrefix: 'cotizacion',
  fallbackName: 'cotizacion.pdf',
  validateBuffer: looksLikePdf,
  auditUpload: 'QUOTE_UPLOAD',
  auditDelete: 'QUOTE_DELETE',
  notFoundMessage: 'Cotización no encontrada',
});

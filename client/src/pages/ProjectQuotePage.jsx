import React from 'react';
import { ProjectVersionedFilesPage } from '../components/ProjectVersionedFilesPage';

export function ProjectQuotePage() {
  return (
    <ProjectVersionedFilesPage
      apiPath="quotes"
      listKey="quotes"
      title="Cotización"
      subtitle="Cotización de presentación para el cliente"
      loadingText="Cargando cotizaciones…"
      emptyText="No hay cotizaciones PDF cargadas."
      accept=".pdf,application/pdf"
      acceptHint="Solo PDF · máx. 25 MB por archivo. Cada carga nueva queda como versión actual y la anterior pasa al historial."
      dropHint="Arrastra la cotización PDF aquí o elige desde tu equipo"
      selectLabel="Seleccionar PDF"
      notesPlaceholder="Ej. Cotización de presentación 12/03"
      namePattern={/\.pdf$/i}
      rejectMessage="Solo se permiten archivos PDF"
      previewKind="pdf"
      deleteTitle="Eliminar cotización"
      historyNote="Solo ves la versión actual de la cotización. El historial de versiones está disponible para admin y semiadmin."
      changedEvent="zgroup:quotes-changed"
    />
  );
}

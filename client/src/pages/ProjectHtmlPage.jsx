import React from 'react';
import { ProjectVersionedFilesPage } from '../components/ProjectVersionedFilesPage';

export function ProjectHtmlPage() {
  return (
    <ProjectVersionedFilesPage
      apiPath="htmls"
      listKey="htmls"
      title="Archivos HTML"
      subtitle="HTML"
      loadingText="Cargando archivos HTML…"
      emptyText="No hay archivos HTML cargados."
      accept=".html,.htm,text/html"
      acceptHint="Solo HTML · máx. 25 MB por archivo. Cada carga nueva queda como versión actual y la anterior pasa al historial."
      dropHint="Arrastra archivos HTML aquí o elige desde tu equipo"
      selectLabel="Seleccionar HTML"
      notesPlaceholder="Ej. Presentación HTML revisión 12/03"
      namePattern={/\.html?$/i}
      rejectMessage="Solo se permiten archivos HTML"
      previewKind="html"
      deleteTitle="Eliminar archivo HTML"
      historyNote="Solo ves la versión actual del HTML. El historial de versiones está disponible para admin y semiadmin."
      changedEvent="zgroup:htmls-changed"
      manageMode="adminOnly"
    />
  );
}

"use client";

export function ProjectActionsBar({
  onSaveLocal,
  onRestoreLocal,
  onDeleteLocal,
  onExportJson,
  onExportCsv,
  onExportPdf,
}: {
  onSaveLocal: () => void;
  onRestoreLocal: () => void;
  onDeleteLocal: () => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onExportPdf: () => void;
}) {
  return (
    <article className="bar">
      <button onClick={onSaveLocal}>Save locally</button>
      <button onClick={onRestoreLocal}>Restore</button>
      <button onClick={onDeleteLocal}>Delete saved copy</button>
      <button onClick={onExportJson}>JSON</button>
      <button onClick={onExportCsv}>CSV</button>
      <button onClick={onExportPdf}>PDF report</button>
    </article>
  );
}

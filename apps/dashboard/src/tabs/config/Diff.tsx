// Rows of differences between two published snapshots.
import { DataTable, type Column } from "../../charts.tsx";
import { tr } from "../../locale.ts";
import type { DiffRow } from "./draft.ts";
import { ConfigValueText } from "./fields.tsx";

const kindText = (row: DiffRow) => {
  if (row.kind === "added") return tr("Added", "Añadida");
  if (row.kind === "removed") return tr("Removed", "Quitada");
  if (row.typeChanged) return tr("Type changed", "Tipo cambiado");
  if (row.valueChanged && row.enabledChanged) return tr("Value and status changed", "Valor y estado cambiados");
  if (row.valueChanged) return tr("Value changed", "Valor cambiado");
  return tr("Status changed", "Estado cambiado");
};

export const DiffTable = ({ rows }: { rows: DiffRow[] }) => {
  if (rows.length === 0)
    return (
      <p className="empty">{tr("No values differ between these versions.", "No hay valores distintos entre estas versiones.")}</p>
    );
  const columns: Column<DiffRow>[] = [
    { key: "key", label: tr("Key", "Clave"), render: (row) => <code>{row.key}</code> },
    { key: "kind", label: tr("Change", "Cambio"), render: kindText },
    {
      key: "before",
      label: tr("Before", "Antes"),
      render: (row) => (row.before ? <ConfigValueText value={row.before} /> : <span className="muted">—</span>),
    },
    {
      key: "after",
      label: tr("After", "Después"),
      render: (row) => (row.after ? <ConfigValueText value={row.after} /> : <span className="muted">—</span>),
    },
  ];
  return <DataTable rows={rows} columns={columns} />;
};

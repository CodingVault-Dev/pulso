// Confirms a rollback with the target snapshot and the values it changes.
import { useId, useState } from "react";
import { api, type ConfigEnv, type ConfigKey, type ConfigRollbackInput, type ConfigSnapshot } from "../../api.ts";
import { configRollbackPath, configVersionPath } from "../../api/config.ts";
import { Dialog } from "../../Dialog.tsx";
import { useApi } from "../../hooks.ts";
import { tr } from "../../locale.ts";
import { Loading } from "../../section.tsx";
import { DiffTable } from "./Diff.tsx";
import { diffSnapshots, ENV_LABEL, errorText, isConflict } from "./draft.ts";

export const RollbackDialog = ({
  appId,
  env,
  toVersion,
  active,
  keys,
  onClose,
  onDone,
}: {
  appId: string;
  env: ConfigEnv;
  toVersion: number;
  active: ConfigSnapshot;
  keys: ConfigKey[];
  onClose: () => void;
  onDone: (result: unknown) => Promise<void>;
}) => {
  const titleId = useId();
  const messageId = useId();
  const target = useApi<ConfigSnapshot>(configVersionPath(appId, env, toVersion));
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const snapshot = target.data?.version === toVersion ? target.data : null;
  const archivedInTarget = snapshot
    ? Object.keys(snapshot.values)
        .filter((key) => keys.some((def) => def.key === key && def.archived))
        .sort()
    : [];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: ConfigRollbackInput = { toVersion, expectedVersion: active.version };
      if (message.trim()) body.message = message.trim();
      const result = await api<unknown>(configRollbackPath(appId, env), { method: "POST", body });
      await onDone(result);
    } catch (err) {
      setError(
        isConflict(err)
          ? tr(
              "The active version changed while you were confirming. Close this dialog and try again from the latest version.",
              "La versión activa cambió mientras confirmabas. Cierra este diálogo e inténtalo de nuevo desde la última versión.",
            )
          : errorText(err),
      );
      setBusy(false);
    }
  };

  return (
    <Dialog labelledBy={titleId} onClose={() => !busy && onClose()}>
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <h2 id={titleId}>
          {tr(`Roll back ${ENV_LABEL[env]} to version ${toVersion}?`, `¿Volver a la versión ${toVersion} en ${ENV_LABEL[env]}?`)}
        </h2>
        <p>
          {tr(
            `Apps reading ${env} will receive the values from version ${toVersion} instead of the active version ${active.version}.`,
            `Las apps que leen ${env} recibirán los valores de la versión ${toVersion} en lugar de la versión activa ${active.version}.`,
          )}
        </p>
        {target.error ? (
          <div className="error-box" role="alert">
            {target.error}{" "}
            <button type="button" onClick={target.reload}>
              {tr("Retry", "Reintentar")}
            </button>
          </div>
        ) : !snapshot ? (
          <Loading height={48} />
        ) : (
          <div className="config-diff-panel">
            <h3>{tr("What changes", "Qué cambia")}</h3>
            <DiffTable rows={diffSnapshots(active, snapshot)} />
            {archivedInTarget.length > 0 && (
              <div className="notice" role="status">
                {tr(
                  `This snapshot restores archived keys exactly as they were published: ${archivedInTarget.join(", ")}.`,
                  `Esta instantánea restaura claves archivadas tal como se publicaron: ${archivedInTarget.join(", ")}.`,
                )}
              </div>
            )}
          </div>
        )}
        <label className="field" htmlFor={messageId}>
          <span>{tr("Message (optional)", "Mensaje (opcional)")}</span>
          <input id={messageId} value={message} maxLength={500} disabled={busy} onChange={(e) => setMessage(e.target.value)} />
        </label>
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
        <div className="set-acts">
          <button type="submit" className="primary" disabled={!snapshot || busy}>
            {busy ? tr("Rolling back…", "Volviendo…") : tr("Roll back", "Volver atrás")}
          </button>
          <button type="button" className="quiet" data-autofocus disabled={busy} onClick={onClose}>
            {tr("Cancel", "Cancelar")}
          </button>
        </div>
      </form>
    </Dialog>
  );
};

// Published versions of an environment, their diff against the active version and rollback.
import { useMemo, useState } from "react";
import type { ConfigEnv, ConfigKey, ConfigSnapshot } from "../../api.ts";
import { configVersionPath, configVersionsPath, versionsOf } from "../../api/config.ts";
import { type Column, DataTable } from "../../charts.tsx";
import { date } from "../../format.ts";
import { useApi } from "../../hooks.ts";
import { tr } from "../../locale.ts";
import { Loading, Section } from "../../section.tsx";
import { DiffTable } from "./Diff.tsx";
import { diffSnapshots } from "./draft.ts";
import { RollbackDialog } from "./Rollback.tsx";

const VersionDiff = ({
  appId,
  env,
  version,
  active,
}: {
  appId: string;
  env: ConfigEnv;
  version: number;
  active: ConfigSnapshot;
}) => {
  const detail = useApi<ConfigSnapshot>(configVersionPath(appId, env, version));
  const snapshot = detail.data?.version === version ? detail.data : null;
  if (detail.error)
    return (
      <div className="error-box" role="alert">
        {detail.error}{" "}
        <button type="button" onClick={detail.reload}>
          {tr("Retry", "Reintentar")}
        </button>
      </div>
    );
  if (!snapshot) return <Loading height={44} />;
  const rows = diffSnapshots(active, snapshot);
  return (
    <div
      className="config-diff-panel"
      role="region"
      aria-label={tr(`Changes in version ${version}`, `Cambios de la versión ${version}`)}
    >
      <h3>
        {tr(
          `Version ${version} compared with active version ${active.version}`,
          `Versión ${version} frente a la versión activa ${active.version}`,
        )}
      </h3>
      <DiffTable rows={rows} />
    </div>
  );
};

export const History = ({
  appId,
  env,
  active,
  keys,
  canWrite,
  onRollbackDone,
}: {
  appId: string;
  env: ConfigEnv;
  active: ConfigSnapshot;
  keys: ConfigKey[];
  canWrite: boolean;
  onRollbackDone: (result: unknown, toVersion: number) => Promise<void>;
}) => {
  const versions = useApi<unknown>(configVersionsPath(appId, env));
  const list = useMemo(() => versionsOf(versions.data), [versions.data]);
  const [selected, setSelected] = useState<number | null>(null);
  const [rollback, setRollback] = useState<number | null>(null);

  const columns: Column<(typeof list)[number]>[] = [
    {
      key: "version",
      label: tr("Version", "Versión"),
      render: (v) => (
        <span className="config-version">
          <strong>v{v.version}</strong>
          {v.version === active.version && <span className="config-chip">{tr("Active", "Activa")}</span>}
          {v.rollbackOf !== undefined && (
            <span className="config-chip muted">{tr(`Rollback of v${v.rollbackOf}`, `Vuelta a v${v.rollbackOf}`)}</span>
          )}
        </span>
      ),
    },
    {
      key: "message",
      label: tr("Message", "Mensaje"),
      render: (v) => v.message || <span className="muted">—</span>,
    },
    {
      key: "created",
      label: tr("Published", "Publicada"),
      render: (v) => date(v.createdAt),
    },
    {
      key: "actions",
      label: "",
      render: (v) =>
        v.version === active.version ? null : (
          <span className="set-row-acts">
            <button
              type="button"
              className="quiet"
              aria-expanded={selected === v.version}
              aria-label={
                selected === v.version
                  ? tr(`Hide changes in version ${v.version}`, `Ocultar cambios de la versión ${v.version}`)
                  : tr(`Compare version ${v.version} with active`, `Comparar la versión ${v.version} con la activa`)
              }
              onClick={() => setSelected(selected === v.version ? null : v.version)}
            >
              {selected === v.version ? tr("Hide changes", "Ocultar cambios") : tr("View changes", "Ver cambios")}
            </button>
            {canWrite && (
              <button
                type="button"
                className="quiet"
                aria-label={tr(`Roll back to version ${v.version}`, `Volver a la versión ${v.version}`)}
                onClick={() => setRollback(v.version)}
              >
                {tr("Roll back", "Volver atrás")}
              </button>
            )}
          </span>
        ),
    },
  ];

  return (
    <Section
      title={tr("History", "Historial")}
      note={tr(`Published versions of ${env}`, `Versiones publicadas de ${env}`)}
      tools={
        <button type="button" onClick={versions.reload}>
          {tr("Refresh", "Actualizar")}
        </button>
      }
    >
      {versions.error ? (
        <div className="error-box" role="alert">
          {versions.error}{" "}
          <button type="button" onClick={versions.reload}>
            {tr("Retry", "Reintentar")}
          </button>
        </div>
      ) : !versions.data ? (
        <Loading height={56} />
      ) : list.length === 0 ? (
        <p className="empty">
          {tr(
            "No published versions yet. Publish changes to create the first one.",
            "Todavía no hay versiones publicadas. Publica cambios para crear la primera.",
          )}
        </p>
      ) : (
        <>
          <DataTable rows={list} columns={columns} limit={10} />
          {selected !== null && (
            <VersionDiff key={`${selected}:${active.version}`} appId={appId} env={env} version={selected} active={active} />
          )}
        </>
      )}
      {rollback !== null && (
        <RollbackDialog
          appId={appId}
          env={env}
          toVersion={rollback}
          active={active}
          keys={keys}
          onClose={() => setRollback(null)}
          onDone={async (result) => {
            await onRollbackDone(result, rollback);
            setSelected(null);
            setRollback(null);
            versions.reload();
          }}
        />
      )}
    </Section>
  );
};

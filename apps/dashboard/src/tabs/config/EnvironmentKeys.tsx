// Environment-scoped keys that apps and tools use to read a Remote Config environment.
import { useId, useState } from "react";
import { api, type ConfigEnv, type ConfigEnvKey, type CreatedConfigEnvKey } from "../../api.ts";
import { configEnvKeyPath, configEnvKeysPath, keysOf } from "../../api/config.ts";
import { Confirm, ShownOnce } from "../../access/controls.tsx";
import { type Column, DataTable } from "../../charts.tsx";
import { Dialog } from "../../Dialog.tsx";
import { date } from "../../format.ts";
import { useApi } from "../../hooks.ts";
import { tr } from "../../locale.ts";
import { Loading, Section } from "../../section.tsx";
import { errorText } from "./draft.ts";

const keyName = (key: Pick<ConfigEnvKey, "name">) => key.name ?? tr("Unnamed key", "Clave sin nombre");

const CreateKey = ({
  appId,
  env,
  titleId,
  onClose,
  onCreated,
}: {
  appId: string;
  env: ConfigEnv;
  titleId: string;
  onClose: () => void;
  onCreated: () => void;
}) => {
  const [name, setName] = useState("");
  const [created, setCreated] = useState<CreatedConfigEnvKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The raw key is only kept in this component's state while the dialog is open.
  if (created)
    return (
      <ShownOnce
        titleId={titleId}
        title={tr(`Key “${created.name ?? keyName(created)}” created`, `Clave «${created.name ?? keyName(created)}» creada`)}
        label={tr("Config key", "Clave de config")}
        value={created.key}
        onClose={onClose}
      >
        <p className="muted">
          {tr(
            `Use it in the SDK to read ${env} configuration with x-pulso-config-key. Its key is shown once; anything without the pck_ prefix is rejected.`,
            `Úsala en el SDK para leer la configuración de ${env} con x-pulso-config-key. Su clave se muestra una sola vez; lo que no empiece por pck_ se rechaza.`,
          )}
        </p>
      </ShownOnce>
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api<CreatedConfigEnvKey>(configEnvKeysPath(appId, env), {
        method: "POST",
        body: { name: trimmed },
      });
      setCreated(created);
      onCreated();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
      <h2 id={titleId}>{tr("New environment key", "Nueva clave del entorno")}</h2>
      <p className="muted">
        {tr(
          `The key can read the ${env} configuration. Its raw key is shown once.`,
          `La clave puede leer la configuración de ${env}. Su clave se muestra una sola vez.`,
        )}
      </p>
      <label className="field">
        <span>{tr("Name", "Nombre")}</span>
        <input
          data-autofocus
          value={name}
          maxLength={80}
          autoComplete="off"
          placeholder={tr("e.g. iOS app, CI preview", "p. ej. App iOS, CI preview")}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
      <div className="set-acts">
        <button type="submit" className="primary" disabled={!name.trim() || busy}>
          {busy ? tr("Creating…", "Creando…") : tr("Create key", "Crear clave")}
        </button>
        <button type="button" className="quiet" disabled={busy} onClick={onClose}>
          {tr("Cancel", "Cancelar")}
        </button>
      </div>
    </form>
  );
};

export const EnvironmentKeys = ({
  appId,
  env,
  canWrite,
  notice,
}: {
  appId: string;
  env: ConfigEnv;
  canWrite: boolean;
  notice: (status: string) => void;
}) => {
  const { data, error, reload } = useApi<unknown>(configEnvKeysPath(appId, env));
  const keys = keysOf<ConfigEnvKey>(data);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "revoke"; key: ConfigEnvKey } | null>(null);
  const titleId = useId();
  const close = () => setDialog(null);

  const columns: Column<ConfigEnvKey>[] = [
    {
      key: "name",
      label: tr("Name", "Nombre"),
      render: (k) => (
        <>
          <strong>{keyName(k)}</strong>
          <div className="sub">
            <code>{k.id}</code>
          </div>
        </>
      ),
    },
    { key: "created", label: tr("Created", "Creada"), render: (k) => date(k.createdAt) },
    {
      key: "createdBy",
      label: tr("Created by", "Creada por"),
      render: (k) => k.createdBy ?? <span className="muted">—</span>,
    },
    ...(canWrite
      ? [
          {
            key: "actions",
            label: "",
            render: (k: ConfigEnvKey) => (
              <span className="set-row-acts">
                <button
                  type="button"
                  className="quiet danger"
                  aria-label={tr(`Revoke ${keyName(k)}`, `Revocar ${keyName(k)}`)}
                  aria-haspopup="dialog"
                  onClick={() => setDialog({ kind: "revoke", key: k })}
                >
                  {tr("Revoke", "Revocar")}
                </button>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <Section
      title={tr("Environment keys", "Claves del entorno")}
      note={tr(
        `Keys that read ${env} configuration through x-pulso-config-key. The key is shown once.`,
        `Claves que leen la configuración de ${env} mediante x-pulso-config-key. La clave se muestra una sola vez.`,
      )}
      tools={
        canWrite && (
          <button type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: "create" })}>
            {tr("New environment key", "Nueva clave del entorno")}
          </button>
        )
      }
    >
      {error && (
        <div className="error-box" role="alert">
          {error}{" "}
          <button type="button" onClick={reload}>
            {tr("Retry", "Reintentar")}
          </button>
        </div>
      )}
      {data === null && !error && <Loading height={48} />}
      {data !== null && keys.length === 0 && (
        <p className="empty">{tr("No keys for this environment yet.", "Todavía no hay claves para este entorno.")}</p>
      )}
      {keys.length > 0 && <DataTable rows={keys} columns={columns} />}
      {dialog && (
        <Dialog labelledBy={titleId} onClose={close}>
          {dialog.kind === "create" ? (
            <CreateKey
              appId={appId}
              env={env}
              titleId={titleId}
              onClose={close}
              onCreated={() => {
                reload();
                notice(tr(`Key created for ${env}.`, `Clave creada para ${env}.`));
              }}
            />
          ) : (
            <Confirm
              titleId={titleId}
              title={tr(`Revoke “${keyName(dialog.key)}”?`, `¿Revocar «${keyName(dialog.key)}»?`)}
              action={tr("Revoke", "Revocar")}
              onClose={close}
              onConfirm={async () => {
                await api(configEnvKeyPath(appId, env, dialog.key.id), { method: "DELETE" });
                close();
                reload();
                notice(tr(`Key “${keyName(dialog.key)}” revoked.`, `Clave «${keyName(dialog.key)}» revocada.`));
              }}
            >
              <p>
                {tr(
                  `Anything using this key can no longer read ${env} configuration. This cannot be undone.`,
                  `Todo lo que use esta clave dejará de leer la configuración de ${env}. No se puede deshacer.`,
                )}
              </p>
            </Confirm>
          )}
        </Dialog>
      )}
    </Section>
  );
};

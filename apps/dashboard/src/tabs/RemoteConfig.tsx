// Remote Config: typed keys, draft and publish per environment, history, rollback and env keys.
import "../styles/setup.css";
import "../styles/config.css";
import { useState } from "react";
import type { TabProps } from "../AppView.tsx";
import type { ConfigEnv, ConfigKey } from "../api.ts";
import { CONFIG_ENVS, configKeysPath, keysOf } from "../api/config.ts";
import { useApi } from "../hooks.ts";
import { tr } from "../locale.ts";
import { Loading, Section, Tabs } from "../section.tsx";
import { useAccess } from "../session.tsx";
import { Environment } from "./config/Environment.tsx";
import { ENV_LABEL } from "./config/draft.ts";
import { Keys } from "./config/Keys.tsx";
import { Outcome } from "./Settings.tsx";

export function RemoteConfigTab({ app }: TabProps) {
  const canWrite = useAccess().can("write");
  const keys = useApi<unknown>(configKeysPath(app.id));
  const keyList = keysOf<ConfigKey>(keys.data);
  const [env, setEnv] = useState<ConfigEnv>("development");
  const [outcome, setOutcome] = useState<{ status: string; error: string | null }>({ status: "", error: null });
  const notice = (status: string) => setOutcome({ status, error: null });

  if (keys.error)
    return (
      <div className="error-box" role="alert">
        {keys.error}{" "}
        <button type="button" onClick={keys.reload}>
          {tr("Retry", "Reintentar")}
        </button>
      </div>
    );
  if (!keys.data)
    return (
      <Section title={tr("Remote Config", "Configuración remota")}>
        <Loading height={56} />
      </Section>
    );

  return (
    <div className="stack">
      {!canWrite && (
        <div className="notice">
          {tr(
            "You can view this configuration, but only editors can change or publish it.",
            "Puedes ver esta configuración, pero solo quienes pueden editar pueden cambiarla o publicarla.",
          )}
        </div>
      )}
      <Tabs
        label={tr("Environment", "Entorno")}
        current={env}
        items={CONFIG_ENVS.map((id) => ({ id, label: ENV_LABEL[id] }))}
        onSelect={(id) => setEnv(id as ConfigEnv)}
      >
        <Environment key={env} appId={app.id} env={env} keys={keyList} canWrite={canWrite} notice={notice} />
      </Tabs>
      <Keys appId={app.id} keys={keyList} canWrite={canWrite} reloadKeys={keys.reload} notice={notice} />
      <Outcome status={outcome.status} error={outcome.error} />
    </div>
  );
}

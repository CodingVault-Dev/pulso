// Typed value input shared by key definitions and environment drafts.
import { useId } from "react";
import type { ConfigSnapshotValue, ConfigType } from "../../api.ts";
import { LevelIcon } from "../../level.tsx";
import { tr } from "../../locale.ts";
import { formatValue } from "./draft.ts";

/** The visible control for one value. `error` turns it invalid and describes it to assistive tech. */
export const ValueField = ({
  type,
  value,
  onChange,
  label,
  disabled = false,
  error,
  id: givenId,
}: {
  type: ConfigType;
  value: string;
  onChange: (text: string) => void;
  label: string;
  disabled?: boolean;
  error?: string;
  id?: string;
}) => {
  const ownId = useId();
  const id = givenId ?? ownId;
  const errorId = `${id}-error`;
  const invalid = error ? { "aria-invalid": true, "aria-describedby": errorId, "data-invalid": "true" } : {};
  return (
    <label className="field config-value" htmlFor={id}>
      <span>{label}</span>
      {type === "boolean" ? (
        <select
          id={id}
          value={value === "true" ? "true" : "false"}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          {...invalid}
        >
          <option value="true">{tr("True", "Verdadero")}</option>
          <option value="false">{tr("False", "Falso")}</option>
        </select>
      ) : type === "number" ? (
        <input
          id={id}
          type="number"
          step="any"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          {...invalid}
        />
      ) : type === "json" ? (
        <textarea
          id={id}
          className="config-json"
          rows={4}
          spellCheck={false}
          autoCapitalize="off"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          {...invalid}
        />
      ) : (
        <input
          id={id}
          type="text"
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          {...invalid}
        />
      )}
      {error && (
        <span className="field-error set-problem" id={errorId}>
          <LevelIcon level="act" size={12} />
          {error}
        </span>
      )}
    </label>
  );
};

/** A published or historical value, with its type and whether it is enabled. */
export const ConfigValueText = ({ value }: { value: ConfigSnapshotValue }) => (
  <>
    <code>{formatValue(value.type, value.value)}</code>
    {!value.enabled && <span className="muted small"> · {tr("disabled", "desactivado")}</span>}
  </>
);

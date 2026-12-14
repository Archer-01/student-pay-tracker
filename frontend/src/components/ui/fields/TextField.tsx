import { Field } from "./Field";
import { inputClass } from "./inputClass";
import { useEnterKey } from "./useEnterKey";
import type { EnterKeyHint } from "./useEnterKey";

export type FieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  placeholder?: string;
  required?: boolean;
  /** Passed straight through to the input. Password managers need it on the *username* field as
      well as the password one to reliably offer save and autofill. */
  autoComplete?: string;
  /** Which on-screen keyboard a phone shows: `tel` for a phone number, `decimal` for an amount. */
  inputMode?: "text" | "tel" | "decimal" | "numeric" | "email" | "url" | "search";
  /** `words` for a name, `none` for a username. Only phones act on it. */
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  /** Off for names and phone numbers, which iOS would otherwise « correct ». */
  autoCorrect?: "on" | "off";
  /** Pins the Enter key's label. Left out, it says « Suivant » until the form's last field. */
  enterKeyHint?: EnterKeyHint;
};

export function TextField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  placeholder,
  required,
  autoComplete,
  inputMode,
  autoCapitalize,
  autoCorrect,
  enterKeyHint,
}: FieldProps) {
  const enter = useEnterKey(enterKeyHint);
  return (
    <Field id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        autoComplete={autoComplete}
        inputMode={inputMode}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        {...enter}
        className={inputClass(!!error)}
      />
    </Field>
  );
}

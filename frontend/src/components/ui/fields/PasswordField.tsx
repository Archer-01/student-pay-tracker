import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { EyeIcon, EyeOffIcon } from "../../icons";
import { Field } from "./Field";
import { inputClass } from "./inputClass";
import type { FieldProps } from "./TextField";
import { useEnterKey } from "./useEnterKey";

/**
 * A `TextField` with `type="password"`. Separate rather than a `type` prop on TextField because
 * it also carries the autocomplete hint password managers need — the behaviour differs, not just
 * the markup.
 *
 * An eye button inside the field shows what was typed (issue #10): on a phone keyboard a typo is
 * easy and invisible. Sending the form hides it again, so password managers, which look for a
 * password field, still offer to save it, and a rejected password isn't left on screen.
 */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  placeholder,
  required,
  autoComplete = "current-password",
  enterKeyHint,
}: FieldProps & { autoComplete?: string }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const { ref: inputRef, ...enter } = useEnterKey(enterKeyHint);

  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const hide = () => setShown(false);
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, [inputRef]);

  return (
    <Field id={id} label={label} hint={hint} error={error}>
      <div className="relative">
        <input
          {...enter}
          ref={inputRef}
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          required={required}
          autoComplete={autoComplete}
          // Shown as text, iOS would capitalise the first letter and autocorrect the rest.
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${inputClass(!!error)} pr-12`}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          // Keeps the focus (and the phone's keyboard) in the field while tapping the eye.
          onPointerDown={(e) => e.preventDefault()}
          aria-label={shown ? t("auth.hidePassword") : t("auth.showPassword")}
          aria-controls={id}
          className="absolute inset-y-0 right-0.5 my-auto flex h-11 w-11 items-center justify-center rounded-xl text-muted active:scale-95 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
        >
          {shown ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
    </Field>
  );
}

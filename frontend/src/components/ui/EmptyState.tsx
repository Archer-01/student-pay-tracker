import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";

/**
 * "Nothing here yet", with an optional action: a quiet card where the list would be, the same on
 * every screen (decision 0021), like À faire's and Bilan's.
 */
export function EmptyState({ message, action }: { message?: string; action?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <p className="text-muted">{message ?? t("common.empty")}</p>
      {action}
    </div>
  );
}

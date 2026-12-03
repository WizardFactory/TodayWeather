import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { addressOf } from "../addresses";
import { t } from "../i18n";
import { documentClean, useGo } from "../navigation";
import { loader, privacyAddress, type PrivacyOutcome } from "./loader";
import { SETTINGS } from "./settings";

export function AdPrivacyChoices() {
  const route = useLocation();
  const go = useGo();
  const [status, setStatus] = useState<PrivacyOutcome | "loading">();
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    setStatus(undefined);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [route.key]);

  if (!SETTINGS) return null;
  const failed = status === "failed" || status === "reload";

  async function openChoices() {
    if (request.current) return;
    if (!documentClean() || !privacyAddress(addressOf(window.location))) {
      go("/settings", { reload: true });
      return;
    }
    // A browser may still execute a removed script. Retry a hanging load in
    // a fresh document so there is only one copy of Google's script.
    if (status === "reload") {
      go("/settings", { reload: true, replace: true });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    const result = await loader.choosePrivacy(SETTINGS, controller.signal);
    if (!controller.signal.aborted) {
      request.current = null;
      setStatus(result);
    }
  }

  return (
    <div data-ad-privacy-choices>
      <button
        type="button"
        className="button"
        disabled={status === "loading"}
        onClick={() => void openChoices()}
      >
        {t("ads.privacy.choices")}
      </button>
      <div role="status">
        {status && <p>{t(`ads.privacy.${failed ? "failed" : status}`)}</p>}
      </div>
      {failed && (
        <button type="button" className="button" onClick={() => void openChoices()}>
          {t("common.retry")}
        </button>
      )}
    </div>
  );
}

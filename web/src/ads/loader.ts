import { addressOf, readCleanAddress } from "../addresses";
import { documentClean } from "../navigation";
import type { AdSettings, Placement } from "./config";
import { adPlacement, type PageState } from "./eligibility";

/** Google's ad script (#3277 RQ-1); the publisher goes in its `client` parameter. */
export const AD_SCRIPT = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js";
/** How long the "Ad privacy choices" press waits for the script and Google's answer (CP-3). */
export const PRIVACY_TIMEOUT = 10_000;

/** What the IAB TCF API (`__tcfapi`) of Google's consent message reports (TCData, TCF v2.2). */
export type TcData = { gdprApplies?: boolean; eventStatus?: string; listenerId?: number };
type TcfCallback = (data: TcData | boolean | null, success: boolean) => void;
type TcfApi = (command: string, version: number, callback: TcfCallback, parameter?: unknown) => void;
type FcItem = (() => void) | { CONSENT_API_READY?: () => void };
/**
 * The page globals the ad script and Google's Privacy & messaging script use: the ad queue with its pause switch
 * (https://support.google.com/adsense/answer/7670312), the `googlefc` callback queue and the TCF API
 * (https://developers.google.com/funding-choices/fc-api-docs).
 */
type AdQueue = { push(request: object): unknown; pauseAdRequests?: number };
export type AdWindow = {
  adsbygoogle?: AdQueue;
  googlefc?: { callbackQueue?: { push(item: FcItem): unknown }; showRevocationMessage?: () => void };
  __tcfapi?: TcfApi;
};

export type LoaderEnv = {
  document: Document;
  window: AdWindow;
  /** The page address as the browser shows it now (`addressOf(location)`). */
  address: () => string;
  /** Whether this document is clean (AD-9, decided once at startup). */
  clean: () => boolean;
};
/** Why a slot asks for the script: its placement, what the page shows and the visit it belongs to. */
export type LoadRequest = {
  placement: Placement;
  page: PageState;
  settings: AdSettings | null;
  /** The visit's ID; a failed load is not tried again in the same visit (RQ-7). */
  visit: number;
};
/** The three outcomes of the "Ad privacy choices" press (CP-3). */
export type PrivacyOutcome = "opened" | "none" | "failed" | "reload";

/** The clean Settings address, `/settings` or `/settings/` with nothing else: the only one the press may load from. */
export function privacyAddress(address: string): boolean {
  const clean = readCleanAddress(address);
  return (
    !!clean &&
    clean.segments.length === 1 &&
    clean.segments[0] === "settings" &&
    Object.keys(clean.query).length === 0
  );
}

/** Adds a function to Google's Privacy & messaging queue, the only supported way to call its API. */
function queueFc(win: AdWindow, item: FcItem) {
  const fc = (win.googlefc ??= {});
  (fc.callbackQueue ??= [] as FcItem[]).push(item);
}
/** Sets the ad queue's documented pause switch, creating the queue as the ad code does before the script. */
function pauseRequests(win: AdWindow, pause: boolean) {
  (win.adsbygoogle ??= [] as AdQueue).pauseAdRequests = pause ? 1 : 0;
}
/** Google has the visitor's answer, or none is needed: no consent framework applies, or a stored or new choice. */
const answered = (data: TcData) =>
  data.gdprApplies === false ||
  (data.gdprApplies === true && (data.eventStatus === "tcloaded" || data.eventStatus === "useractioncomplete"));
const tcData = (data: TcData | boolean | null, success: boolean): TcData | null =>
  success && data && typeof data === "object" ? data : null;

/**
 * CP-1: Google's documentation does not say that its ad script holds ad requests while the consent message waits
 * for an answer; with the consent platform still loading it may send a limited-ads request. So the script is
 * added with ad requests paused (`pauseAdRequests = 1`, set before the script), and they are resumed only when
 * the TCF API reports an answer: the framework does not apply, a stored choice loaded (`tcloaded`) or the visitor
 * answered (`useractioncomplete`). When the message opens again (`cmpuishown`, after the Settings press) requests
 * pause again until the next answer. Without an answer (messages not published, Google's consent script blocked)
 * no ad request is sent.
 */
function holdUntilAnswer(win: AdWindow, setRequestAllowed: (allowed: boolean) => void) {
  let paused = true;
  pauseRequests(win, true);
  queueFc(win, {
    CONSENT_API_READY: () =>
      win.__tcfapi?.("addEventListener", 0, (raw, success) => {
        const data = tcData(raw, success);
        if (!data) return;
        const pause = !answered(data);
        if (pause === paused) return;
        paused = pause;
        pauseRequests(win, pause);
        setRequestAllowed(!pause);
      }),
  });
}

/**
 * The single script load of a document (RQ-1, RQ-7) and the privacy-choice action (CP-3). Immediately before it adds
 * the script it checks, itself, that the document is clean (AD-9) and that the address may add the script: an
 * eligible slot of the asking placement (EL-1 to EL-9), or the clean Settings address for the privacy press; otherwise
 * it adds nothing. The script is added with ad requests held until Google reports the consent answer (CP-1). A load
 * resolves true once the script has loaded, and false when it refused or the load failed. A slot's failure is final
 * for that visit (no retry on a timer); a later visit, or the reader's retry of the privacy press, may try again.
 */
export function createLoader(env: () => LoaderEnv) {
  let loading: Promise<boolean> | undefined;
  let failedVisit: number | undefined;
  let held = false;
  let scriptPending = false;
  let allowed = false;
  const listeners = new Set<() => void>();
  function add(settings: AdSettings, failed: () => void): Promise<boolean> {
    const { document, window } = env();
    if (!held) {
      held = true;
      holdUntilAnswer(window, (ready) => {
        allowed = ready;
        if (ready) for (const listener of listeners) listener();
      });
    }
    const script = document.createElement("script");
    script.async = true;
    script.crossOrigin = "anonymous";
    script.src = `${AD_SCRIPT}?client=${encodeURIComponent(settings.client)}`;
    const current: Promise<boolean> = new Promise((resolve) => {
      script.onload = () => {
        scriptPending = false;
        resolve(true);
      };
      script.onerror = () => {
        scriptPending = false;
        script.remove();
        if (loading === current) loading = undefined;
        failed();
        resolve(false);
      };
    });
    loading = current;
    scriptPending = true;
    document.head.appendChild(script);
    return current;
  }
  const loader = {
    requestsAllowed: () => allowed,
    subscribeToConsent(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(request: LoadRequest): Promise<boolean> {
      if (loading) return loading;
      if (request.visit === failedVisit) return Promise.resolve(false);
      const { address, clean } = env();
      const { settings } = request;
      if (
        !settings ||
        !clean() ||
        adPlacement(address(), request.page, settings) !== request.placement
      )
        return Promise.resolve(false);
      return add(settings, () => (failedVisit = request.visit));
    },
    /** The script for the privacy press: only in a clean document at the clean Settings address; no slot, no request. */
    loadForPrivacy(settings: AdSettings | null): Promise<boolean> {
      const { address, clean } = env();
      if (!settings || !clean() || !privacyAddress(address())) return Promise.resolve(false);
      return loading ?? add(settings, () => {});
    },
    /**
     * CP-3, after the reader's press: loads the script if this document has not, then asks Google's TCF API whether
     * the European consent framework applies. When it does, Google's message opens again
     * (`googlefc.showRevocationMessage`) and the result is "opened"; when it does not, "none" (no choice to reopen in
     * this region); when the script fails, is refused or Google does not answer within ten seconds, "failed". A script still pending at the deadline returns "reload".
     */
    choosePrivacy(settings: AdSettings | null, signal?: AbortSignal): Promise<PrivacyOutcome> {
      if (signal?.aborted) return Promise.resolve("failed");
      return new Promise((resolve) => {
        let done = false;
        let removeListener: (() => void) | undefined;
        const finish = (outcome: PrivacyOutcome) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          removeListener?.();
          resolve(outcome);
        };
        const abort = () => finish("failed");
        const timer = setTimeout(() => finish(scriptPending ? "reload" : "failed"), PRIVACY_TIMEOUT);
        const stillOnSettings = () => env().clean() && privacyAddress(env().address());
        signal?.addEventListener("abort", abort, { once: true });
        void loader.loadForPrivacy(settings).then((ok) => {
          if (done) return;
          if (!ok) return finish("failed");
          const { window: win } = env();
          queueFc(win, {
            CONSENT_API_READY: () => {
              if (done) return;
              if (!stillOnSettings()) return finish("failed");
              win.__tcfapi?.("addEventListener", 0, (raw, success) => {
                if (typeof raw === "object" && raw && typeof raw.listenerId === "number") {
                  const id = raw.listenerId;
                  removeListener = () => win.__tcfapi?.("removeEventListener", 0, () => {}, id);
                }
                if (done) {
                  removeListener?.();
                  return;
                }
                const data = tcData(raw, success);
                if (typeof data?.gdprApplies !== "boolean") return;
                removeListener?.();
                removeListener = undefined;
                if (!stillOnSettings()) return finish("failed");
                if (!data.gdprApplies) return finish("none");
                queueFc(win, () => {
                  if (done) return;
                  if (!stillOnSettings() || !win.googlefc?.showRevocationMessage) return finish("failed");
                  try {
                    win.googlefc.showRevocationMessage();
                    finish("opened");
                  } catch {
                    finish("failed");
                  }
                });
              });
            },
          });
        });
      });
    },
  };
  return loader;
}

/** The document's loader. */
export const loader = createLoader(() => ({
  document,
  window: window as unknown as AdWindow,
  address: () => addressOf(location),
  clean: documentClean,
}));

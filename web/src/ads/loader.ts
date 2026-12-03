import { addressOf } from "../addresses";
import { documentClean } from "../navigation";
import type { AdSettings, Placement } from "./config";
import { adPlacement, type PageState } from "./eligibility";

/** Google's ad script (#3277 RQ-1); the publisher goes in its `client` parameter. */
export const AD_SCRIPT = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js";

export type LoaderEnv = {
  document: Document;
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

/**
 * The single script load of a document (RQ-1, RQ-7). Immediately before it adds the script it checks, itself, that the
 * document is clean (AD-9) and that the address allows an eligible slot of the asking placement (EL-1 to EL-9);
 * otherwise it adds nothing. It resolves true once the script has loaded, and false when it refused or the load
 * failed. A failure is final for that visit (no retry on a timer); a later visit may try again.
 */
export function createLoader(env: () => LoaderEnv) {
  let loading: Promise<boolean> | undefined;
  let failedVisit: number | undefined;
  return {
    load(request: LoadRequest): Promise<boolean> {
      if (loading) return loading;
      if (request.visit === failedVisit) return Promise.resolve(false);
      const { document, address, clean } = env();
      const { settings } = request;
      if (
        !settings ||
        !clean() ||
        adPlacement(address(), request.page, settings) !== request.placement
      )
        return Promise.resolve(false);
      const script = document.createElement("script");
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = `${AD_SCRIPT}?client=${encodeURIComponent(settings.client)}`;
      const current: Promise<boolean> = new Promise((resolve) => {
        script.onload = () => resolve(true);
        script.onerror = () => {
          script.remove();
          if (loading === current) loading = undefined;
          failedVisit = request.visit;
          resolve(false);
        };
      });
      loading = current;
      document.head.appendChild(script);
      return current;
    },
  };
}

/** The document's loader. */
export const loader = createLoader(() => ({
  document,
  address: () => addressOf(location),
  clean: documentClean,
}));

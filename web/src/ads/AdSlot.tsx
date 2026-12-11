import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { addressOf } from "../addresses";
import { documentClean } from "../navigation";
import { t, useLanguage } from "../i18n";
import type { AdSettings, Placement, Theme } from "./config";
import { SETTINGS } from "./settings";
import { adPlacement, slotAddress } from "./eligibility";
import { loader } from "./loader";
import { pageOf, useVisit, visits, type Visit } from "./visit";

/*
 * An in-feed ad slot (#3277 spec "Requests" and "Layout"). Pages render `<AdSlot placement=… ready=… />` where their
 * own content is shown; everything else is decided here and in the module's other parts:
 *
 * - The slot exists only while `adPlacement` allows it: a clean document, an allowed address, the page's content,
 *   online and a build with units for the placement (EL-1 to EL-9). Once created it stays while the content and the
 *   address hold, also offline (EL-8), and is bound to the current visit: another page gets a new element (RQ-5).
 * - It asks the loader for the script when it is created (RQ-1). Its one request (`adsbygoogle.push`) is made when it
 *   comes within one viewport height of the visible area, the script is ready and, checked synchronously right before
 *   the push, the visit is still current and idle, the browser online, the document clean and the address allowed
 *   and still the slot's own page, placement and place (RQ-2, RQ-3, RQ-8, RQ-10, RQ-11, AD-13).
 * - When it goes away after its request while the visit continues (an error or empty state, search text), the visit
 *   closes and no new slot is created in it (RQ-9).
 * - The light or dark unit follows the theme when the slot is created (RQ-6). Until Google reports it filled, the
 *   container has no height and no margin (LY-2, LY-4).
 */

/** The build's ad values (BC-1 to BC-4); null in ad-free and demo builds. */

declare global {
  interface Window {
    adsbygoogle?: { push: (request: object) => void } | object[];
  }
}

const onlineNow = () => navigator.onLine;
function subscribeOnline(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function AdSlot({ placement, ready }: { placement: Placement; ready: boolean }) {
  const visit = useVisit();
  // The address is read from the browser at each render; the router's location makes route changes re-render.
  useLocation();
  const online = useSyncExternalStore(subscribeOnline, onlineNow, () => true);
  if (!SETTINGS?.units[placement] || !visit) return null;
  return (
    <VisitSlot
      key={visit.id}
      visit={visit}
      placement={placement}
      settings={SETTINGS}
      ready={ready}
      online={online}
    />
  );
}

function VisitSlot({
  visit,
  placement,
  settings,
  ready,
  online,
}: {
  visit: Visit;
  placement: Placement;
  settings: AdSettings;
  ready: boolean;
  online: boolean;
}) {
  const [created, setCreated] = useState(false);
  const address = addressOf(window.location);
  // The conditions that keep a slot: the content, the address and the visit (RQ-9). A new slot also needs the rest
  // of the eligibility, online among it (EL-8, RQ-10).
  const holds =
    ready && documentClean() && visits.showable(visit) && slotAddress(address) === placement;
  const eligible =
    holds &&
    adPlacement(address, { content: placement, online }, settings) === placement;
  const show = holds && (created || eligible);
  useEffect(() => {
    if (show && !created) setCreated(true);
    if (!holds && created) setCreated(false);
  }, [show, holds, created]);
  return show ? <SlotBody visit={visit} placement={placement} settings={settings} /> : null;
}

type Status = "pending" | "filled" | "unfilled";

function SlotBody({
  visit,
  placement,
  settings,
}: {
  visit: Visit;
  placement: Placement;
  settings: AdSettings;
}) {
  useLanguage();
  // RQ-6: the unit of the theme at creation; a later theme change keeps it (RQ-4).
  const [theme] = useState<Theme>(() =>
    document.documentElement.dataset.resolvedAppearance === "dark" ? "dark" : "light",
  );
  const unit = settings.units[placement]![theme];
  const container = useRef<HTMLDivElement>(null);
  const ins = useRef<HTMLModElement>(null);
  const [status, setStatus] = useState<Status>("pending");
  useEffect(() => {
    let live = true,
      near = false,
      scriptReady = false;
    const request = () => {
      // Offline, the visit keeps its one request for the reconnection (RQ-10, CODEX-3296-6).
      if (!live || !near || !scriptReady || !navigator.onLine || !loader.requestsAllowed()) return;
      // Synchronously before the push (RQ-3, RQ-8, AD-13): a clean document at an allowed address of this
      // placement that is still this slot's own page (placement and place): the address can move to another place
      // before the route shell reports it (CODEX-3296-2). Then the visit's one request must still be unclaimed
      // (RQ-11).
      if (!documentClean() || slotAddress(addressOf(window.location)) !== placement) return;
      if (pageOf(window.location.pathname) !== visit.page) return;
      if (!visits.request(visit)) return;
      observer.disconnect();
      removeEventListener("online", request);
      (window.adsbygoogle = window.adsbygoogle ?? []).push({});
    };
    addEventListener("online", request);
    // RQ-2: one viewport height of lead above and below the visible area.
    const observer = new IntersectionObserver(
      (entries) => {
        near = entries.some((entry) => entry.isIntersecting);
        request();
      },
      { rootMargin: "100% 0px 100% 0px" },
    );
    observer.observe(container.current!);
    const fill = new MutationObserver(() => {
      const value = ins.current?.getAttribute("data-ad-status");
      if (value === "filled" || value === "unfilled") setStatus(value);
    });
    fill.observe(ins.current!, { attributes: true, attributeFilter: ["data-ad-status"] });
    const unsubscribe = loader.subscribeToConsent(request);
    void loader
      .load({
        placement,
        page: { content: placement, online: navigator.onLine },
        settings,
        visit: visit.id,
      })
      .then((ok) => {
        scriptReady = ok;
        request();
      });
    return () => {
      live = false;
      unsubscribe();
      removeEventListener("online", request);
      observer.disconnect();
      fill.disconnect();
      // The slot went away; after its request, for the rest of the visit (RQ-9).
      visits.close(visit);
    };
  }, []);
  const filled = status === "filled";
  return (
    <div
      ref={container}
      className={filled ? "ad-slot filled" : "ad-slot"}
      role="region"
      aria-label={t("ads.label")}
      aria-hidden={filled ? undefined : true}
      data-ad-placement={placement}
    >
      <ins
        ref={ins}
        className="adsbygoogle"
        data-ad-client={settings.client}
        data-ad-slot={unit.slot}
        data-ad-layout-key={unit.layoutKey}
        data-ad-format="fluid"
      />
    </div>
  );
}

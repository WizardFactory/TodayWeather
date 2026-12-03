import { describe, expect, it } from "vitest";
import { createVisits, pageOf } from "../src/ads/visit";

// #3277 spec "Requests": the visit registry (RQ-3, RQ-5, RQ-9 to RQ-11), independent of a placement.
describe("visit registry", () => {
  it("RQ-5 a visit is one page: the placement and its place", () => {
    expect(pageOf("/weather/seoul/hourly")).toBe(pageOf("/weather/seoul/daily"));
    expect(pageOf("/weather/seoul/overview/")).toBe(pageOf("/weather/seoul/hourly"));
    expect(pageOf("/air/seoul")).toBe(pageOf("/air/seoul/"));
    expect(pageOf("/weather/seoul/hourly")).not.toBe(pageOf("/weather/busan/hourly"));
    expect(pageOf("/weather/seoul/hourly")).not.toBe(pageOf("/air/seoul"));
    expect(pageOf("/locations")).not.toBe(pageOf("/settings"));
    expect(pageOf("/settings")).toBe(pageOf("/settings/"));
  });

  it("CODEX-3296-1 the visit key reads each path segment decoded once, so encodings of one page are one visit", () => {
    expect(pageOf("/weather/s%65oul/hourly")).toBe(pageOf("/weather/seoul/daily"));
    expect(pageOf("/%77eather/seoul/daily")).toBe(pageOf("/weather/seoul/hourly"));
    expect(pageOf("/%61ir/seoul")).toBe(pageOf("/air/seoul"));
    expect(pageOf("/%6Cocations/")).toBe(pageOf("/locations"));
    // Decoded once only, and a malformed escape stays its own page.
    expect(pageOf("/weather/s%2565oul/hourly")).not.toBe(pageOf("/weather/seoul/hourly"));
    expect(pageOf("/weather/%E0%A4%A/hourly")).not.toBe(pageOf("/weather/seoul/hourly"));
    const visits = createVisits();
    const visit = visits.report("/weather/s%65oul/hourly");
    expect(visits.request(visit)).toBe(true);
    expect(visits.report("/weather/seoul/daily")).toBe(visit);
    expect(visits.request(visit)).toBe(false);
  });

  it("RQ-3 at most one request per visit, also when the effect runs twice (StrictMode)", () => {
    const visits = createVisits();
    const visit = visits.report("/weather/seoul/hourly");
    expect(visit.state).toBe("idle");
    expect(visits.request(visit)).toBe(true);
    expect(visits.request(visit)).toBe(false);
    expect(visit.state).toBe("requested");
  });

  it("RQ-4 switching between hourly, daily and overview, and Back or Forward among them, stays in the visit", () => {
    const visits = createVisits();
    const visit = visits.report("/weather/seoul/hourly");
    visits.request(visit);
    for (const path of ["/weather/seoul/daily", "/weather/seoul/overview", "/weather/seoul/hourly"])
      expect(visits.report(path)).toBe(visit);
    expect(visits.request(visit)).toBe(false);
    expect(visits.current()).toBe(visit);
  });

  it("RQ-5 another page or place starts a new visit, also Back to the first page; pages without a slot end it too", () => {
    const visits = createVisits();
    const seoul = visits.report("/weather/seoul/hourly");
    visits.request(seoul);
    const busan = visits.report("/weather/busan/hourly");
    expect(busan).not.toBe(seoul);
    expect(busan.state).toBe("idle");
    const back = visits.report("/weather/seoul/hourly");
    expect(back).not.toBe(seoul);
    expect(visits.request(back)).toBe(true);
    visits.report("/settings");
    const again = visits.report("/weather/seoul/hourly");
    expect(again).not.toBe(back);
    expect(visits.request(again)).toBe(true);
  });

  it("RQ-9 after the request, the content condition ending closes the slot for the rest of the visit", () => {
    const visits = createVisits();
    const visit = visits.report("/weather/seoul/hourly");
    visits.request(visit);
    visits.close(visit);
    expect(visit.state).toBe("closed");
    expect(visits.showable(visit)).toBe(false);
    // The content returns, or the view changes: still closed, no request.
    expect(visits.report("/weather/seoul/daily")).toBe(visit);
    expect(visits.showable(visit)).toBe(false);
    expect(visits.request(visit)).toBe(false);
    // The next page decides for itself.
    const next = visits.report("/air/seoul");
    expect(visits.showable(next)).toBe(true);
  });

  it("RQ-10 before the first request, a slot that goes away may come back in the same visit", () => {
    const visits = createVisits();
    const visit = visits.report("/weather/seoul/hourly");
    visits.close(visit);
    expect(visit.state).toBe("idle");
    expect(visits.showable(visit)).toBe(true);
    expect(visits.request(visit)).toBe(true);
  });

  it("RQ-11 a visit that ended makes no request when the script arrives", () => {
    const visits = createVisits();
    const left = visits.report("/weather/seoul/hourly");
    visits.report("/settings");
    expect(visits.request(left)).toBe(false);
    expect(left.state).toBe("idle");
    expect(visits.showable(left)).toBe(false);
    // Closing an ended visit changes nothing either.
    visits.close(left);
    expect(left.state).toBe("idle");
  });

  it("notifies subscribers of a new visit and of its state changes", () => {
    const visits = createVisits();
    const seen: (number | undefined)[] = [];
    const stop = visits.subscribe(() => seen.push(visits.current()?.id));
    const a = visits.report("/weather/seoul/hourly");
    visits.report("/weather/seoul/daily");
    visits.request(a);
    const b = visits.report("/locations");
    stop();
    visits.report("/help");
    expect(seen).toEqual([a.id, a.id, b.id]);
    expect(a.id).not.toBe(b.id);
  });
});

import { expect, test } from "vitest";
import { normalizeWarnings } from "../src/index";

test("the issued bulletin remains the same after the list is reordered", () => {
  const first = {
    name: "Test warning",
    announcement: "2026-12-16T14:50:00Z",
    bulletin: "101",
  };
  const second = {
    name: "Test warning",
    announcement: "2026-12-16T14:55:00Z",
    bulletin: "102",
  };
  const before = normalizeWarnings([first, second]);
  const after = normalizeWarnings([second, first]);
  expect(after[0].id).toBe(before[1].id);
  expect(after[0].id).not.toBe(after[1].id);
});

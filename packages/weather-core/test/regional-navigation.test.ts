import { expect, test } from "vitest";
import { normalizeWarnings, resolveWarning, tappedWarning, warningSelection } from "../src/index";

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

// #2613 A1: a detail screen follows one notice by the raw fields no language changes.
type Section = {
  weather?: unknown; weatherStr: string; level?: unknown; levelStr: string;
  info: { timeStr?: string; location?: unknown }[];
};
const keyed = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> & { situationList: Section[] } => ({
  type: 1,
  name: "기상특보",
  announcement: "2026-11-07T15:00:00.000Z",
  comment: "o 없음",
  situationList: [
    {
      weather: 5, weatherStr: "건조", level: 1, levelStr: "주의보",
      info: [{ location: "강원도(동해평지)" }, { location: "경상북도(울진평지)" }],
    },
    {
      weather: 2, weatherStr: "풍랑", level: 1, levelStr: "주의보",
      info: [{ timeStr: "11월 06일 오후", location: "동해남부앞바다" }],
    },
  ],
  ...overrides,
});
// The same input as the server localizes it for French: words change, raw fields do not.
const french = (row: ReturnType<typeof keyed>) => ({
  ...row,
  name: "Alerte météo",
  comment: "FR",
  situationList: row.situationList.map((section) => ({
    ...section, title: "Avis : Sécheresse", weatherStr: "Sécheresse", levelStr: "Avis",
  })),
});

test("a keyed response carries raw identity beside unchanged display fields", () => {
  const [bulletin] = normalizeWarnings([keyed()]);
  expect(bulletin.sections[0].source).toEqual({
    type: 1, announcement: "2026-11-07T15:00:00.000Z", weather: 5, level: 1,
  });
  expect(bulletin.sections[0].locations).toEqual(['"강원도(동해평지)"', '"경상북도(울진평지)"']);
  // Display fields and the bulletin id are what they were before the key existed.
  expect(bulletin.id).toBe(JSON.stringify(["", "2026-11-07T15:00:00.000Z", "기상특보", 1]));
  expect(bulletin.sections[0].title).toBe("건조 · 주의보");
  expect(bulletin.sections[0].areas).toEqual(["강원도(동해평지)", "경상북도(울진평지)"]);
  expect(bulletin.sections[1].details).toEqual(["11월 06일 오후 동해남부앞바다"]);
  expect(warningSelection(bulletin, 0)).toEqual(bulletin.sections[0].source);
  expect(warningSelection(bulletin, 0, 1)).toEqual({
    ...bulletin.sections[0].source, location: '"경상북도(울진평지)"',
  });
});

test.each([
  ["a missing type", { type: undefined }],
  ["a fractional type", { type: 1.5 }],
  ["a textual type", { type: "1" }],
  ["type 0", { type: 0 }],
  ["type 5, which the server does not define", { type: 5 }],
  ["a negative type", { type: -1 }],
  ["a missing announcement", { announcement: undefined }],
  ["an empty announcement", { announcement: "" }],
  ["an announcement that is not a time", { announcement: "soon" }],
  ["a bare number as text", { announcement: "1" }],
  ["a numeric announcement", { announcement: 1794063600000 }],
  ["a date without a time", { announcement: "2026-11-07" }],
  ["a time without a zone", { announcement: "2026-11-07T15:00:00" }],
  ["an offset without its colon", { announcement: "2026-11-08T00:00:00+0900" }],
  ["a space instead of T", { announcement: "2026-11-07 15:00:00Z" }],
  ["a month that does not exist", { announcement: "2026-13-07T15:00:00.000Z" }],
  ["an hour that does not exist", { announcement: "2026-11-07T25:00:00.000Z" }],
  ["a month zero", { announcement: "2026-00-07T15:00:00Z" }],
  ["a day past the end of its month", { announcement: "2026-11-31T15:00:00Z" }],
  ["the 29th of February outside a leap year", { announcement: "2026-02-29T15:00:00Z" }],
  ["an hour 24", { announcement: "2026-11-07T24:00:00Z" }],
  ["a minute 60", { announcement: "2026-11-07T15:60:00Z" }],
  ["a second 60", { announcement: "2026-11-07T15:00:60Z" }],
  ["an offset of 24 hours", { announcement: "2026-11-07T15:00:00+24:00" }],
  ["a point without a fraction", { announcement: "2026-11-07T15:00:00.Z" }],
  ["a lower-case zone", { announcement: "2026-11-07T15:00:00z" }],
  ["a leading space", { announcement: " 2026-11-07T15:00:00Z" }],
  ["a trailing line break", { announcement: "2026-11-07T15:00:00Z\n" }],
  ["digits that are not ASCII", { announcement: "２０２６-11-07T15:00:00Z" }],
])("%s leaves the row without a key", (_, overrides) => {
  const [bulletin] = normalizeWarnings([keyed(overrides)]);
  expect(bulletin.sections.map((section) => section.source)).toEqual([undefined, undefined]);
  expect(warningSelection(bulletin, 0)).toBeUndefined();
  expect(warningSelection(bulletin, 0, 0)).toBeUndefined();
  // The row is still shown.
  expect(bulletin.sections[0].areas).toHaveLength(2);
});

test.each([
  ["an unparsed hazard", { weather: -1, level: -1 }],
  // The server sends hazard 0 for a hazard it does not recognize under a recognized level, and for "none".
  ["an unrecognized hazard under a recognized level", { weather: 0, weatherStr: "" }],
  ["no warning", { weather: 0, weatherStr: "없음", level: 0, levelStr: "" }],
  ["hazard 14, which the server does not define", { weather: 14 }],
  ["a fractional hazard code", { weather: 5.5 }],
  ["a missing hazard code", { weather: undefined }],
  ["a textual hazard code", { weather: "5" }],
  ["a missing level", { level: undefined }],
  ["level 0", { level: 0 }],
  ["level 5, which the server does not define", { level: 5 }],
  ["an unparsed level", { level: -1 }],
])("%s leaves its section without a key", (_, codes) => {
  const input = keyed();
  input.situationList[0] = { ...input.situationList[0], ...codes } as never;
  const [bulletin] = normalizeWarnings([input]);
  expect(bulletin.sections[0].source).toBeUndefined();
  expect(bulletin.sections[0].locations).toBeUndefined();
  expect(warningSelection(bulletin, 0)).toBeUndefined();
  expect(warningSelection(bulletin, 0, 0)).toBeUndefined();
  // The row is still shown, and its neighbour keeps its key.
  expect(bulletin.sections[0].areas).toEqual(["강원도(동해평지)", "경상북도(울진평지)"]);
  expect(bulletin.sections[1].source).toBeDefined();
  // Nothing selected elsewhere lands on it.
  const [other] = normalizeWarnings([keyed()]);
  expect(resolveWarning([bulletin], warningSelection(other, 0)!)).toBeUndefined();
});

test("every code the server defines is a key", () => {
  for (let type = 1; type <= 4; type++)
    for (let weather = 1; weather <= 13; weather++)
      for (let level = 1; level <= 4; level++) {
        const input = keyed({ type });
        input.situationList[0] = { ...input.situationList[0], weather, level };
        const [bulletin] = normalizeWarnings([input]);
        expect(bulletin.sections[0].source).toEqual({
          type, announcement: "2026-11-07T15:00:00.000Z", weather, level,
        });
      }
  // The announcement is kept as sent, with or without fractional seconds or an offset.
  for (const announcement of ["2026-09-23T14:00:00Z", "2026-09-23T23:00:00+09:00", "2026-09-23T14:00Z",
    "2026-11-07T10:30:00.5-04:30", "2024-02-29T23:59:59Z"])
    expect(normalizeWarnings([keyed({ announcement })])[0].sections[0].source?.announcement).toBe(announcement);
});

test("an empty location has no line key and a list location never equals a scalar", () => {
  const input = keyed();
  input.situationList[0].info = [
    { location: "" }, { location: ["a", "b"] }, { location: "a, b" }, { location: [] }, {},
    { location: "   " }, { location: "\t\n" }, { location: ["a", " "] }, { location: ["a", 1] }, { location: 7 },
  ] as never;
  const [bulletin] = normalizeWarnings([input]);
  expect(bulletin.sections[0].locations).toEqual([
    null, '["a","b"]', '"a, b"', null, null, null, null, null, null, null,
  ]);
  expect(warningSelection(bulletin, 0, 5)).toBeUndefined();
  // The two lines read the same on screen.
  expect(bulletin.sections[0].areas[1]).toBe(bulletin.sections[0].areas[2]);
  expect(warningSelection(bulletin, 0, 0)).toBeUndefined();
  const list = warningSelection(bulletin, 0, 1)!;
  const scalar = warningSelection(bulletin, 0, 2)!;
  expect(resolveWarning([bulletin], list)?.row).toBe(1);
  expect(resolveWarning([bulletin], scalar)?.row).toBe(2);
});

test("a selection follows the same notice through language, order and other bulletins", () => {
  const korean = normalizeWarnings([keyed()]);
  const section = warningSelection(korean[0], 1)!;
  const line = warningSelection(korean[0], 0, 1)!;
  const other = keyed({ type: 2, name: "예비특보", announcement: "2026-11-06T03:00:00.000Z" });
  const input = keyed();
  const reordered = {
    ...input,
    situationList: [
      input.situationList[1],
      { ...input.situationList[0], info: [...input.situationList[0].info].reverse() },
    ],
  };
  const later = normalizeWarnings([french(other), french(reordered)]);
  const sectionNow = resolveWarning(later, section)!;
  expect(sectionNow.bulletin).toBe(later[1]);
  expect(sectionNow.section).toBe(later[1].sections[0]);
  // A section choice never becomes a line.
  expect(sectionNow.row).toBeUndefined();
  const lineNow = resolveWarning(later, line)!;
  expect(lineNow.section).toBe(later[1].sections[1]);
  expect(lineNow.row).toBe(0);
  expect(lineNow.section.areas[lineNow.row!]).toBe("경상북도(울진평지)");
  // The French words are the ones shown.
  expect(lineNow.bulletin.name).toBe("Alerte météo");
});

test("a removed, replaced or changed notice resolves to nothing, never to another one", () => {
  const [bulletin] = normalizeWarnings([keyed()]);
  const section = warningSelection(bulletin, 0)!;
  const line = warningSelection(bulletin, 0, 0)!;
  const changed = (edit: (row: ReturnType<typeof keyed>) => unknown) => {
    const row = keyed();
    return normalizeWarnings([edit(row) ?? row]);
  };
  for (const later of [
    [],
    changed((row) => ({ ...row, announcement: "2026-11-07T18:00:00.000Z" })),
    changed((row) => ({ ...row, type: 2 })),
    changed((row) => { row.situationList[0].level = 2; }),
    changed((row) => { row.situationList[0].weather = 3; }),
    changed((row) => { row.situationList.shift(); }),
  ]) {
    expect(resolveWarning(later, section)).toBeUndefined();
    expect(resolveWarning(later, line)).toBeUndefined();
  }
  // The section is still there, its line is not: the line is not replaced by a neighbour.
  const moved = changed((row) => { row.situationList[0].info[0] = { location: "강원도(삼척평지)" }; });
  expect(resolveWarning(moved, section)?.section).toBe(moved[0].sections[0]);
  expect(resolveWarning(moved, line)).toBeUndefined();
});

test("an ambiguous match resolves to nothing", () => {
  const [bulletin] = normalizeWarnings([keyed()]);
  const section = warningSelection(bulletin, 0)!;
  const line = warningSelection(bulletin, 0, 0)!;
  // Two sections with the same hazard and level.
  const twin = keyed();
  twin.situationList.push({ ...twin.situationList[0], info: [{ location: "제주도" }] });
  expect(resolveWarning(normalizeWarnings([twin]), section)).toBeUndefined();
  expect(resolveWarning(normalizeWarnings([twin]), line)).toBeUndefined();
  // The same bulletin twice.
  expect(resolveWarning(normalizeWarnings([keyed(), keyed()]), section)).toBeUndefined();
  // Two lines with the same location: the section is unique, the line is not.
  const repeated = keyed();
  repeated.situationList[0].info.push({ location: "강원도(동해평지)" });
  const later = normalizeWarnings([repeated]);
  expect(resolveWarning(later, section)?.section).toBe(later[0].sections[0]);
  expect(resolveWarning(later, line)).toBeUndefined();
  expect(resolveWarning(later, warningSelection(bulletin, 0, 1)!)?.row).toBe(1);
});

test("a row without codes is never matched by its words or position", () => {
  const legacy = { name: "가상 특보", announcement: "2026-09-23T14:00:00Z", bulletin: "102",
    situationList: [{ weatherStr: "강풍", levelStr: "주의보", info: [{ location: "대구광역시 동구" }] }] };
  const [bulletin] = normalizeWarnings([legacy]);
  expect(bulletin.sections[0].title).toBe("강풍 · 주의보");
  expect(warningSelection(bulletin, 0)).toBeUndefined();
  expect(warningSelection(bulletin, 0, 0)).toBeUndefined();
  // A keyed selection does not land on it either.
  const [selected] = normalizeWarnings([keyed({ announcement: "2026-09-23T14:00:00Z" })]);
  expect(resolveWarning([bulletin], warningSelection(selected, 0)!)).toBeUndefined();
});

// #2613 A1 correction 3 (S15): a tap carries a key only when the whole answer it was made in proves which notice
// it is. Two Busan lines at 10:00 and 11:00 share every raw field.
const wind = (...times: string[]): Section => ({
  weather: 1, weatherStr: "강풍", level: 1, levelStr: "주의보",
  info: times.map((timeStr) => ({ timeStr, location: "부산" })),
});
const twins = {
  lines: (...times: string[]) => normalizeWarnings([keyed({ situationList: [wind(...times)] })]),
  sections: (...times: string[]) => normalizeWarnings([keyed({ situationList: times.map((time) => wind(time)) })]),
  bulletins: (...times: string[]) =>
    normalizeWarnings(times.map((time) => keyed({ bulletin: time, situationList: [wind(time)] }))),
};

test("a tap carries a key only when the whole answer proves which notice it is", () => {
  const unique = normalizeWarnings([keyed()]);
  expect(tappedWarning(unique, 0, 0)).toEqual(warningSelection(unique[0], 0));
  expect(tappedWarning(unique, 0, 0, 1)).toEqual(warningSelection(unique[0], 0, 1));
  expect(tappedWarning(unique, 0, 1, 0)).toEqual(warningSelection(unique[0], 1, 0));
  // Two lines of one section: the section is proven, neither line is.
  const lines = twins.lines("10:00", "11:00");
  expect(tappedWarning(lines, 0, 0)).toEqual(lines[0].sections[0].source);
  expect(tappedWarning(lines, 0, 0, 0)).toBeUndefined();
  expect(tappedWarning(lines, 0, 0, 1)).toBeUndefined();
  // Two sections of one bulletin, and the same in two bulletins of one answer: nothing in them is proven.
  const sections = twins.sections("10:00", "11:00");
  const bulletins = twins.bulletins("10:00", "11:00");
  for (const at of [0, 1]) {
    expect(tappedWarning(sections, 0, at)).toBeUndefined();
    expect(tappedWarning(sections, 0, at, 0)).toBeUndefined();
    expect(tappedWarning(bulletins, at, 0)).toBeUndefined();
    expect(tappedWarning(bulletins, at, 0, 0)).toBeUndefined();
  }
  // A neighbour that differs in one raw field is another notice and takes nothing away.
  for (const other of [
    keyed({ announcement: "2026-11-07T18:00:00.000Z", situationList: [wind("11:00")] }),
    keyed({ type: 2, situationList: [wind("11:00")] }),
    keyed({ situationList: [{ ...wind("11:00"), weather: 2 }] }),
    keyed({ situationList: [{ ...wind("11:00"), level: 2 }] }),
    // A row without codes that reads the same.
    { name: "기상특보", announcement: "2026-11-07T15:00:00.000Z", situationList: [{ ...wind("11:00"), weather: undefined }] },
  ]) {
    const answer = normalizeWarnings([keyed({ situationList: [wind("10:00")] }), other]);
    expect(tappedWarning(answer, 0, 0)).toEqual(answer[0].sections[0].source);
    expect(tappedWarning(answer, 0, 0, 0)).toEqual({ ...answer[0].sections[0].source, location: '"부산"' });
  }
  // Rows without codes, lines without a location and positions outside the answer carry nothing.
  const legacy = normalizeWarnings([{ name: "가상 특보", announcement: "2026-09-23T14:00:00Z",
    situationList: [{ weatherStr: "강풍", levelStr: "주의보", info: [{ location: "부산" }] }] }]);
  expect(tappedWarning(legacy, 0, 0)).toBeUndefined();
  expect(tappedWarning(legacy, 0, 0, 0)).toBeUndefined();
  const empty = normalizeWarnings([keyed({ situationList: [{ ...wind(), info: [{ location: "" }, { location: "부산" }] }] })]);
  expect(tappedWarning(empty, 0, 0, 0)).toBeUndefined();
  expect(tappedWarning(empty, 0, 0, 1)).toEqual({ ...empty[0].sections[0].source, location: '"부산"' });
  for (const [bulletin, section, row] of [
    [1, 0], [-1, 0], [0.5, 0], [0, 2], [0, -1], [0, 0.5], [0, 0, 2], [0, 0, -1], [0, 0, 0.5], [0, 0, NaN],
  ])
    expect(tappedWarning(unique, bulletin, section, row)).toBeUndefined();
  expect(tappedWarning([], 0, 0)).toBeUndefined();
});

test("a carried key is the one that finds its own tap, in every position of every answer", () => {
  const answers = [
    normalizeWarnings([keyed()]), normalizeWarnings([keyed(), keyed()]),
    twins.lines("10:00", "11:00"), twins.sections("10:00", "11:00"), twins.bulletins("10:00", "11:00"),
    normalizeWarnings([keyed({ situationList: [wind("10:00", "11:00"), wind("12:00")] })]),
    normalizeWarnings([keyed({ situationList: [wind("10:00"), { ...wind("10:00", "11:00"), level: 2 }] })]),
  ];
  let carried = 0, dropped = 0;
  for (const answer of answers)
    answer.forEach((bulletin, b) =>
      bulletin.sections.forEach((section, s) => {
        for (const row of [undefined, ...section.details.keys()]) {
          const single = warningSelection(bulletin, s, row);
          const found = single && resolveWarning(answer, single);
          const proven = !!found && found.section === section && found.row === row;
          expect(tappedWarning(answer, b, s, row)).toEqual(proven ? single : undefined);
          if (proven) carried++; else dropped++;
        }
      }),
    );
  // 5 + 0 + 1 + 0 + 0 + 0 + 3 positions carry a key; 0 + 10 + 2 + 4 + 4 + 5 + 2 do not.
  expect([carried, dropped]).toEqual([9, 27]);
});

test("a twin that was opened is not followed once it, or its twin, is the last one left", () => {
  for (const shape of ["lines", "sections", "bulletins"] as const) {
    const before = twins[shape]("10:00", "11:00");
    for (const [time, at] of [["10:00", 0], ["11:00", 1]] as const) {
      const [bulletin, section, row] = shape === "lines" ? [0, 0, at] : shape === "sections" ? [0, at, 0] : [at, 0, 0];
      expect(before[bulletin].sections[section].details[row]).toBe(`${time} 부산`);
      expect(tappedWarning(before, bulletin, section, row)).toBeUndefined();
      // The key of the tapped section alone would land on whichever twin is left: the reason it is not carried.
      const unproven = warningSelection(before[bulletin], section, row)!;
      for (const left of ["10:00", "11:00"])
        expect(resolveWarning(twins[shape](left), unproven)?.section.details).toEqual([`${left} 부산`]);
    }
  }
});

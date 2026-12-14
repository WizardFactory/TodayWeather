import { describe, expect, it } from "vitest";
import { regional as de } from "../src/i18n/de";
import { regional as en } from "../src/i18n/en";
import { regional as es } from "../src/i18n/es";
import { regional as fr } from "../src/i18n/fr";
import { regional as ja } from "../src/i18n/ja";
import { regional as ko } from "../src/i18n/ko";
import { regional as pt } from "../src/i18n/pt";

describe("regional forecast catalogs", () => {
  for (const [locale, catalog] of Object.entries({ de, es, fr, ja, ko, pt })) {
    it(`${locale} covers every regional label and preserves its parameters`, () => {
      const keys = Object.keys(en).sort() as (keyof typeof en)[];
      const params = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      expect(Object.keys(catalog).sort()).toEqual(keys);
      for (const key of keys) {
        expect(catalog[key].trim(), key).not.toBe("");
        expect(params(catalog[key]), key).toEqual(params(en[key]));
      }
    });
  }
});

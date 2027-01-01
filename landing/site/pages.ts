import type { PageProvider } from "./build.ts";
import { contentPages } from "./content-pages.ts";
import { notFoundPage } from "./templates/not-found.ts";

export const pageProviders: readonly PageProvider[] = [
  () => [notFoundPage()],
];

/** Pages built from repository text. They need `gitFacts` in the build inputs. */
export const contentProviders: readonly PageProvider[] = [contentPages];

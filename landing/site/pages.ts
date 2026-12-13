import type { PageProvider } from "./build.ts";
import { notFoundPage } from "./templates/not-found.ts";

export const pageProviders: readonly PageProvider[] = [
  () => [notFoundPage()],
];

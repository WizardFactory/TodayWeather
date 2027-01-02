import {
  createContext,
  useContext,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Place, Pollutant } from "@todayweather/core";
import type { DisplayPreferences } from "./display";
import type { SavedState } from "./state";
import type { Capabilities } from "./api";
import type { Salt } from "./addresses";
export type ViewedPlace = { routeKey: string; place: Pick<Place, "lat" | "lon" | "country"> | undefined };
export type AppContextValue = {
  state: SavedState;
  setViewedPlace: (viewed: ViewedPlace) => void;
  display: DisplayPreferences;
  setDisplay: Dispatch<SetStateAction<DisplayPreferences>>;
  setState: Dispatch<SetStateAction<SavedState>>;
  select: (place: Place, destination?: (segment: string) => string, airDetail?: Pollutant) => void;
  notify: (text: string) => void;
  capabilities?: Capabilities;
  storageOk: boolean;
  contentInert: boolean;
  installPrompt?: { prompt: () => Promise<void> };
  updateReady: boolean;
  applyUpdate: () => void;
  /** This browser's address salt, used to resolve `s_<key>` addresses (AD-1, AD-8). */
  salt: Salt;
  /** The salt used to make addresses: none while the controlling worker's shell cannot resolve them (CODEX-3285-9). */
  addressSalt: Salt;
  /** Drop the salt and read or create it again (after clearing, or a change in another tab). */
  restartSalt: () => void;
  /** Replace the places (backup import); false when the preferences could not be stored (AD-14, CODEX-3285-6). */
  replacePlaces: (next: SavedState, display: DisplayPreferences) => Promise<boolean>;
  showStorageNotice: () => void;
};
export const AppContext = createContext<AppContextValue>(null!);
export const useApp = () => useContext(AppContext);

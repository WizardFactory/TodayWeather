import {
  createContext,
  useContext,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Place } from "@todayweather/core";
import type { DisplayPreferences } from "./display";
import type { SavedState } from "./state";
import type { Capabilities } from "./api";
import type { PlaceKeys } from "./addresses";
export type AppContextValue = {
  state: SavedState;
  display: DisplayPreferences;
  setDisplay: Dispatch<SetStateAction<DisplayPreferences>>;
  setState: Dispatch<SetStateAction<SavedState>>;
  select: (place: Place) => void;
  notify: (text: string) => void;
  capabilities?: Capabilities;
  storageOk: boolean;
  contentInert: boolean;
  installPrompt?: { prompt: () => Promise<void> };
  updateReady: boolean;
  applyUpdate: () => void;
  /** Keys of saved coordinate places, as last read back (AD-1, AD-12). */
  keys: PlaceKeys;
  /** The keys used to make addresses: none while the controlling worker's shell cannot resolve them (CODEX-3285-9). */
  addressKeys: PlaceKeys;
  setKeys: (keys: PlaceKeys) => void;
  /** Delete a saved place inside the keys lock (AD-11); false when that could not be stored. */
  removeSaved: (id: string) => Promise<boolean>;
  /** Replace the places (backup import); false when they could not be stored (AD-14). */
  replacePlaces: (next: SavedState, display: DisplayPreferences) => Promise<boolean>;
  showStorageNotice: () => void;
};
export const AppContext = createContext<AppContextValue>(null!);
export const useApp = () => useContext(AppContext);

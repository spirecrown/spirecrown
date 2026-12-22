import { openShelf } from "./game-store";
import { createGamesPage } from "./games-page";
import { deviceSettings } from "./settings";

createGamesPage(window, openShelf(), deviceSettings());

import { showProfile } from "./profile-page";
import { siteStorage } from "./storage";

await showProfile(document, siteStorage(), location);

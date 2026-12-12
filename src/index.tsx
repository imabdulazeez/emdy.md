import { render } from "@solidjs/web";
import App from "./app";
import { applyDesktopAttribute } from "./lib/desktop/bridge";
import { registerServiceWorker } from "./lib/pwa/register";

applyDesktopAttribute();
render(() => <App />, document.getElementById("app")!);
void registerServiceWorker();

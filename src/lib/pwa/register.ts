import { isDesktop } from "../desktop/bridge";

export const SERVICE_WORKER_URL = "/sw.js";
export const IDLE_TIMEOUT_MS = 5000;

export interface ServiceWorkerHost {
  navigator: {
    serviceWorker?: {
      register: (url: string, options?: RegistrationOptions) => Promise<ServiceWorkerRegistration>;
    };
  };
  location: { protocol: string };
  document: { readyState: DocumentReadyState };
  addEventListener: (type: "load", listener: () => void, options?: AddEventListenerOptions) => void;
  requestIdleCallback?: (callback: () => void, options?: IdleRequestOptions) => number;
  setTimeout: (callback: () => void, delay?: number) => number;
}

export function canRegisterServiceWorker(host: ServiceWorkerHost, production: boolean): boolean {
  return (
    production &&
    !isDesktop(host) &&
    (host.location.protocol === "https:" || host.location.protocol === "http:") &&
    typeof host.navigator.serviceWorker?.register === "function"
  );
}

export function afterLoadAndIdle(host: ServiceWorkerHost): Promise<void> {
  return new Promise((resolve) => {
    const idle = () => {
      if (host.requestIdleCallback)
        host.requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
      else host.setTimeout(() => resolve(), 0);
    };
    if (host.document.readyState === "complete") idle();
    else host.addEventListener("load", idle, { once: true });
  });
}

export async function registerServiceWorker(
  host: ServiceWorkerHost = window,
  production: boolean = import.meta.env.PROD,
): Promise<ServiceWorkerRegistration | null> {
  if (!canRegisterServiceWorker(host, production)) return null;
  await afterLoadAndIdle(host);
  try {
    return await host.navigator.serviceWorker!.register(SERVICE_WORKER_URL, {
      scope: "/",
      updateViaCache: "none",
    });
  } catch {
    return null;
  }
}

import { describe, expect, it, vi } from "vite-plus/test";
import { DESKTOP_BRIDGE_KEY } from "../desktop/bridge";
import {
  afterLoadAndIdle,
  canRegisterServiceWorker,
  IDLE_TIMEOUT_MS,
  registerServiceWorker,
  SERVICE_WORKER_URL,
  type ServiceWorkerHost,
} from "./register";

const registration = { scope: "https://emdy.md/" } as ServiceWorkerRegistration;

function host(overrides: Partial<ServiceWorkerHost> & Record<string, unknown> = {}) {
  const listeners: (() => void)[] = [];
  const idle: (() => void)[] = [];
  const register = vi.fn(async () => registration);
  const value: ServiceWorkerHost & Record<string, unknown> = {
    navigator: { serviceWorker: { register } },
    location: { protocol: "https:" },
    document: { readyState: "complete" },
    addEventListener: vi.fn((_type: "load", listener: () => void) => {
      listeners.push(listener);
    }),
    requestIdleCallback: vi.fn((callback: () => void) => idle.push(callback)),
    setTimeout: vi.fn((callback: () => void) => {
      callback();
      return 0;
    }),
    ...overrides,
  };
  return { value, register, listeners, idle };
}

describe("canRegisterServiceWorker", () => {
  it("allows production web pages with service worker support", () => {
    expect(canRegisterServiceWorker(host().value, true)).toBe(true);
    expect(canRegisterServiceWorker(host({ location: { protocol: "http:" } }).value, true)).toBe(
      true,
    );
  });

  it("skips the dev server", () => {
    expect(canRegisterServiceWorker(host().value, false)).toBe(false);
  });

  it("skips browsers without service workers", () => {
    expect(canRegisterServiceWorker(host({ navigator: {} }).value, true)).toBe(false);
  });

  it("skips the desktop app, by its bridge or its app scheme", () => {
    expect(canRegisterServiceWorker(host({ [DESKTOP_BRIDGE_KEY]: {} }).value, true)).toBe(false);
    expect(canRegisterServiceWorker(host({ location: { protocol: "app:" } }).value, true)).toBe(
      false,
    );
  });
});

describe("afterLoadAndIdle", () => {
  it("waits for the load event and then an idle moment", async () => {
    const { value, listeners, idle } = host({ document: { readyState: "interactive" } });
    let done = false;
    const waiting = afterLoadAndIdle(value).then(() => (done = true));
    expect(value.addEventListener).toHaveBeenCalledWith("load", expect.any(Function), {
      once: true,
    });
    expect(idle).toHaveLength(0);
    listeners[0]();
    expect(value.requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), {
      timeout: IDLE_TIMEOUT_MS,
    });
    await Promise.resolve();
    expect(done).toBe(false);
    idle[0]();
    await waiting;
    expect(done).toBe(true);
  });

  it("falls back to a timeout where idle callbacks are missing", async () => {
    const { value } = host({ requestIdleCallback: undefined });
    await afterLoadAndIdle(value);
    expect(value.setTimeout).toHaveBeenCalledWith(expect.any(Function), 0);
    expect(value.addEventListener).not.toHaveBeenCalled();
  });
});

describe("registerServiceWorker", () => {
  it("registers the root worker without the HTTP cache once the page is idle", async () => {
    const { value, register, idle } = host();
    const result = registerServiceWorker(value, true);
    await Promise.resolve();
    expect(register).not.toHaveBeenCalled();
    idle[0]();
    expect(await result).toBe(registration);
    expect(register).toHaveBeenCalledWith(SERVICE_WORKER_URL, {
      scope: "/",
      updateViaCache: "none",
    });
  });

  it("does nothing outside production or in the desktop app", async () => {
    const dev = host();
    expect(await registerServiceWorker(dev.value, false)).toBeNull();
    const desktop = host({ [DESKTOP_BRIDGE_KEY]: {} });
    expect(await registerServiceWorker(desktop.value, true)).toBeNull();
    expect(dev.register).not.toHaveBeenCalled();
    expect(desktop.register).not.toHaveBeenCalled();
    expect(dev.value.addEventListener).not.toHaveBeenCalled();
  });

  it("resolves quietly when the browser refuses the registration", async () => {
    const { value, register } = host({ requestIdleCallback: undefined });
    register.mockRejectedValueOnce(new DOMException("blocked", "SecurityError"));
    expect(await registerServiceWorker(value, true)).toBeNull();
  });
});

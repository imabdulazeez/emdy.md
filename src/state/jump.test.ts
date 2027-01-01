import { afterEach, describe, expect, it } from "vite-plus/test";
import { flush } from "solid-js";
import { cancelReveal, pendingReveal, requestReveal, resetJumpState, takeReveal } from "./jump";

afterEach(() => {
  resetJumpState();
  flush();
});

describe("reveal requests", () => {
  it("hands a request only to the document it names, once", () => {
    requestReveal({ documentId: "a", query: "needle", occurrence: 0 });
    flush();
    expect(takeReveal("b")).toBeNull();
    expect(takeReveal("a")).toEqual({ documentId: "a", query: "needle", occurrence: 0 });
    flush();
    expect(pendingReveal()).toBeNull();
    expect(takeReveal("a")).toBeNull();
  });

  it("replaces an earlier request with a newer one", () => {
    requestReveal({ documentId: "a", query: "one", occurrence: 0 });
    requestReveal({ documentId: "b", query: "two", occurrence: 2 });
    flush();
    expect(takeReveal("a")).toBeNull();
    expect(takeReveal("b")?.query).toBe("two");
  });

  it("cancels only a matching request when given a document", () => {
    requestReveal({ documentId: "a", query: "one", occurrence: 0 });
    flush();
    cancelReveal("b");
    flush();
    expect(pendingReveal()).not.toBeNull();
    cancelReveal("a");
    flush();
    expect(pendingReveal()).toBeNull();
    requestReveal({ documentId: "c", query: "x", occurrence: 0 });
    flush();
    cancelReveal();
    flush();
    expect(pendingReveal()).toBeNull();
  });
});

import { render, screen, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { indexTags, resetTagState, setTagFilter, tagFilter } from "~/state/tags";
import { resetWorkspaceState, setTagsCollapsed, tagsCollapsed } from "~/state/workspace";
import SidebarTags, { documentCount, TagFilterChip } from "./SidebarTags";

afterEach(() => {
  flush(resetTagState);
  resetWorkspaceState();
});

function seed() {
  flush(() =>
    indexTags([
      { id: "a", text: "#project/alpha #home" },
      { id: "b", text: "#project/beta #Home" },
      { id: "c", text: "#home" },
    ]),
  );
}

const tagList = () => screen.getByRole("list", { name: "Tags" });

describe("documentCount", () => {
  it("counts in words", () => {
    expect(documentCount(1)).toBe("1 document");
    expect(documentCount(3)).toBe("3 documents");
  });
});

describe("SidebarTags", () => {
  it("renders nothing while the library has no tags", () => {
    render(() => <SidebarTags />);
    expect(screen.queryByRole("button", { name: "Tags" })).toBeNull();
  });

  it("lists top-level tags with their document counts", () => {
    seed();
    render(() => <SidebarTags />);
    const rows = within(tagList())
      .getAllByRole("button", { pressed: false })
      .map((button) => button.getAttribute("aria-label"));
    expect(rows).toEqual(["#home, 3 documents", "#project, 2 documents"]);
    expect(within(tagList()).getByText("3")).toHaveClass("text-text-muted");
  });

  it("expands and collapses nested tags", async () => {
    seed();
    const user = userEvent.setup();
    render(() => <SidebarTags />);
    expect(screen.queryByRole("button", { name: /^#project\/alpha/ })).toBeNull();
    const expand = screen.getByRole("button", { name: "Expand #project" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    await user.click(expand);
    expect(screen.getByRole("button", { name: "#project/alpha, 1 document" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse #project" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Collapse #project" }));
    expect(screen.queryByRole("button", { name: /^#project\/alpha/ })).toBeNull();
  });

  it("selects a tag as the filter and toggles it off again", async () => {
    seed();
    const user = userEvent.setup();
    render(() => <SidebarTags />);
    const home = screen.getByRole("button", { name: "#home, 3 documents" });
    await user.click(home);
    expect(tagFilter()).toBe("home");
    expect(home).toHaveAttribute("aria-pressed", "true");
    expect(home).toHaveAttribute("data-active", "true");
    await user.click(home);
    expect(tagFilter()).toBeNull();
    expect(home).toHaveAttribute("aria-pressed", "false");
  });

  it("reveals the selected nested tag", () => {
    seed();
    render(() => <SidebarTags />);
    flush(() => setTagFilter("project/beta"));
    expect(screen.getByRole("button", { name: "#project/beta, 1 document" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("collapses the whole group and remembers it", async () => {
    seed();
    const user = userEvent.setup();
    render(() => <SidebarTags />);
    const heading = screen.getByRole("button", { name: "Tags" });
    expect(heading).toHaveAttribute("aria-expanded", "true");
    await user.click(heading);
    expect(tagsCollapsed()).toBe(true);
    expect(screen.queryByRole("list", { name: "Tags" })).toBeNull();
    expect(heading).toHaveTextContent("Tags(2)");
    flush(() => setTagsCollapsed(false));
    expect(tagList()).toBeInTheDocument();
  });

  it("follows the index as documents change", () => {
    seed();
    render(() => <SidebarTags />);
    flush(() => indexTags([{ id: "a", text: "#fresh" }]));
    expect(screen.getByRole("button", { name: "#fresh, 1 document" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^#home/ })).toBeNull();
  });
});

describe("TagFilterChip", () => {
  it("stays hidden without a filter", () => {
    render(() => <TagFilterChip />);
    expect(screen.queryByRole("group", { name: "Tag filter" })).toBeNull();
  });

  it("shows the filter with its display casing and clears it", async () => {
    seed();
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(() => <TagFilterChip onClear={onClear} />);
    flush(() => setTagFilter("HOME"));
    const chip = screen.getByRole("group", { name: "Tag filter" });
    expect(chip).toHaveTextContent("home");
    await user.click(within(chip).getByRole("button", { name: "Clear tag filter #home" }));
    expect(tagFilter()).toBeNull();
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByRole("group", { name: "Tag filter" })).toBeNull();
  });
});

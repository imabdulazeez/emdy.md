import { render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import ImportInput from "./ImportInput";

describe("ImportInput", () => {
  it("renders a hidden file input that accepts Markdown files, zips, and JSON exports", () => {
    let input: HTMLInputElement | undefined;
    render(() => <ImportInput ref={(el) => (input = el)} />);
    const field = screen.getByLabelText("Import documents file");
    expect(field).toBe(input);
    expect(field).toHaveAttribute("type", "file");
    expect(field).toHaveAttribute(
      "accept",
      ".json,application/json,.md,.markdown,text/markdown,.zip,application/zip",
    );
    expect(field).toHaveAttribute("multiple");
    expect(field).toHaveClass("hidden");
    expect(field).toHaveAttribute("tabindex", "-1");
  });

  it("hands the chosen file to the importer and clears the selection", async () => {
    const user = userEvent.setup();
    const onImport = vi.fn(async () => undefined);
    render(() => <ImportInput onImport={onImport} />);
    const field = screen.getByLabelText<HTMLInputElement>("Import documents file");
    const file = new File(["{}"], "emdy.json", { type: "application/json" });
    await user.upload(field, file);
    expect(onImport).toHaveBeenCalledWith([file]);
    expect(field.value).toBe("");
    await user.upload(field, file);
    expect(onImport).toHaveBeenCalledTimes(2);
  });

  it("hands every chosen file to the importer at once", async () => {
    const user = userEvent.setup();
    const onImport = vi.fn(async () => undefined);
    render(() => <ImportInput onImport={onImport} />);
    const field = screen.getByLabelText<HTMLInputElement>("Import documents file");
    const first = new File(["# One"], "One.md", { type: "text/markdown" });
    const second = new File(["# Two"], "Two.markdown", { type: "text/markdown" });
    await user.upload(field, [first, second]);
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport).toHaveBeenCalledWith([first, second]);
  });
});

import { IMPORT_ACCEPT } from "~/lib/storage/markdown-files";
import { importLibraryFiles } from "~/state/library";

export interface ImportInputProps {
  ref?: (input: HTMLInputElement) => void;
  onImport?: (files: File[]) => Promise<void>;
}

export default function ImportInput(props: ImportInputProps) {
  return (
    <input
      ref={(el) => props.ref?.(el)}
      type="file"
      accept={IMPORT_ACCEPT}
      multiple
      class="hidden"
      tabindex={-1}
      aria-label="Import documents file"
      data-testid="import-input"
      onChange={(event) => {
        const input = event.currentTarget;
        const files = Array.from(input.files ?? []);
        input.value = "";
        if (files.length > 0) void (props.onImport ?? importLibraryFiles)(files);
      }}
    />
  );
}

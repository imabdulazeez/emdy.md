declare module "markdown-it-task-lists" {
  import type { MarkdownIt } from "markdown-it";
  interface TaskListsOptions {
    enabled?: boolean;
    label?: boolean;
    labelAfter?: boolean;
  }
  const taskLists: (md: MarkdownIt, options?: TaskListsOptions) => void;
  export default taskLists;
}

declare module "markdown-it-footnote" {
  import type { MarkdownIt } from "markdown-it";
  const footnote: (md: MarkdownIt) => void;
  export default footnote;
}

interface FileSystemFileHandle {
  move?(name: string): Promise<void>;
}

declare module "virtual:lucide-groups" {
  type LucideNode = import("~/lib/lucide-registry").LucideNode;
  const groups: Record<string, () => Promise<{ default: Record<string, LucideNode> }>>;
  export default groups;
}

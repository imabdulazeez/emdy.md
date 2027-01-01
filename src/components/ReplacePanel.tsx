import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { trapTabKey } from "~/lib/focus-trap";
import {
  compileFind,
  expandReplacement,
  planReplacement,
  scanDocuments,
  shiftRange,
  type DocumentMatches,
  type FindMatch,
} from "~/lib/replace";
import { excerptAround } from "~/lib/search";
import { documents } from "~/state/document";
import {
  documentSource,
  lastReplacement,
  plural,
  replaceInDocuments,
  replacementSummary,
  undoLastReplacement,
  type ReplacedDocument,
} from "~/state/replace";
import { Icon } from "./icons";

export const SHOWN_MATCHES = 200;

export interface ReplacePanelProps {
  initialFind?: string;
  returnFocus?: HTMLElement | null;
  onClose(): void;
}

const fieldClass =
  "h-8 w-full min-w-0 rounded-[10px] bg-surface-raised px-3 text-[12.5px] text-text outline-none placeholder:text-text-faint focus-visible:ring-2 focus-visible:ring-accent aria-invalid:ring-2 aria-invalid:ring-danger";

const rangeKey = (id: string, from: number, to: number) => `${id}:${from}:${to}`;
const matchKey = (id: string, match: FindMatch) => rangeKey(id, match.from, match.to);

function remapExcluded(
  excluded: ReadonlySet<string>,
  replaced: readonly ReplacedDocument[],
): Set<string> {
  const edits = new Map(replaced.map((doc) => [doc.id, doc.edits]));
  const next = new Set<string>();
  for (const key of excluded) {
    const [to, from, ...rest] = key.split(":").reverse();
    const id = rest.reverse().join(":");
    const docEdits = edits.get(id);
    if (!docEdits) {
      next.add(key);
      continue;
    }
    const [start, end] = shiftRange(Number(from), Number(to), docEdits);
    next.add(rangeKey(id, start, end));
  }
  return next;
}

export default function ReplacePanel(props: ReplacePanelProps) {
  let dialog: HTMLDivElement | undefined;
  let findInput: HTMLInputElement | undefined;
  const uid = createUniqueId();
  const titleId = `replace-title-${uid}`;
  const errorId = `replace-error-${uid}`;
  const [find, setFind] = createSignal(untrack(() => props.initialFind ?? ""));
  const [replacement, setReplacement] = createSignal("");
  const [matchCase, setMatchCase] = createSignal(false);
  const [wholeWord, setWholeWord] = createSignal(false);
  const [regex, setRegex] = createSignal(false);
  const [results, setResults] = createSignal<DocumentMatches[]>([]);
  const [scanning, setScanning] = createSignal(false);
  const [excluded, setExcluded] = createSignal<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = createSignal(SHOWN_MATCHES);
  const [confirming, setConfirming] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [generation, setGeneration] = createSignal(0);

  const pattern = createMemo(() =>
    compileFind({ find: find(), matchCase: matchCase(), wholeWord: wholeWord(), regex: regex() }),
  );
  const error = () => {
    const current = pattern();
    return current && !current.ok ? current.error : null;
  };
  const regexMode = () => {
    const current = pattern();
    return current?.ok === true && current.regex;
  };

  createEffect(
    () => ({ current: pattern(), docs: documents(), run: generation() }),
    ({ current, docs }, previous) => {
      if (previous && previous.current !== current) setExcluded(new Set<string>());
      setConfirming(false);
      setLimit(SHOWN_MATCHES);
      if (!current?.ok) {
        setResults([]);
        setScanning(false);
        return;
      }
      const items = docs.map((doc) => ({
        id: doc.id,
        title: doc.title,
        text: documentSource(doc.id) ?? doc.text,
      }));
      let found: DocumentMatches[] = [];
      setScanning(true);
      return scanDocuments(items, current.regexp, (chunk, done) => {
        found = [...found, ...chunk];
        if (chunk.length > 0 || done) setResults(found);
        if (done) setScanning(false);
      });
    },
  );

  const totals = createMemo(() => {
    const skip = excluded();
    let matches = 0;
    let included = 0;
    let documentsIncluded = 0;
    for (const doc of results()) {
      matches += doc.matches.length;
      const count = doc.matches.filter((match) => !skip.has(matchKey(doc.id, match))).length;
      included += count;
      if (count > 0) documentsIncluded++;
    }
    return { matches, included, documents: results().length, documentsIncluded };
  });

  const groups = createMemo(() => {
    let budget = limit();
    const shown: { doc: DocumentMatches; matches: { match: FindMatch; index: number }[] }[] = [];
    for (const doc of results()) {
      if (budget <= 0) break;
      const matches = doc.matches.slice(0, budget).map((match, index) => ({ match, index }));
      budget -= matches.length;
      shown.push({ doc, matches });
    }
    return shown;
  });

  const hidden = () => Math.max(0, totals().matches - limit());

  const includedIn = (doc: DocumentMatches) => {
    const skip = excluded();
    return doc.matches.filter((match) => !skip.has(matchKey(doc.id, match))).length;
  };

  const setIncluded = (key: string, include: boolean) => {
    setExcluded((current) => {
      const next = new Set(current);
      if (include) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const status = () => {
    if (error() || !pattern()) return "";
    if (scanning()) return "Searching…";
    const { matches, documents: count, included } = totals();
    if (matches === 0) return "No matches";
    const summary = replacementSummary(matches, count);
    return included === matches ? summary : `${summary}, ${included} selected`;
  };

  const replace = (docs: readonly DocumentMatches[]) => {
    setConfirming(false);
    const skip = excluded();
    const template = replacement();
    const isRegex = regexMode();
    const outcome = replaceInDocuments(
      docs.map((doc) => ({
        id: doc.id,
        expected: doc.text,
        edits: planReplacement(
          doc.text,
          doc.matches,
          template,
          isRegex,
          (index) => !skip.has(matchKey(doc.id, doc.matches[index])),
        ).edits,
      })),
    );
    if (!outcome.ok) {
      setMessage(
        `${plural(outcome.changed.length, "document")} changed since the search, so nothing was replaced. Review the refreshed results and try again.`,
      );
    } else {
      const { matches, documents: done } = outcome.replacement;
      setMessage(
        matches === 0
          ? "Nothing selected to replace."
          : `Replaced ${replacementSummary(matches, done.length)}.`,
      );
      setExcluded((current) => remapExcluded(current, done));
    }
    setGeneration((value) => value + 1);
  };

  const undo = () => {
    const outcome = undoLastReplacement();
    if (!outcome) return;
    const left = outcome.kept + outcome.missing;
    setMessage(
      left > 0
        ? `Restored ${plural(outcome.restored, "match", "matches")}; ${plural(left, "change")} edited or deleted since stayed as they are.`
        : `Restored ${plural(outcome.restored, "match", "matches")}.`,
    );
    setGeneration((value) => value + 1);
  };

  const close = () => {
    props.onClose();
    const target = props.returnFocus;
    if (target?.isConnected) queueMicrotask(() => target.focus());
  };

  onSettled(() => {
    findInput?.focus();
    findInput?.select();
  });

  createEffect(results, () => {
    queueMicrotask(() => {
      const active = document.activeElement;
      if (dialog?.isConnected && (!active || active === document.body)) findInput?.focus();
    });
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (confirming()) setConfirming(false);
      else close();
      return;
    }
    if (dialog) trapTabKey(event, dialog);
  };

  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (totals().included > 0 && !scanning()) setConfirming(true);
  };

  const option = (label: string, checked: () => boolean, set: (value: boolean) => void) => (
    <label class="flex items-center gap-1.5 text-text-muted">
      <input
        type="checkbox"
        class="size-3.5 accent-accent"
        checked={checked()}
        onChange={(event) => set(event.currentTarget.checked)}
      />
      {label}
    </label>
  );

  return (
    <div
      class="fixed inset-0 z-50 flex items-start justify-center bg-scrim p-4 pt-[8vh] backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={(el) => (dialog = el)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-owns-escape
        class="popover flex max-h-[84vh] w-full max-w-2xl min-w-0 flex-col rounded-[14px] text-[13px] text-text"
        onKeyDown={onKeyDown}
      >
        <div class="flex items-center justify-between px-5 pt-4 pb-2">
          <h2 id={titleId} class="text-[14px] font-bold">
            Replace in library
          </h2>
          <button
            type="button"
            class="icon-button"
            aria-label="Close"
            title="Close"
            onClick={close}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
        <form class="flex flex-col gap-2 px-5 pb-3" onSubmit={onSubmit}>
          <input
            ref={(el) => (findInput = el)}
            type="text"
            aria-label="Find"
            placeholder="Find"
            autocomplete="off"
            spellcheck={false}
            class={fieldClass}
            aria-invalid={error() ? "true" : undefined}
            aria-describedby={error() ? errorId : undefined}
            value={find()}
            onInput={(event) => {
              setFind(event.currentTarget.value);
              setMessage("");
            }}
          />
          <input
            type="text"
            aria-label="Replace with"
            placeholder="Replace with"
            autocomplete="off"
            spellcheck={false}
            class={fieldClass}
            value={replacement()}
            onInput={(event) => setReplacement(event.currentTarget.value)}
          />
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
            {option("Match case", matchCase, setMatchCase)}
            {option("Whole word", wholeWord, setWholeWord)}
            {option("Regular expression", regex, setRegex)}
          </div>
          <Show when={error()}>
            {(text) => (
              <p id={errorId} class="text-[12px] text-danger">
                Invalid regular expression: {text()}
              </p>
            )}
          </Show>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <p role="status" aria-live="polite" class="min-w-0 flex-1 text-[12px] text-text-muted">
              {status()}
            </p>
            <Show when={lastReplacement()}>
              <button type="button" class="button-quiet h-7 px-2.5 text-[12px]" onClick={undo}>
                Undo replace
              </button>
            </Show>
            <button
              type="submit"
              class="button-primary h-7 px-2.5 text-[12px]"
              disabled={totals().included === 0 || scanning() || confirming()}
            >
              Replace all…
            </button>
          </div>
          <Show when={confirming()}>
            <div
              role="group"
              aria-label="Confirm replace"
              class="flex flex-wrap items-center gap-2 rounded-[10px] bg-surface-raised py-1.5 pr-1.5 pl-3"
            >
              <span class="min-w-0 flex-1">
                Replace {replacementSummary(totals().included, totals().documentsIncluded)}?
              </span>
              <button
                ref={(el) => queueMicrotask(() => el.focus())}
                type="button"
                class="button-primary h-7 px-2.5 text-[12px]"
                onClick={() => replace(results())}
              >
                Replace
              </button>
              <button
                type="button"
                class="button-quiet h-7 px-2.5 text-[12px]"
                onClick={() => setConfirming(false)}
              >
                Cancel
              </button>
            </div>
          </Show>
          <Show when={message()}>
            <p role="status" class="text-[12px] text-text-muted" data-replace-message="">
              {message()}
            </p>
          </Show>
        </form>
        <Show when={groups().length > 0}>
          <ul
            aria-label="Matches"
            class="scrollbar-quiet flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-t border-border px-5 py-3"
          >
            <For each={groups()} keyed={(group) => group.doc.id}>
              {(group) => {
                const headingId = `replace-doc-${uid}-${group().doc.id}`;
                return (
                  <li data-replace-document={group().doc.id} class="flex flex-col gap-1">
                    <div class="flex items-center gap-2">
                      <h3 id={headingId} class="min-w-0 flex-1 truncate font-bold">
                        {group().doc.title}
                      </h3>
                      <span class="shrink-0 text-[12px] text-text-muted tabular-nums">
                        {includedIn(group().doc) === group().doc.matches.length
                          ? plural(group().doc.matches.length, "match", "matches")
                          : `${includedIn(group().doc)} of ${group().doc.matches.length}`}
                      </span>
                      <button
                        type="button"
                        class="button-quiet h-6 px-2 text-[12px]"
                        aria-label={`Replace in ${group().doc.title}`}
                        disabled={includedIn(group().doc) === 0 || scanning()}
                        onClick={() => replace([group().doc])}
                      >
                        Replace
                      </button>
                    </div>
                    <ul aria-labelledby={headingId} class="flex flex-col">
                      <For
                        each={group().matches}
                        keyed={(item) => matchKey(group().doc.id, item.match)}
                      >
                        {(item) => {
                          const key = () => matchKey(group().doc.id, item().match);
                          const excerpt = () =>
                            excerptAround(
                              group().doc.text,
                              item().match.from,
                              item().match.to - item().match.from,
                            );
                          const preview = () =>
                            expandReplacement(
                              replacement(),
                              item().match,
                              group().doc.text,
                              regexMode(),
                            );
                          return (
                            <li>
                              <label class="flex min-w-0 items-start gap-2 rounded-md px-1 py-0.5 hover:bg-hover">
                                <input
                                  type="checkbox"
                                  class="mt-0.5 size-3.5 shrink-0 accent-accent"
                                  aria-label={`Include match ${item().index + 1} in ${group().doc.title}`}
                                  checked={!excluded().has(key())}
                                  onChange={(event) =>
                                    setIncluded(key(), event.currentTarget.checked)
                                  }
                                />
                                <span
                                  data-replace-context=""
                                  class="min-w-0 flex-1 wrap-break-word text-[12px] text-text-muted"
                                >
                                  {excerpt().before}
                                  <del class="rounded-[3px] bg-selection text-text">
                                    {excerpt().match}
                                  </del>
                                  <Show when={preview()}>
                                    <ins class="font-bold text-text no-underline">{preview()}</ins>
                                  </Show>
                                  {excerpt().after}
                                </span>
                              </label>
                            </li>
                          );
                        }}
                      </For>
                    </ul>
                  </li>
                );
              }}
            </For>
            <Show when={hidden() > 0}>
              <li>
                <button
                  type="button"
                  class="button-quiet h-7 px-2.5 text-[12px]"
                  onClick={() => setLimit((value) => value + SHOWN_MATCHES)}
                >
                  Show more ({hidden()} not shown)
                </button>
              </li>
            </Show>
          </ul>
        </Show>
      </div>
    </div>
  );
}

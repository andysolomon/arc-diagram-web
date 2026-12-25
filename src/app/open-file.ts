import { Effect, Queue, Stream } from "effect";
import { Mount } from "effect/ui";

export type OpenedFile =
  | { readonly _tag: "Opened"; readonly name: string; readonly source: string }
  | { readonly _tag: "Unreadable"; readonly name: string };

const ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'", amp: "&" };

/** The Mermaid in a file: an exported SVG holds its source in a comment, a page in a panel of its own, and Markdown in a fence. */
export const mermaidIn = (name: string, text: string): string | undefined => {
  const kept = /<!--\s*arc-diagram-mermaid-source\n([\s\S]*?)\n-->/.exec(text)?.[1];
  // A comment can't hold two dashes in a row, so the exporter splits them
  if (kept !== undefined) return kept.replace(/-\\(?=-)/g, "-");
  const page = /<details class="arc-source-details"[\s\S]*?<code>([\s\S]*?)<\/code>/.exec(text)?.[1];
  if (page !== undefined) return page.replace(/&(lt|gt|quot|#39|#x27|amp);/g, (_, name: string) => ENTITIES[name] ?? "");
  if (/\.(?:md|mdx|markdown)$/i.test(name)) return /^```mermaid[^\n]*\n([\s\S]*?)^```/m.exec(text)?.[1]?.trimEnd();
  return /\.(?:mmd|mermaid|txt)$/i.test(name) && text.trim().length > 0 ? text : undefined;
};

/** Opens the diagram in a file dropped anywhere on the page. */
export const OpenDroppedFile = Mount.makeStream("OpenDroppedFile", {}, (host: HTMLElement) =>
  Stream.callback<OpenedFile>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const off = new AbortController();
        const listen = (name: "dragover" | "dragleave" | "drop", run: (e: DragEvent) => void) =>
          window.addEventListener(name, run, { signal: off.signal });
        const holdsFile = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true;
        listen("dragover", (e) => {
          if (!holdsFile(e)) return;
          e.preventDefault();
          host.classList.add("is-dropping");
        });
        listen("dragleave", (e) => {
          if (e.relatedTarget === null) host.classList.remove("is-dropping");
        });
        listen("drop", (e) => {
          host.classList.remove("is-dropping");
          const file = e.dataTransfer?.files[0];
          if (file === undefined) return;
          e.preventDefault();
          const { name } = file;
          void file.text().then((text) => {
            const source = mermaidIn(name, text);
            Queue.offerUnsafe(queue, source === undefined ? { _tag: "Unreadable", name } : { _tag: "Opened", name, source });
          });
        });
        return off;
      }),
      (off) => Effect.sync(() => off.abort()),
    ),
  ),
);

"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { MDXEditor, type MDXEditorMethods } from "@mdxeditor/editor";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import { rehypeSanitizeAllowlist } from "@/lib/rehype-sanitize-allowlist";
import { Check, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AIMarkdownEditorToolbar, type AIMode } from "@/components/ai-markdown-editor-toolbar";
import { EditorPhotoProvider } from "@/components/editor-photo-controls";
import { markdownImageUploadHandler } from "@/components/work-notes-editor-config";
import { appendDraft, dropBlankPromptLines, fetchWorkOrderDrafts, type WorkOrderDraft, type WorkOrderEditorSection } from "@/lib/work-order-drafts";
import { cn } from "@/lib/utils";

type AIMarkdownEditorProps = {
  markdown: string;
  onChange: (value: string) => void;
  onGenerate?: (prompt: string) => Promise<string>;
  onDirectGenerate?: () => Promise<string>;
  replaceOnGenerate?: boolean;
  section?: WorkOrderEditorSection;
  isNewJob?: boolean;
  contentEditableClassName?: string;
  plugins?: ComponentProps<typeof MDXEditor>["plugins"];
  className?: string;
};

export const GRAMMAR_PROMPT = "Proofread and improve grammar/clarity of the current markdown. Fix grammar, spelling and formatting only. Keep all facts and meaning; do not add work or information. Keep the existing markdown formatting, including headings, bold and lists. Remove blank unanswered prompt lines (numbered lines that end with a colon and have no answer). Remove unanswered heading or bold questions (followed by nothing, an empty bullet, or only the word Answer); keep answered ones with their heading or bold formatting and their answer on the next line. Return the full corrected markdown only.";

function prependMarkdown(generated: string, existing: string) {
  const top = generated.trim();
  const bottom = existing.trim();
  if (!top) return existing;
  if (!bottom) return top;
  return `${top}\n\n${bottom}`;
}

export function AIMarkdownEditor({ markdown, onChange, onGenerate, onDirectGenerate, replaceOnGenerate = false, section, isNewJob = false, contentEditableClassName, plugins, className }: AIMarkdownEditorProps) {
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<MDXEditorMethods | null>(null);
  const currentMarkdownRef = useRef(markdown);
  const requestRef = useRef(0);
  const [toolbarElement, setToolbarElement] = useState<HTMLElement | null>(null);
  const [prompt, setPrompt] = useState("");
  const [preview, setPreview] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [empty, setEmpty] = useState(false);
  const [draftUndo, setDraftUndo] = useState<{ markdown: string } | null>(null);
  const [mode, setMode] = useState<AIMode>("prompt");
  const canGenerate = Boolean(onGenerate || onDirectGenerate);
  const trimmedPrompt = prompt.trim();

  useEffect(() => {
    if (markdown === currentMarkdownRef.current) return;
    currentMarkdownRef.current = markdown;
    editorRef.current?.setMarkdown(markdown);
  }, [markdown]);

  useLayoutEffect(() => {
    setToolbarElement(editorContainerRef.current?.querySelector<HTMLElement>(".mdxeditor-toolbar") ?? null);
  }, [plugins]);

  useEffect(() => () => { requestRef.current += 1; }, []);

  useEffect(() => {
    if (!draftUndo) return;
    const timeout = window.setTimeout(() => setDraftUndo(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [draftUndo]);

  const handleChange = (value: string, initialMarkdownNormalize = false) => {
    // Import normalization is not a user edit (and must not mark intake as touched).
    if (initialMarkdownNormalize) return;
    currentMarkdownRef.current = value;
    onChange(value);
  };

  const setMarkdown = (value: string) => {
    // Update in place so Lexical keeps its undo history. Emit the exact string,
    // including whitespace, after the editor has imported the markdown.
    editorRef.current?.setMarkdown(value);
    handleChange(value);
  };

  const generate = async (nextMode: AIMode, previousOutput = "") => {
    if (loading) return;
    if (nextMode === "prompt" && (!onGenerate || !trimmedPrompt)) return;
    if (nextMode === "direct" && (!onDirectGenerate || isNewJob)) return;
    if (nextMode === "grammar" && !onGenerate) return;
    setMode(nextMode);
    setOpen(true);
    setError("");
    setEmpty(false);
    if (nextMode === "grammar" && !currentMarkdownRef.current.trim()) {
      setPreview("");
      setEmpty(true);
      return;
    }
    setLoading(true);
    const request = ++requestRef.current;
    try {
      const nextPrompt = nextMode === "grammar" ? GRAMMAR_PROMPT : previousOutput.trim()
        ? `Refine the previous output using this instruction:\n${trimmedPrompt}\n\nPrevious output:\n${previousOutput.trim()}`
        : trimmedPrompt;
      const result = nextMode === "direct" ? await onDirectGenerate!() : await onGenerate!(nextPrompt);
      // Grammar check also drops unanswered New Job checklist questions (matched against the stored checklist).
      const checklist = nextMode === "grammar" ? (await fetchWorkOrderDrafts()).find((draft) => draft.section === "new_job_default")?.body ?? "" : "";
      if (request === requestRef.current) setPreview((nextMode === "grammar" ? dropBlankPromptLines(result, checklist) : result).trim());
    } catch (err) {
      if (request === requestRef.current) setError(err instanceof Error ? err.message : "Failed to generate text");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  const openAI = (nextMode: AIMode) => {
    setPreview("");
    setError("");
    setEmpty(false);
    setMode(nextMode);
    setOpen(true);
    if (nextMode !== "prompt") void generate(nextMode);
  };

  const close = () => {
    requestRef.current += 1;
    setLoading(false);
    setOpen(false);
    setPreview("");
    setError("");
  };

  const accept = () => {
    if (!preview.trim()) return;
    const value = mode === "grammar" || (mode === "prompt" && replaceOnGenerate) ? preview.trim() : prependMarkdown(preview, currentMarkdownRef.current);
    setMarkdown(value);
    setDraftUndo(null);
    setPrompt("");
    close();
  };

  const insertDraft = (draft: WorkOrderDraft) => {
    const before = currentMarkdownRef.current;
    setMarkdown(appendDraft(before, draft.body));
    setDraftUndo({ markdown: before });
  };

  const title = mode === "grammar" ? "Grammar check & Reformat" : mode === "direct" ? "Quick generate by history" : "Custom input";

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <EditorPhotoProvider upload={markdownImageUploadHandler}>
        <div ref={editorContainerRef} className="ai-markdown-editor min-w-0 rounded-md border border-input bg-white p-2">
          {(canGenerate || section) && toolbarElement && createPortal(
            <AIMarkdownEditorToolbar containerRef={editorContainerRef} markdown={markdown} section={section} isNewJob={isNewJob}
              canProofread={Boolean(onGenerate)} canUseHistory={Boolean(onDirectGenerate)} loading={loading} onAI={openAI} onDraft={insertDraft} />,
            toolbarElement
          )}
          <MDXEditor ref={editorRef} markdown={markdown} contentEditableClassName={contentEditableClassName} onChange={handleChange} plugins={plugins} />
        </div>
      </EditorPhotoProvider>

      {draftUndo && <div role="status" className="flex w-fit items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-sm text-emerald-800">
        Draft inserted · <Button type="button" variant="ghost" className="h-11 px-2 lg:h-8" onClick={() => { setMarkdown(draftUndo.markdown); setDraftUndo(null); }}>Undo</Button>
      </div>}

      {open && canGenerate && (
        <div className="rounded-md border border-border bg-white p-3 shadow-sm">
          <div className="mb-2 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <h4 className="flex-1 text-sm font-medium">{title}</h4>
            <Button type="button" variant="ghost" size="sm" className="h-11 w-11 p-0 lg:h-8 lg:w-8" onClick={close} aria-label="Close AI preview"><X className="h-4 w-4" aria-hidden="true" /></Button>
          </div>
          {mode === "prompt" && <div className="flex flex-wrap items-start gap-2">
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={preview ? 2 : 1}
              placeholder="What should AI fix or improve?" aria-label="What should AI fix or improve?"
              className="min-h-11 min-w-0 flex-[1_1_200px] resize-y rounded-md border border-input bg-muted/40 px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-primary lg:text-sm" />
            <Button type="button" className="h-11 lg:h-9" variant={preview ? "outline" : "default"} onClick={() => void generate("prompt", preview)} disabled={loading || !trimmedPrompt}>
              {preview ? "Refine" : "Create"}
            </Button>
          </div>}
          {loading && <p role="status" className="py-2 text-sm text-muted-foreground">Creating...</p>}
          {empty && <p className="py-2 text-sm text-muted-foreground">This box is empty. Type something first, or use Draft ▾.</p>}
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          {preview && <div className="mt-3 rounded-md border border-border p-3">
            <div className="prose prose-sm max-w-none break-words text-sm leading-6">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSanitizeAllowlist]}>{preview}</ReactMarkdown>
            </div>
          </div>}
          <div className="mt-2 flex flex-wrap gap-2">
            {error && <Button type="button" className="h-11 lg:h-9" variant="outline" disabled={loading} onClick={() => void generate(mode, preview)}>Try again</Button>}
            {preview && <Button type="button" className="h-11 lg:h-9" onClick={accept} disabled={loading}><Check className="mr-2 h-4 w-4" aria-hidden="true" />{mode === "grammar" || (mode === "prompt" && replaceOnGenerate) ? "Replace" : "Insert"}</Button>}
            <Button type="button" className="h-11 lg:h-9" variant="ghost" onClick={close}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

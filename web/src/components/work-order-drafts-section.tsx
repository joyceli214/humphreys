import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { MDXEditor } from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";
import { apiClient } from "@/lib/api/client";
import { MarkdownContent } from "@/components/markdown-card";
import { workNotesEditorContentClassName, workOrderDraftEditorPlugins, workOrderDraftMarkdownOptions } from "@/components/work-notes-editor-config";
import {
  WORK_ORDER_DRAFT_LABELS,
  WORK_ORDER_DRAFT_SECTIONS,
  invalidateWorkOrderDrafts,
  tidyEditorMarkdown,
  type WorkOrderDraft,
  type WorkOrderDraftInput,
  type WorkOrderDraftSection
} from "@/lib/work-order-drafts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle
} from "@/components/ui/alert-dialog";

const controlClass = "h-11 lg:h-9";
const tabId = (section: WorkOrderDraftSection) => `work-order-drafts-tab-${section}`;
const panelId = (section: WorkOrderDraftSection) => `work-order-drafts-panel-${section}`;
const emptyForm: WorkOrderDraftInput = { section: "repair_log", title: "", hint: "", body: "" };

type DraftBodyEditorProps = {
  markdown: string;
  onChange: (value: string) => void;
  labelId: string;
  errorId?: string;
};

/**
 * The job formatting editor for a draft Body. The stored body is only replaced
 * on a real edit, so opening and saving a draft never rewrites its markdown.
 */
function DraftBodyEditor({ markdown, onChange, labelId, errorId }: DraftBodyEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    // MDXEditor has no props for the content-editable's ARIA wiring.
    const editable = containerRef.current?.querySelector<HTMLElement>("[contenteditable]");
    if (!editable) return;
    editable.setAttribute("role", "textbox");
    editable.setAttribute("aria-multiline", "true");
    editable.setAttribute("aria-required", "true");
    editable.setAttribute("aria-labelledby", labelId);
    if (errorId) {
      editable.setAttribute("aria-invalid", "true");
      editable.setAttribute("aria-describedby", errorId);
    } else {
      editable.setAttribute("aria-invalid", "false");
      editable.removeAttribute("aria-describedby");
    }
  });
  return (
    <div ref={containerRef} className={`work-order-draft-editor min-w-0 rounded-md border bg-white p-2 focus-within:ring-2 focus-within:ring-primary ${errorId ? "border-destructive" : "border-input"}`}>
      <MDXEditor markdown={markdown} plugins={workOrderDraftEditorPlugins} toMarkdownOptions={workOrderDraftMarkdownOptions}
        contentEditableClassName={workNotesEditorContentClassName}
        onChange={(value, initialMarkdownNormalize) => { if (!initialMarkdownNormalize) onChange(tidyEditorMarkdown(value)); }} />
    </div>
  );
}

export function WorkOrderDraftsSection() {
  const [items, setItems] = useState<WorkOrderDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WorkOrderDraft | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState<Partial<Record<keyof WorkOrderDraftInput | "request", string>>>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<WorkOrderDraft | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [selected, setSelected] = useState<WorkOrderDraftSection>(WORK_ORDER_DRAFT_SECTIONS[0]);
  const tabRefs = useRef<Partial<Record<WorkOrderDraftSection, HTMLButtonElement | null>>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems((await apiClient.listWorkOrderDrafts()).items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load work order drafts");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openForm = (section: WorkOrderDraftSection, draft: WorkOrderDraft | null = null) => {
    setEditing(draft);
    setForm(draft ? { section: draft.section, title: draft.title, hint: draft.hint, body: draft.body } : { ...emptyForm, section });
    setErrors({});
    setFormOpen(true);
  };

  const save = async () => {
    const payload = { ...form, title: form.title.trim(), hint: form.hint?.trim() ?? "" };
    const nextErrors: typeof errors = {};
    if (!payload.title) nextErrors.title = "Title is required.";
    else if (Array.from(payload.title).length > 120) nextErrors.title = "Title must be at most 120 characters.";
    if (Array.from(payload.hint).length > 200) nextErrors.hint = "Short hint must be at most 200 characters.";
    if (!payload.body.trim()) nextErrors.body = "Body is required.";
    else if (Array.from(payload.body).length > 10000) nextErrors.body = "Body must be at most 10000 characters.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      if (editing) await apiClient.updateWorkOrderDraft(editing.id, payload);
      else await apiClient.createWorkOrderDraft(payload);
      invalidateWorkOrderDrafts();
      setFormOpen(false);
      await load();
    } catch (err) {
      setErrors({ request: err instanceof Error ? err.message : "Failed to save draft" });
    } finally {
      setSaving(false);
    }
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = WORK_ORDER_DRAFT_SECTIONS.indexOf(selected);
    const last = WORK_ORDER_DRAFT_SECTIONS.length - 1;
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const section = WORK_ORDER_DRAFT_SECTIONS[next];
    setSelected(section);
    tabRefs.current[section]?.focus();
  };

  const remove = async () => {
    if (!deleting) return;
    setSaving(true);
    setDeleteError("");
    try {
      await apiClient.deleteWorkOrderDraft(deleting.id);
      invalidateWorkOrderDrafts();
      setDeleting(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete draft");
    } finally {
      setSaving(false);
    }
  };

  const drafts = items.filter((draft) => draft.section === selected).sort((a, b) => a.sort_order - b.sort_order);

  return (
    <div className="min-w-0 space-y-4">
      <div role="tablist" aria-label="Draft sections" className="flex flex-wrap gap-2">
        {WORK_ORDER_DRAFT_SECTIONS.map((section) => {
          const active = section === selected;
          return <button key={section} ref={(el) => { tabRefs.current[section] = el; }} type="button" role="tab"
            id={tabId(section)} aria-selected={active} aria-controls={panelId(section)} tabIndex={active ? 0 : -1}
            onClick={() => setSelected(section)} onKeyDown={onTabKeyDown}
            className={`h-11 rounded-md border px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary lg:h-9 ${
              active ? "border-transparent bg-accent text-accent-foreground" : "border-border bg-white hover:bg-muted"}`}>
            {WORK_ORDER_DRAFT_LABELS[section]}
          </button>;
        })}
      </div>
      <section role="tabpanel" id={panelId(selected)} aria-labelledby={tabId(selected)} tabIndex={0}
        className="min-w-0 space-y-3 rounded-lg border border-border bg-white p-4 outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{WORK_ORDER_DRAFT_LABELS[selected]}</h2>
          <Button type="button" variant="outline" className={controlClass} onClick={() => openForm(selected)}>Add draft</Button>
        </div>
        {loading && <p role="status" className="text-sm text-muted-foreground">Loading work order drafts...</p>}
        {error && <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error}</p><Button type="button" variant="outline" className={controlClass} onClick={() => void load()}>Retry</Button>
        </div>}
        {!loading && !error && drafts.length === 0 && <p className="text-sm text-muted-foreground">No drafts in this group.</p>}
        {!loading && !error && drafts.map((draft) => <article key={draft.id} className="min-w-0 space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 break-words">
              <h3 className="text-sm font-semibold">{draft.title}</h3>
              {draft.hint && <p className="text-sm text-muted-foreground">{draft.hint}</p>}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" className={controlClass} onClick={() => openForm(draft.section, draft)}>Edit</Button>
              <Button type="button" variant="outline" className={controlClass} onClick={() => { setDeleting(draft); setDeleteError(""); }}>Delete</Button>
            </div>
          </div>
          <div className="max-h-60 overflow-y-auto break-words rounded-md bg-muted/40 p-3 text-sm"><MarkdownContent value={draft.body} /></div>
        </article>)}
      </section>
      <Dialog open={formOpen} onOpenChange={(open) => { if (!saving) setFormOpen(open); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle className="text-lg font-semibold">{editing ? "Edit draft" : "Add draft"}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">Save a draft for the work order editor menu.</DialogDescription>
          <form noValidate className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <div>
              <label htmlFor="draft-section" className="mb-1 block text-sm">Section</label>
              <select id="draft-section" value={form.section} onChange={(event) => setForm({ ...form, section: event.target.value as WorkOrderDraftSection })}
                className="h-11 w-full rounded-md border border-input bg-white px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-primary lg:h-9 lg:text-sm">
                {WORK_ORDER_DRAFT_SECTIONS.map((section) => <option key={section} value={section}>{WORK_ORDER_DRAFT_LABELS[section]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="draft-title" className="mb-1 block text-sm">Title</label>
              <Input id="draft-title" required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })}
                aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? "draft-title-error" : undefined} className={controlClass} />
              {errors.title && <p id="draft-title-error" className="mt-1 text-sm text-destructive">{errors.title}</p>}
            </div>
            <div>
              <label htmlFor="draft-hint" className="mb-1 block text-sm">Short hint (optional)</label>
              <Input id="draft-hint" value={form.hint ?? ""} onChange={(event) => setForm({ ...form, hint: event.target.value })}
                aria-invalid={Boolean(errors.hint)} aria-describedby={errors.hint ? "draft-hint-error" : undefined} className={controlClass} />
              {errors.hint && <p id="draft-hint-error" className="mt-1 text-sm text-destructive">{errors.hint}</p>}
            </div>
            <div>
              <label id="draft-body-label" className="mb-1 block text-sm"
                onClick={(event) => event.currentTarget.parentElement?.querySelector<HTMLElement>("[contenteditable]")?.focus()}>Body</label>
              <DraftBodyEditor key={editing?.id ?? "new"} markdown={form.body} labelId="draft-body-label"
                errorId={errors.body ? "draft-body-error" : undefined} onChange={(body) => setForm((previous) => ({ ...previous, body }))} />
              {errors.body && <p id="draft-body-error" className="mt-1 text-sm text-destructive">{errors.body}</p>}
            </div>
            {errors.request && <p role="alert" className="text-sm text-destructive">{errors.request}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" className={controlClass} disabled={saving} onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" className={controlClass} disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !saving) setDeleting(null); }}>
        <AlertDialogContent className="z-[60]">
          <AlertDialogTitle className="text-lg font-semibold">Delete draft?</AlertDialogTitle>
          <AlertDialogDescription className="mt-2 break-words text-sm text-muted-foreground">Delete “{deleting?.title}”?</AlertDialogDescription>
          {deleteError && <p role="alert" className="mt-2 text-sm text-destructive">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel className={controlClass} disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction className={controlClass} disabled={saving} onClick={(event) => { event.preventDefault(); void remove(); }}>{saving ? "Deleting..." : "Delete"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

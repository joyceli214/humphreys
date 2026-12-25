import { useCallback, useEffect, useState } from "react";
import { apiClient } from "@/lib/api/client";
import {
  WORK_ORDER_DRAFT_LABELS,
  WORK_ORDER_DRAFT_SECTIONS,
  invalidateWorkOrderDrafts,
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
const emptyForm: WorkOrderDraftInput = { section: "repair_log", title: "", hint: "", body: "" };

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

  return (
    <section aria-labelledby="work-order-drafts-heading" className="min-w-0 space-y-4 border-t border-border pt-6">
      <div>
        <h2 id="work-order-drafts-heading" className="text-xl font-semibold">Work Order Drafts</h2>
        <p className="text-sm text-muted-foreground">Drafts shown in the Draft ▾ menu of work order editors.</p>
      </div>
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading work order drafts...</p>}
      {error && <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{error}</p><Button type="button" variant="outline" className={controlClass} onClick={() => void load()}>Retry</Button>
      </div>}
      {!loading && !error && WORK_ORDER_DRAFT_SECTIONS.map((section) => {
        const drafts = items.filter((draft) => draft.section === section).sort((a, b) => a.sort_order - b.sort_order);
        return <section key={section} aria-label={WORK_ORDER_DRAFT_LABELS[section]} className="min-w-0 space-y-3 rounded-lg border border-border bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{WORK_ORDER_DRAFT_LABELS[section]}</h3>
            <Button type="button" variant="outline" className={controlClass} onClick={() => openForm(section)}>Add draft</Button>
          </div>
          {drafts.length === 0 && <p className="text-sm text-muted-foreground">No drafts in this group.</p>}
          {drafts.map((draft) => <article key={draft.id} className="min-w-0 space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1 break-words">
                <h4 className="text-sm font-semibold">{draft.title}</h4>
                {draft.hint && <p className="text-sm text-muted-foreground">{draft.hint}</p>}
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" className={controlClass} onClick={() => openForm(section, draft)}>Edit</Button>
                <Button type="button" variant="outline" className={controlClass} onClick={() => { setDeleting(draft); setDeleteError(""); }}>Delete</Button>
              </div>
            </div>
            <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 text-sm">{draft.body}</p>
          </article>)}
        </section>;
      })}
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
              <label htmlFor="draft-body" className="mb-1 block text-sm">Body</label>
              <textarea id="draft-body" required rows={10} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })}
                aria-invalid={Boolean(errors.body)} aria-describedby={errors.body ? "draft-body-error" : undefined}
                className="min-h-44 w-full resize-y rounded-md border border-input px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-primary lg:text-sm" />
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
    </section>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "@/lib/api/client";
import type { EmailTemplate, EmailTemplateKey } from "@/lib/api/generated/types";
import {
  ALL_TEMPLATE_VARIABLES,
  DEFAULT_EMAIL_TEMPLATES,
  EDITOR_HINTS,
  EMAIL_TEMPLATE_GROUPS,
  JOB_CARDS_HINTS,
  JOB_CARDS_NOTES,
  TEMPLATE_VARIABLES_BY_KIND,
  emailTemplateKind,
  firstTemplateKey,
  isEmailTemplateKey,
  joinJobCards,
  splitJobCards,
  type EmailTemplateKind,
  type EmailTemplateVariable
} from "@/lib/email-templates";
import { useAlerts } from "@/lib/alerts/alert-context";
import { useAuth } from "@/lib/auth/auth-context";
import { EMAIL_DRAFT_FEATURES_ENABLED } from "@/lib/ai-tools/email-draft-features";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { WorkOrderDraftsSection } from "@/components/work-order-drafts-section";
import { MDXEditor, type DirectiveDescriptor, type MDXEditorMethods } from "@mdxeditor/editor";
import {
  BoldItalicUnderlineToggles,
  CreateLink,
  ListsToggle,
  UndoRedo,
  directivesPlugin,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  markdownShortcutPlugin,
  toolbarPlugin
} from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";

const emailVariableDirectiveDescriptor: DirectiveDescriptor = {
  name: "woVar",
  type: "textDirective",
  attributes: ["key"],
  hasChildren: false,
  testNode: (node) => node.type === "textDirective" && node.name === "woVar",
  Editor: ({ mdastNode }) => {
    const key = normalizeTemplateVariableKey(String(mdastNode.attributes?.key ?? ""));
    const variable = ALL_TEMPLATE_VARIABLES.find((entry) => templateVariableKey(entry.token) === key);
    return (
      <span className="mx-0.5 inline-flex select-none items-center rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800">
        {variable?.label ?? key}
      </span>
    );
  }
};

const emailBodyEditorPlugins = [
  directivesPlugin({ directiveDescriptors: [emailVariableDirectiveDescriptor] }),
  listsPlugin(),
  linkPlugin(),
  linkDialogPlugin(),
  markdownShortcutPlugin(),
  toolbarPlugin({
    toolbarContents: () => (
      <>
        <UndoRedo />
        <BoldItalicUnderlineToggles />
        <ListsToggle />
        <CreateLink />
      </>
    )
  })
];

const emailBodyEditorContentClassName =
  "px-3 py-2 text-sm leading-6 " +
  "[&_p]:mb-2 [&_p:last-child]:mb-0 " +
  "[&_strong]:font-semibold [&_em]:italic [&_u]:underline " +
  "[&_a]:text-primary [&_a]:underline " +
  "[&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6 " +
  "[&_li]:my-1";

/**
 * Supplier and Shop templates are only used by the email assistant, so they are
 * shown only while EMAIL_DRAFT_FEATURES_ENABLED is on. Read at call time.
 */
function isTemplateKindVisible(kind: EmailTemplateKind) {
  return EMAIL_DRAFT_FEATURES_ENABLED || kind === "customer";
}

/**
 * `?key=<template_key>` or `?kind=customer|supplier|shop` preselects a template.
 * Links to a hidden (Supplier / Shop) template fall back to the Customer default.
 */
export function initialTemplateKey(params: URLSearchParams): EmailTemplateKey {
  const key = params.get("key");
  if (isEmailTemplateKey(key) && isTemplateKindVisible(emailTemplateKind(DEFAULT_EMAIL_TEMPLATES[key]))) return key;
  const kind = params.get("kind");
  if (EMAIL_TEMPLATE_GROUPS.some((g) => g.kind === kind) && isTemplateKindVisible(kind as EmailTemplateKind)) {
    return firstTemplateKey(kind as EmailTemplateKind);
  }
  return "job_started";
}

export default function EmailTemplatesPage() {
  const alerts = useAlerts();
  const { hasPermission, user } = useAuth();
  const canManage = hasPermission("work_orders:update");
  const [searchParams] = useSearchParams();
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [selectedKey, setSelectedKey] = useState<EmailTemplateKey>(() => initialTemplateKey(searchParams));
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [testRecipient, setTestRecipient] = useState("");
  const testRecipientPrefilled = useRef(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [testDialogOpen, setTestDialogOpen] = useState(false);

  useEffect(() => {
    if (!canManage) {
      setLoading(false);
      return;
    }

    (async () => {
      setLoading(true);
      try {
        const res = await apiClient.listEmailTemplates();
        setTemplates(res.items);
      } catch (err) {
        alerts.error("Failed to load email templates", err instanceof Error ? err.message : "Request failed");
      } finally {
        setLoading(false);
      }
    })();
  }, [alerts, canManage]);

  useEffect(() => {
    if (!testRecipientPrefilled.current && user?.email) {
      testRecipientPrefilled.current = true;
      setTestRecipient(user.email);
    }
  }, [user?.email]);

  const selectedTemplate = useMemo(
    () => templates.find((template) => template.key === selectedKey) ?? null,
    [selectedKey, templates]
  );

  useEffect(() => {
    const fallback = DEFAULT_EMAIL_TEMPLATES[selectedKey];
    setSubject(selectedTemplate?.subject_template ?? fallback.subject_template);
    setBody(selectedTemplate?.body_template ?? fallback.body_template);
  }, [selectedKey, selectedTemplate]);

  const selectedKind = emailTemplateKind(selectedTemplate ?? DEFAULT_EMAIL_TEMPLATES[selectedKey]);
  const variables = TEMPLATE_VARIABLES_BY_KIND[selectedKind];
  const hasJobCards = selectedKind !== "customer";

  // Groups in the fixed order; only templates the API returned (so Save never hits an unknown key).
  const groups = useMemo(
    () =>
      EMAIL_TEMPLATE_GROUPS.filter((group) => isTemplateKindVisible(group.kind)).map((group) => ({
        ...group,
        items: templates
          .filter((t) => emailTemplateKind(t) === group.kind)
          .sort((a, b) => group.keys.indexOf(a.key) - group.keys.indexOf(b.key))
      })).filter((group) => group.items.length > 0),
    [templates]
  );

  const dirty = selectedTemplate ? subject !== selectedTemplate.subject_template || body !== selectedTemplate.body_template : false;

  const saveTemplate = async () => {
    const nextSubject = subject.trim();
    const nextBody = body.trim();
    if (!nextSubject) {
      alerts.error("Subject required", "Enter a subject template.");
      return;
    }
    if (!nextBody) {
      alerts.error("Message required", "Enter an email body template.");
      return;
    }

    setSaving(true);
    try {
      const saved = await apiClient.updateEmailTemplate(selectedKey, {
        subject_template: nextSubject,
        body_template: nextBody
      });
      setTemplates((prev) => prev.map((template) => (template.key === saved.key ? saved : template)));
      setSubject(saved.subject_template);
      setBody(saved.body_template);
      alerts.success("Email template saved");
    } catch (err) {
      alerts.error("Failed to save email template", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSaving(false);
    }
  };

  const resetToDefault = () => {
    const fallback = DEFAULT_EMAIL_TEMPLATES[selectedKey];
    setSubject(fallback.subject_template);
    setBody(fallback.body_template);
  };

  const sendTestEmail = async () => {
    const to = testRecipient.trim();
    const nextSubject = subject.trim();
    const nextBody = body.trim();
    if (!to) {
      alerts.error("Recipient required", "Enter an email address for the test email.");
      return;
    }
    if (!nextSubject) {
      alerts.error("Subject required", "Enter a subject template.");
      return;
    }
    if (!nextBody) {
      alerts.error("Message required", "Enter an email body template.");
      return;
    }

    setSendingTest(true);
    try {
      await apiClient.sendTestEmailTemplate({
        to,
        subject_template: nextSubject,
        body_template: nextBody
      });
      alerts.success("Test email sent", `Sent to ${to}`);
      setTestDialogOpen(false);
    } catch (err) {
      alerts.error("Failed to send test email", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSendingTest(false);
    }
  };

  if (!canManage) {
    return <p className="text-sm text-muted-foreground">You do not have permission to manage email templates.</p>;
  }

  return (
    <section className="space-y-4">
      <div>
        {/* The phone topbar already shows the title. */}
        <h1 className="text-2xl font-semibold max-[500px]:hidden">Email Templates</h1>
        <p className="text-sm text-muted-foreground">
          {EMAIL_DRAFT_FEATURES_ENABLED
            ? "Customize Customer, Supplier, and Shop emails. Fields you insert fill in from the job."
            : "Customize Customer emails. Fields you insert fill in from the job."}
        </p>
      </div>

      {loading && <p className="text-sm text-muted-foreground">Loading email templates...</p>}

      {!loading && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="rounded-lg border border-border bg-white p-3">
            <p id="email-templates-list-label" className="mb-2 text-sm font-medium text-muted-foreground">
              Templates
            </p>
            <nav aria-labelledby="email-templates-list-label" className="space-y-3">
              {groups.map((group) => (
                <div key={group.kind} role="group" aria-label={group.label} className="space-y-1">
                  <p aria-hidden className="px-3 pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </p>
                  {group.items.map((template) => (
                    <button
                      key={template.key}
                      type="button"
                      aria-current={selectedKey === template.key ? "true" : undefined}
                      onClick={() => setSelectedKey(template.key)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm ${
                        selectedKey === template.key ? "bg-accent text-accent-foreground" : "hover:bg-muted"
                      }`}
                    >
                      <span className="truncate">{template.label}</span>
                      {selectedKey === template.key && dirty && <Badge className="bg-amber-100 text-amber-800">Unsaved</Badge>}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </aside>

          <article className="rounded-lg border border-border bg-white p-4">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">{selectedTemplate?.label ?? DEFAULT_EMAIL_TEMPLATES[selectedKey].label}</h2>
                <p className="text-sm text-muted-foreground">{EDITOR_HINTS[selectedKind]}</p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 max-[500px]:w-full">
                <Button type="button" variant="outline" size="sm" onClick={() => setTestDialogOpen(true)} disabled={saving}>
                  Send Test Email
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={resetToDefault} disabled={saving}>
                  Reset Default
                </Button>
                <Button type="button" size="sm" className="max-[500px]:w-full" onClick={() => void saveTemplate()} disabled={saving}>
                  {saving ? "Saving..." : "Save"}
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm text-muted-foreground">Subject</label>
                <TemplateFieldEditor value={subject} onChange={setSubject} variables={variables} singleLine />
              </div>
              <div>
                <label className="mb-1 block text-sm text-muted-foreground">Message</label>
                {hasJobCards ? (
                  <JobCardsBodyEditor
                    key={selectedKey}
                    templateKey={selectedKey}
                    value={body}
                    onChange={setBody}
                    variables={variables}
                  />
                ) : (
                  <MarkdownTemplateFieldEditor key={selectedKey} value={body} onChange={setBody} variables={variables} />
                )}
                {JOB_CARDS_NOTES[selectedKey] && <p className="mt-2 text-sm text-muted-foreground">{JOB_CARDS_NOTES[selectedKey]}</p>}
              </div>
            </div>
          </article>

        </div>
      )}

      <WorkOrderDraftsSection />

      <Dialog open={testDialogOpen} onOpenChange={(open) => !sendingTest && setTestDialogOpen(open)}>
        <DialogContent>
          <DialogTitle className="text-lg font-semibold">Send Test Email</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Send the current subject and message using sample work order values.
          </DialogDescription>
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void sendTestEmail();
            }}
          >
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">To</label>
              <Input
                type="email"
                value={testRecipient}
                onChange={(event) => setTestRecipient(event.target.value)}
                placeholder="recipient@example.com"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTestDialogOpen(false)} disabled={sendingTest}>
                Cancel
              </Button>
              <Button type="submit" disabled={sendingTest}>
                {sendingTest ? "Sending..." : "Send Test Email"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/**
 * Supplier / Shop body: the words before and after a locked job-card slot are
 * edited separately, so the slot can't be deleted or typed into. Saved as
 * `before\n\n{{job_cards}}\n\nafter`.
 */
function JobCardsBodyEditor({
  templateKey,
  value,
  onChange,
  variables
}: {
  templateKey: EmailTemplateKey;
  value: string;
  onChange: (value: string) => void;
  variables: EmailTemplateVariable[];
}) {
  const [parts, setParts] = useState(() => splitJobCards(value));
  const emitted = useRef(joinJobCards(parts.before, parts.after));

  // Load / Reset Default / Save replace the body from outside.
  useEffect(() => {
    if (value === emitted.current) return;
    const next = splitJobCards(value);
    emitted.current = joinJobCards(next.before, next.after);
    setParts(next);
  }, [value]);

  const update = (patch: Partial<typeof parts>) => {
    const next = { ...parts, ...patch };
    setParts(next);
    emitted.current = joinJobCards(next.before, next.after);
    onChange(emitted.current);
  };

  return (
    <div className="space-y-2">
      <MarkdownTemplateFieldEditor
        value={parts.before}
        onChange={(before) => update({ before })}
        variables={variables}
        minHeightClassName="min-h-[140px]"
      />
      <div
        role="note"
        aria-label="Job cards slot"
        contentEditable={false}
        className="select-none rounded-md border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-3"
      >
        <p className="text-sm font-semibold text-slate-700">Job cards — added automatically from the jobs you pick</p>
        {JOB_CARDS_HINTS[templateKey] && <p className="text-xs text-muted-foreground">{JOB_CARDS_HINTS[templateKey]}</p>}
      </div>
      <MarkdownTemplateFieldEditor
        value={parts.after}
        onChange={(after) => update({ after })}
        variables={variables}
        minHeightClassName="min-h-[140px]"
      />
    </div>
  );
}

type TemplateFieldEditorProps = {
  value: string;
  onChange: (value: string) => void;
  variables: EmailTemplateVariable[];
  singleLine?: boolean;
  minHeightClassName?: string;
};

type TriggerState = {
  node: Text;
  start: number;
  end: number;
  query: string;
};

function MarkdownTemplateFieldEditor({
  value,
  onChange,
  variables,
  minHeightClassName = "min-h-[420px]"
}: {
  value: string;
  onChange: (value: string) => void;
  variables: EmailTemplateVariable[];
  minHeightClassName?: string;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<MDXEditorMethods | null>(null);
  const currentMarkdownRef = useRef(value);
  const [trigger, setTrigger] = useState<TriggerState | null>(null);
  const [dropdownPosition, setDropdownPosition] = useState<{ left: number; top: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const editorMarkdown = useMemo(() => templateTokensToDirectives(value, variables), [value, variables]);

  const filteredVariables = useMemo(() => {
    if (!trigger) return [];
    const query = trigger.query.trim().toLowerCase();
    const matches = variables.filter((variable) => {
      const key = templateVariableKey(variable.token).toLowerCase();
      return !query || variable.label.toLowerCase().includes(query) || key.includes(query);
    });
    return query ? matches.slice(0, 8) : matches;
  }, [trigger, variables]);

  useEffect(() => {
    if (value === currentMarkdownRef.current) return;
    currentMarkdownRef.current = value;
    editorRef.current?.setMarkdown(templateTokensToDirectives(value, variables));
    setTrigger(null);
  }, [value, variables]);

  useEffect(() => {
    setActiveIndex(0);
  }, [trigger?.query]);

  const syncTrigger = () => {
    window.setTimeout(() => {
      const editor = wrapperRef.current?.querySelector<HTMLElement>("[contenteditable='true']");
      if (!editor) return;
      const nextTrigger = findTemplateTrigger(editor);
      setTrigger(nextTrigger);
      setDropdownPosition(nextTrigger ? getTriggerDropdownPosition(wrapperRef.current, nextTrigger) : null);
    }, 0);
  };

  const handleChange = (markdown: string) => {
    const templateMarkdown = directiveMarkdownToTemplateTokens(markdown);
    currentMarkdownRef.current = templateMarkdown;
    onChange(templateMarkdown);
    syncTrigger();
  };

  const insertVariable = (variable: EmailTemplateVariable) => {
    const editor = wrapperRef.current?.querySelector<HTMLElement>("[contenteditable='true']");
    if (!editor || !trigger) return;

    const range = document.createRange();
    range.setStart(trigger.node, trigger.start);
    range.setEnd(trigger.node, trigger.end);
    range.deleteContents();
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    editorRef.current?.insertMarkdown(templateVariableDirective(variable));
    const nextValue = directiveMarkdownToTemplateTokens(editorRef.current?.getMarkdown() ?? "");
    currentMarkdownRef.current = nextValue;
    onChange(nextValue);
    setTrigger(null);
    editorRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!trigger || filteredVariables.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % filteredVariables.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + filteredVariables.length) % filteredVariables.length);
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      insertVariable(filteredVariables[activeIndex]);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setTrigger(null);
    }
  };

  return (
    <div className="relative" ref={wrapperRef} onKeyDown={handleKeyDown} onKeyUp={syncTrigger} onMouseUp={syncTrigger}>
      <div className="rounded-md border border-input bg-white p-2">
        <MDXEditor
          ref={editorRef}
          markdown={editorMarkdown}
          onChange={handleChange}
          plugins={emailBodyEditorPlugins}
          contentEditableClassName={`${minHeightClassName} ${emailBodyEditorContentClassName}`}
        />
      </div>
      {trigger && dropdownPosition && filteredVariables.length > 0 && (
        <TemplateVariableDropdown
          variables={filteredVariables}
          activeIndex={activeIndex}
          position={dropdownPosition}
          onSelect={insertVariable}
        />
      )}
    </div>
  );
}

function TemplateFieldEditor({
  value,
  onChange,
  variables,
  singleLine = false,
  minHeightClassName = "min-h-10"
}: TemplateFieldEditorProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [trigger, setTrigger] = useState<TriggerState | null>(null);
  const [dropdownPosition, setDropdownPosition] = useState<{ left: number; top: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const filteredVariables = useMemo(() => {
    if (!trigger) return [];
    const query = trigger.query.trim().toLowerCase();
    const matches = variables.filter((variable) => {
      const key = templateVariableKey(variable.token).toLowerCase();
      return !query || variable.label.toLowerCase().includes(query) || key.includes(query);
    });
    return query ? matches.slice(0, 8) : matches;
  }, [trigger, variables]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (serializeTemplateEditor(editor) === value) return;
    renderTemplateEditorValue(editor, value, variables);
    setTrigger(null);
  }, [value, variables]);

  useEffect(() => {
    setActiveIndex(0);
  }, [trigger?.query]);

  const syncValue = () => {
    const editor = editorRef.current;
    if (!editor) return;
    onChange(serializeTemplateEditor(editor));
    updateTrigger(editor);
  };

  const updateTrigger = (editor: HTMLDivElement) => {
    const nextTrigger = findTemplateTrigger(editor);
    setTrigger(nextTrigger);
    setDropdownPosition(nextTrigger ? getTriggerDropdownPosition(wrapperRef.current, nextTrigger) : null);
  };

  const insertVariable = (variable: EmailTemplateVariable) => {
    const editor = editorRef.current;
    if (!editor || !trigger) return;

    const range = document.createRange();
    range.setStart(trigger.node, trigger.start);
    range.setEnd(trigger.node, trigger.end);
    range.deleteContents();

    const pill = createVariablePill(variable);
    const spacer = document.createTextNode(" ");
    range.insertNode(spacer);
    range.insertNode(pill);

    const selection = window.getSelection();
    const nextRange = document.createRange();
    nextRange.setStart(spacer, spacer.length);
    nextRange.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(nextRange);

    setTrigger(null);
    onChange(serializeTemplateEditor(editor));
    editor.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (trigger && filteredVariables.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % filteredVariables.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + filteredVariables.length) % filteredVariables.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insertVariable(filteredVariables[activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setTrigger(null);
        return;
      }
    }

    if (singleLine && event.key === "Enter") {
      event.preventDefault();
      return;
    }

    if (event.key === "Backspace" && removePreviousVariablePill()) {
      event.preventDefault();
      syncValue();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    insertPlainText(singleLine ? text.replace(/\s+/g, " ") : text);
    syncValue();
  };

  return (
    <div className="relative" ref={wrapperRef}>
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline={!singleLine}
        tabIndex={0}
        contentEditable
        suppressContentEditableWarning
        className={`w-full rounded-md border border-input bg-white px-3 py-2 text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring ${minHeightClassName} whitespace-pre-wrap`}
        onInput={syncValue}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={() => window.setTimeout(() => setTrigger(null), 120)}
      />
      {trigger && dropdownPosition && filteredVariables.length > 0 && (
        <TemplateVariableDropdown
          variables={filteredVariables}
          activeIndex={activeIndex}
          position={dropdownPosition}
          onSelect={insertVariable}
        />
      )}
    </div>
  );
}

function TemplateVariableDropdown({
  variables,
  activeIndex,
  position,
  onSelect
}: {
  variables: EmailTemplateVariable[];
  activeIndex: number;
  position: { left: number; top: number };
  onSelect: (variable: EmailTemplateVariable) => void;
}) {
  return (
    <div
      className="absolute z-20 mt-1 max-h-72 w-72 max-w-[calc(100%-1rem)] overflow-y-auto rounded-md border border-border bg-white p-1 shadow-lg"
      style={{ left: position.left, top: position.top }}
    >
      {variables.map((variable, index) => (
        <button
          key={variable.token}
          type="button"
          className={`flex w-full items-center justify-between gap-3 rounded px-2 py-2 text-left text-sm ${
            index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted"
          }`}
          onMouseDown={(event) => {
            event.preventDefault();
            onSelect(variable);
          }}
        >
          <span>{variable.label}</span>
          <span className="text-xs text-muted-foreground">@{templateVariableKey(variable.token)}</span>
        </button>
      ))}
    </div>
  );
}

function renderTemplateEditorValue(editor: HTMLDivElement, value: string, variables: EmailTemplateVariable[]) {
  editor.replaceChildren();
  const variableByKey = new Map([...ALL_TEMPLATE_VARIABLES, ...variables].map((variable) => [templateVariableKey(variable.token), variable]));
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(value)) !== null) {
    if (match.index > cursor) {
      editor.appendChild(document.createTextNode(value.slice(cursor, match.index)));
    }
    const key = normalizeTemplateVariableKey(match[1]);
    editor.appendChild(createVariablePill(variableByKey.get(key) ?? { token: `{{${key}}}`, label: key }));
    cursor = match.index + match[0].length;
  }

  if (cursor < value.length) {
    editor.appendChild(document.createTextNode(value.slice(cursor)));
  }
}

function createVariablePill(variable: EmailTemplateVariable) {
  const pill = document.createElement("span");
  pill.contentEditable = "false";
  pill.dataset.templateVariable = templateVariableKey(variable.token);
  pill.className = "mx-0.5 inline-flex select-none items-center rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800";
  pill.textContent = variable.label;
  return pill;
}

function serializeTemplateEditor(root: HTMLElement): string {
  const serializeNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (node instanceof HTMLBRElement) return "\n";
    if (node instanceof HTMLElement && node.dataset.templateVariable) return `{{${node.dataset.templateVariable}}}`;
    if (node instanceof HTMLDivElement || node instanceof HTMLParagraphElement) {
      return `${Array.from(node.childNodes).map(serializeNode).join("")}\n`;
    }
    return Array.from(node.childNodes).map(serializeNode).join("");
  };

  return Array.from(root.childNodes).map(serializeNode).join("").replace(/\u00a0/g, " ");
}

function findTemplateTrigger(root: HTMLElement): TriggerState | null {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  const node = range.startContainer as Text;
  const before = node.data.slice(0, range.startOffset);
  const atIndex = before.lastIndexOf("@");
  if (atIndex < 0) return null;
  const prefix = before.slice(0, atIndex);
  if (prefix.length > 0 && !/\s$/.test(prefix)) return null;
  const query = before.slice(atIndex + 1);
  if (/[\n\r{}]/.test(query)) return null;
  return { node, start: atIndex, end: range.startOffset, query };
}

function getTriggerDropdownPosition(wrapper: HTMLDivElement | null, trigger: TriggerState) {
  if (!wrapper) return { left: 0, top: 0 };

  const range = document.createRange();
  range.setStart(trigger.node, trigger.start);
  range.setEnd(trigger.node, Math.max(trigger.start + 1, trigger.end));
  const rect = range.getBoundingClientRect();
  const wrapperRect = wrapper.getBoundingClientRect();
  const maxLeft = Math.max(0, wrapperRect.width - 288);

  return {
    left: Math.min(Math.max(0, rect.left - wrapperRect.left), maxLeft),
    top: rect.bottom - wrapperRect.top
  };
}

function removePreviousVariablePill() {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  const container = range.startContainer;

  if (container.nodeType === Node.TEXT_NODE) {
    if (range.startOffset > 0) return false;
    const previous = previousContentNode(container);
    if (isVariablePill(previous)) {
      previous.remove();
      return true;
    }
    return false;
  }

  if (container instanceof HTMLElement) {
    const previous = container.childNodes.item(range.startOffset - 1);
    if (isVariablePill(previous)) {
      previous.remove();
      return true;
    }
  }
  return false;
}

function previousContentNode(node: Node) {
  let current: Node | null = node;
  while (current && !current.previousSibling) current = current.parentNode;
  return current?.previousSibling ?? null;
}

function isVariablePill(node: Node | null): node is HTMLElement {
  return node instanceof HTMLElement && Boolean(node.dataset.templateVariable);
}

function insertPlainText(text: string) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStart(node, node.length);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function templateTokensToDirectives(markdown: string, variables: EmailTemplateVariable[]) {
  const variableByKey = new Map([...ALL_TEMPLATE_VARIABLES, ...variables].map((variable) => [templateVariableKey(variable.token), variable]));
  return markdown.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, rawKey: string) => {
    const key = normalizeTemplateVariableKey(rawKey);
    return templateVariableDirective(variableByKey.get(key) ?? { token: `{{${key}}}`, label: key });
  });
}

function directiveMarkdownToTemplateTokens(markdown: string) {
  return markdown
    .replace(/:woVar\[[^\]]*\]\{key="([^"]+)"\}/g, (_match, key: string) => `{{${normalizeTemplateVariableKey(key)}}}`)
    .replace(/:woVar\[[^\]]*\]\{key='([^']+)'\}/g, (_match, key: string) => `{{${normalizeTemplateVariableKey(key)}}}`)
    .replace(/:woVar\{key="([^"]+)"\}/g, (_match, key: string) => `{{${normalizeTemplateVariableKey(key)}}}`)
    .replace(/:woVar\{key='([^']+)'\}/g, (_match, key: string) => `{{${normalizeTemplateVariableKey(key)}}}`);
}

function templateVariableDirective(variable: EmailTemplateVariable) {
  const key = templateVariableKey(variable.token);
  return `:woVar[${escapeDirectiveLabel(variable.label)}]{key="${key}"}`;
}

function escapeDirectiveLabel(label: string) {
  return label.replace(/\\/g, "\\\\").replace(/\]/g, "\\]");
}

function templateVariableKey(token: string) {
  return normalizeTemplateVariableKey(token.replace(/^\{\{\s*/, "").replace(/\s*\}\}$/, ""));
}

function normalizeTemplateVariableKey(value: string) {
  return value.trim().replace(/\\/g, "");
}

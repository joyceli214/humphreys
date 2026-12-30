import { describe, expect, it } from "vitest";
import { markdownToPlainText } from "./markdown";

describe("markdownToPlainText", () => {
  it("renders unchecked task items as ☐ with no extra bullet", () => {
    expect(markdownToPlainText("- [ ] Replace filter")).toBe("☐ Replace filter");
  });

  it("renders checked task items as ☑ with no extra bullet", () => {
    expect(markdownToPlainText("- [x] Replace filter")).toBe("☑ Replace filter");
    expect(markdownToPlainText("- [X] Done it")).toBe("☑ Done it");
  });

  it("keeps regular bullets as • and does not confuse them with checklists", () => {
    expect(markdownToPlainText("- Plain item")).toBe("• Plain item");
  });

  it("handles a mixed checklist block", () => {
    const input = ["- [ ] One", "- [x] Two", "- Three"].join("\n");
    expect(markdownToPlainText(input)).toBe(["☐ One", "☑ Two", "• Three"].join("\n"));
  });

  it("strips <u> tags to their text", () => {
    expect(markdownToPlainText("Replace <u>main</u> board")).toBe("Replace main board");
  });

  it("prints intake headings, bold questions, answers and empty bullets without stray markdown", () => {
    const input = "### 1. Main problem\n\n- \n\n### 2. Side / mode (L/R/Both, input)\n\n- Answer\n\n**3. When (On \\& off)?**\n\nHum \\[left]\n\n#### 4. Knobs:\n-\n*";
    expect(markdownToPlainText(input)).toBe("1. Main problem\n\n2. Side / mode (L/R/Both, input)\n\n• Answer\n\n3. When (On & off)?\n\nHum [left]\n\n4. Knobs:");
  });

  it("drops a heading marker with no text", () => {
    expect(markdownToPlainText("###\nText")).toBe("Text");
  });

  it("prints the live New Job default without ### and with blank answer lines", () => {
    const live = "### Main problem\n- \n\n### When it happens (Always / On \\& off / Warm-up)\n\n*\n\n### Remarks\n- Fragile";
    expect(markdownToPlainText(live)).toBe("Main problem\n\nWhen it happens (Always / On & off / Warm-up)\n\nRemarks\n• Fragile");
  });
});

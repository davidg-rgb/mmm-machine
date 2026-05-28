import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownLite } from "../components/shared/MarkdownLite";

const SUMMARY = `## Marketing Mix Analysis Summary

**Your marketing drove 65% of total revenue**, with the remaining 35% from baseline demand.

### Channel Rankings by Contribution:

1. **TV**: 23% of marketing effect (ROAS: $2.41)
2. **Meta**: 18% of marketing effect (ROAS: $3.12)

### Key Recommendations:

- **Reduce Meta** spend -- channel is 89% saturated.
- **Increase Search** spend -- strong ROAS with room to grow.`;

describe("MarkdownLite", () => {
  it("does not show raw markdown syntax to the user", () => {
    const { container } = render(<MarkdownLite content={SUMMARY} />);
    const text = container.textContent ?? "";
    expect(text).not.toContain("##");
    expect(text).not.toContain("**");
    expect(text).not.toMatch(/(^|\s)- \*\*/);
  });

  it("renders headings as heading elements", () => {
    render(<MarkdownLite content={SUMMARY} />);
    expect(
      screen.getByRole("heading", { name: "Marketing Mix Analysis Summary" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Channel Rankings by Contribution:" }),
    ).toBeInTheDocument();
  });

  it("renders bold segments as <strong>", () => {
    const { container } = render(<MarkdownLite content={"**Bold bit** and normal."} />);
    const strong = container.querySelector("strong");
    expect(strong).not.toBeNull();
    expect(strong?.textContent).toBe("Bold bit");
  });

  it("renders unordered and ordered lists", () => {
    const { container } = render(<MarkdownLite content={SUMMARY} />);
    expect(container.querySelector("ol")).not.toBeNull();
    expect(container.querySelector("ul")).not.toBeNull();
    // 2 numbered + 2 bulleted list items
    expect(container.querySelectorAll("li")).toHaveLength(4);
  });

  it("renders bold inside list items (mixed inline)", () => {
    render(<MarkdownLite content={"- **Reduce Meta** spend now"} />);
    expect(screen.getByText("Reduce Meta")).toBeInTheDocument();
    expect(screen.getByText(/spend now/)).toBeInTheDocument();
  });

  it("handles empty content without crashing", () => {
    const { container } = render(<MarkdownLite content={""} />);
    expect(container.firstChild).not.toBeNull();
  });
});

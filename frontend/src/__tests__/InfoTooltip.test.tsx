import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { InfoTooltip } from "../components/shared/InfoTooltip";
import { GLOSSARY } from "../lib/glossary";

describe("glossary", () => {
  it("every entry has a non-empty term and definition", () => {
    for (const [key, entry] of Object.entries(GLOSSARY)) {
      expect(entry.term, key).toBeTruthy();
      expect(entry.definition.length, key).toBeGreaterThan(20);
    }
  });

  it("covers the core MMM jargon used across views", () => {
    for (const key of [
      "roas",
      "saturation",
      "adstock",
      "modelConfidence",
      "rSquared",
      "mape",
      "hdi",
      "rhat",
      "ess",
      "divergences",
    ]) {
      expect(GLOSSARY).toHaveProperty(key);
    }
  });
});

describe("InfoTooltip", () => {
  it("renders an accessible trigger naming the term", () => {
    render(
      <InfoTooltip term="roas">
        <span>Best ROAS</span>
      </InfoTooltip>,
    );
    const trigger = screen.getByRole("button", { name: /what is roas/i });
    expect(trigger).toBeInTheDocument();
    expect(screen.getByText("Best ROAS")).toBeInTheDocument();
  });

  it("falls back to rendering children when there is no definition", () => {
    render(<InfoTooltip content="">Plain label</InfoTooltip>);
    expect(screen.getByText("Plain label")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("supports a custom heading and content", () => {
    render(<InfoTooltip heading="Custom" content="A custom explanation here." />);
    expect(
      screen.getByRole("button", { name: /what is custom/i }),
    ).toBeInTheDocument();
  });
});

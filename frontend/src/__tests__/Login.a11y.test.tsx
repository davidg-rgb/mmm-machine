import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { MemoryRouter } from "react-router-dom";
import Login from "../pages/Login";

vi.mock("../services/api", () => ({
  default: {},
  login: vi.fn(),
}));

function renderLogin() {
  return render(
    <MemoryRouter>
      <Login />
    </MemoryRouter>,
  );
}

describe("Login accessibility", () => {
  it("has no accessibility violations", async () => {
    const { container } = renderLogin();
    await waitFor(() => {
      expect(screen.getByText("Sign in to MixModel")).toBeDefined();
    });
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});

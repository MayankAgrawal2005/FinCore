import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import LoginPage from "@/app/login/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe("LoginPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates invalid email and missing password", async () => {
    render(
      <Providers>
        <LoginPage />
      </Providers>
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(screen.getByText(/Enter a valid email address/i)).toBeInTheDocument();
      expect(screen.getByText(/Password is required/i)).toBeInTheDocument();
    });
  });

  it("displays API error banner on invalid credentials", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" } }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <Providers>
        <LoginPage />
      </Providers>
    );

    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "wrong@fincore.demo" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "bad-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password");
    });
  });
});

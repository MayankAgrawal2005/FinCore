import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import HomePage from "@/app/page";

describe("HomePage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders simulated platform notice and displays dependency statuses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "ready",
          service: "fincore-backend",
          environment: "development",
          timestamp: "2026-12-03T17:00:00.000Z",
          dependencies: {
            postgres: { status: "ok", latencyMs: 5 },
            redis: { status: "ok", latencyMs: 2 },
            analytics: { status: "ok", latencyMs: 4 },
          },
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      )
    );

    render(
      <Providers>
        <HomePage />
      </Providers>
    );

    expect(screen.getByRole("heading", { name: "FinCore" })).toBeInTheDocument();
    expect(screen.getByText(/Simulated Platform — Educational Use Only/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByText("Connected")).toHaveLength(4);
    });
  });

  it("shows unreachable alert when backend cannot be reached", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Connection refused"));

    render(
      <Providers>
        <HomePage />
      </Providers>
    );

    await waitFor(
      () => {
        expect(screen.getByRole("alert")).toHaveTextContent(/Unable to reach Express backend/i);
      },
      { timeout: 3000 }
    );
  });
});

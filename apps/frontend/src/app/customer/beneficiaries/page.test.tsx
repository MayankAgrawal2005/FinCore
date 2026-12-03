import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import BeneficiariesPage from "@/app/customer/beneficiaries/page";

describe("BeneficiariesPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates wallet code and nickname before submitting", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ beneficiaries: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    render(
      <Providers>
        <BeneficiariesPage />
      </Providers>
    );

    fireEvent.click(screen.getByRole("button", { name: "Save Beneficiary" }));

    await waitFor(() => {
      expect(screen.getByText(/Enter a valid wallet code/i)).toBeInTheDocument();
      expect(screen.getByText(/Nickname must be at least 2 characters/i)).toBeInTheDocument();
    });
  });
});

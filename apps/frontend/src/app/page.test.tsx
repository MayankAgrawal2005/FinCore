import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Providers } from "@/components/providers";
import HomePage from "@/app/page";

describe("HomePage", () => {
  it("renders navbar, overview preview, features section, how-it-works steps, and footer", () => {
    render(
      <Providers>
        <HomePage />
      </Providers>
    );

    expect(screen.getByRole("navigation", { name: /Primary Navigation/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Manage Wallets\./i })).toBeInTheDocument();
    expect(screen.getByText("Platform Overview")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Everything your finance workflow needs/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /How FinCore works/i })).toBeInTheDocument();
    expect(screen.getByText("INR Wallets & Transfers")).toBeInTheDocument();
    expect(screen.getByText("Razorpay Test Top-Ups")).toBeInTheDocument();
    expect(screen.queryByText(/No Real Money|Educational Use Only|rights reserved/i)).not.toBeInTheDocument();
  });

  it("provides direct navigation links to authentication, system status, and portals", () => {
    render(
      <Providers>
        <HomePage />
      </Providers>
    );

    expect(screen.getAllByRole("link", { name: /Sign In/i })[0]).toHaveAttribute("href", "/login");
    expect(screen.getAllByRole("link", { name: /Get Started/i })[0]).toHaveAttribute("href", "/register");
    expect(screen.getByRole("link", { name: /Open Customer Dashboard/i })).toHaveAttribute("href", "/customer");
    expect(screen.getByRole("link", { name: /Open Operations Console/i })).toHaveAttribute("href", "/operations");
    expect(screen.getAllByRole("link", { name: /System Status/i })[0]).toHaveAttribute("href", "/status");
  });
});

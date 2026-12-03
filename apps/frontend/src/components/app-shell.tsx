"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLogout, type AuthUser } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

export interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
}

interface AppShellProps {
  portalTitle: string;
  portalSubtitle: string;
  user: AuthUser;
  navItems: NavItem[];
  children: React.ReactNode;
}

export function AppShell({
  portalTitle,
  portalSubtitle,
  user,
  navItems,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const logout = useLogout();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  async function handleSignOut() {
    await logout();
    router.push("/login");
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#0f2942] text-slate-100">
      <div>
        <div className="border-b border-white/10 px-5 py-5">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="rounded-lg bg-white/10 p-2 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-base font-semibold tracking-tight text-white">FinCore</p>
              <p className="text-xs text-slate-300">{portalTitle}</p>
            </div>
          </Link>
        </div>

        <nav aria-label={portalTitle} className="space-y-1 px-3 py-4">
          {navItems.map((item) => {
            const isActive =
              item.href === "/customer" || item.href === "/operations"
                ? pathname === item.href
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-white text-[#0f2942]"
                    : "text-slate-200 hover:bg-white/10 hover:text-white"
                )}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-white/10 p-4">
        <div className="mb-3 rounded-lg bg-white/5 p-3">
          <p className="truncate text-sm font-medium text-white">{user.fullName}</p>
          <p className="truncate text-xs text-slate-300">{user.email}</p>
          <p className="mt-1 text-[11px] uppercase tracking-wider text-emerald-300">
            {user.role.replace("_", " ")}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void handleSignOut()}
          className="w-full border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-full flex-col">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-4 rounded-md p-1.5 text-slate-200 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileOpen}
                className="rounded-lg border border-slate-300 p-2 text-slate-700 hover:bg-slate-50 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div>
                <p className="text-sm font-semibold text-[#0f2942]">{portalTitle}</p>
                <p className="text-xs text-slate-500">{portalSubtitle}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Badge variant="warning" className="border-amber-300 bg-amber-50 text-amber-900">
                Simulated Finance Platform — No Real Money
              </Badge>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

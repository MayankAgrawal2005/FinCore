"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, setCsrfToken } from "@/lib/api";

export type UserRole =
  | "customer"
  | "support_agent"
  | "operations_analyst"
  | "finance_admin"
  | "platform_admin";

export interface AuthUser {
  userId: string;
  email: string;
  role: UserRole;
  fullName: string;
  sessionId?: string;
  mfaEnabled?: boolean;
}

export const STAFF_ROLES: readonly UserRole[] = [
  "support_agent",
  "operations_analyst",
  "finance_admin",
  "platform_admin",
];

export function isStaffRole(role: UserRole): boolean {
  return STAFF_ROLES.includes(role);
}

interface AuthMeResponse {
  user: AuthUser;
  csrfToken: string;
}

export function useAuth() {
  return useQuery({
    queryKey: ["auth-me"],
    queryFn: async () => {
      const data = await apiRequest<AuthMeResponse>("/api/v1/auth/me");
      setCsrfToken(data.csrfToken);
      return data.user;
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useLogout() {
  const queryClient = useQueryClient();

  return async () => {
    try {
      await apiRequest<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" });
    } finally {
      setCsrfToken(null);
      queryClient.clear();
    }
  };
}

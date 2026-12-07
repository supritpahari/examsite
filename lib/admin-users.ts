/* Client helpers for the admin Users panel. All calls are authenticated with
 * the signed-in staff user's Firebase ID token. */

import { getAuthInstance } from "@/lib/firebase/client";

export interface AdminUser {
  uid: string;
  name: string;
  phoneNumber: string;
  disabled: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
}

export interface AdminUsersPage {
  users: AdminUser[];
  nextPageToken: string | null;
}

export class AdminUsersError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AdminUsersError";
    this.code = code;
  }
}

async function callApi<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const token = await getAuthInstance().currentUser?.getIdToken();
  if (!token) {
    throw new AdminUsersError(
      "unauthenticated",
      "Your admin session has expired. Sign in again."
    );
  }

  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    };
    if (response.status === 401 || response.status === 403) {
      throw new AdminUsersError(
        data.error ?? "unauthorized",
        response.status === 401
          ? "Your admin session has expired. Sign in again."
          : data.message ?? "You don't have permission for this action."
      );
    }
    throw new AdminUsersError(
      data.error ?? "request_failed",
      data.message ?? "The request failed. Try again."
    );
  }

  return (await response.json()) as T;
}

export function fetchAdminUsers(pageToken?: string): Promise<AdminUsersPage> {
  const params = new URLSearchParams();
  if (pageToken) params.set("pageToken", pageToken);
  const query = params.toString();
  return callApi<AdminUsersPage>(
    `/api/admin/users${query ? `?${query}` : ""}`
  );
}

export async function setAdminUserDisabled(
  uid: string,
  disabled: boolean
): Promise<void> {
  await callApi("/api/admin/users", {
    method: "POST",
    body: JSON.stringify({ uid, disabled }),
  });
}

export async function deleteAdminUser(uid: string): Promise<void> {
  await callApi(`/api/admin/users?uid=${encodeURIComponent(uid)}`, {
    method: "DELETE",
  });
}

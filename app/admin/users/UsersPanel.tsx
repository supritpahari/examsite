/* Hallmark · genre: playful · theme: Hum · design-system: design.md · designed-as-app */
"use client";

import { useEffect, useMemo, useState } from "react";
import ConfirmDialog from "@/app/_components/ConfirmDialog";
import {
  AdminUsersError,
  deleteAdminUser,
  fetchAdminUsers,
  setAdminUserDisabled,
  type AdminUser,
} from "@/lib/admin-users";

type Pending = { kind: "ban" | "unban" | "delete"; user: AdminUser };

function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "—";
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return raw;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function confirmCopy(pending: Pending): {
  title: string;
  description: string;
  label: string;
  danger: boolean;
} {
  const name = pending.user.name || "this user";
  switch (pending.kind) {
    case "ban":
      return {
        title: `Ban ${name}?`,
        description:
          "They'll be signed out on their next action and won't be able to sign in again until you unban them.",
        label: "Ban user",
        danger: true,
      };
    case "unban":
      return {
        title: `Unban ${name}?`,
        description: "They'll be able to sign in and take tests again.",
        label: "Unban user",
        danger: false,
      };
    case "delete":
      return {
        title: `Delete ${name}?`,
        description:
          "Their Firebase account and saved name are permanently removed. This cannot be undone. Past exam attempts are kept as records.",
        label: "Delete user",
        danger: true,
      };
  }
}

export default function UsersPanel() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<AdminUsersError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "banned">("all");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    fetchAdminUsers()
      .then((page) => {
        if (!active) return;
        setUsers(page.users);
        setNextPageToken(page.nextPageToken);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setUsers([]);
        setError(
          err instanceof AdminUsersError
            ? err
            : new AdminUsersError("request_failed", "Could not load users.")
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const loadMore = async () => {
    if (!nextPageToken || loadingMore) return;
    setLoadingMore(true);
    setNotice(null);
    try {
      const page = await fetchAdminUsers(nextPageToken);
      setUsers((prev) => {
        const seen = new Set(prev.map((u) => u.uid));
        return [...prev, ...page.users.filter((u) => !seen.has(u.uid))];
      });
      setNextPageToken(page.nextPageToken);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Could not load more users."
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const visibleUsers = useMemo(() => {
    const term = query.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    let list = users;
    if (status !== "all") {
      list = list.filter((u) => (status === "banned" ? u.disabled : !u.disabled));
    }
    if (term) {
      list = list.filter(
        (u) =>
          u.name.toLowerCase().includes(term) ||
          u.phoneNumber.includes(term) ||
          u.uid.toLowerCase().includes(term) ||
          (digits.length > 0 && u.phoneNumber.replace(/\D/g, "").includes(digits))
      );
    }
    return [...list].sort(
      (a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0)
    );
  }, [users, query, status]);

  const bannedCount = users.filter((u) => u.disabled).length;

  const runAction = async () => {
    if (!pending || busy) return;
    const { kind, user } = pending;
    setBusy(true);
    setNotice(null);
    try {
      if (kind === "delete") {
        await deleteAdminUser(user.uid);
        setUsers((prev) => prev.filter((u) => u.uid !== user.uid));
      } else {
        const disabled = kind === "ban";
        await setAdminUserDisabled(user.uid, disabled);
        setUsers((prev) =>
          prev.map((u) => (u.uid === user.uid ? { ...u, disabled } : u))
        );
      }
      setPending(null);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Could not complete that action."
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = pending ? confirmCopy(pending) : null;

  return (
    <>
      <div className="ad-head">
        <h1 className="ad-title">
          All <span className="hl">Users</span>
        </h1>
        <span className="ad-count">
          {loading
            ? "Loading accounts…"
            : `Showing ${visibleUsers.length} of ${users.length} · ${bannedCount} banned`}
        </span>
      </div>

      {error ? (
        <div className="ad-users-card">
          <h2 className="ad-users-title">
            {error.code === "admin_not_configured"
              ? "Admin access not configured"
              : "Couldn't load users"}
          </h2>
          <p className="ad-users-meta" style={{ lineHeight: 1.7 }}>
            {error.code === "admin_not_configured" ? (
              <>
                Set <code>FIREBASE_SERVICE_ACCOUNT_JSON</code> on the server
                with a Firebase service account key to list, ban and delete
                users. See <code>.env.local.example</code>.
              </>
            ) : (
              error.message
            )}
          </p>
          <button
            type="button"
            className="ad-q-clear"
            onClick={() => {
              setError(null);
              setLoading(true);
              setReloadKey((k) => k + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="ad-q-toolbar">
            <div className="ad-q-search">
              <input
                type="text"
                value={query}
                placeholder="Search name, phone number or ID…"
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search users"
              />
            </div>
            <div className="ad-q-select">
              <select
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as "all" | "active" | "banned")
                }
                aria-label="Filter users by status"
              >
                <option value="all">All users</option>
                <option value="active">Active</option>
                <option value="banned">Banned</option>
              </select>
            </div>
            {(query || status !== "all") && (
              <button
                type="button"
                className="ad-q-clear"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                }}
              >
                Clear
              </button>
            )}
          </div>

          {notice && (
            <div className="ad-users-notice" role="alert">
              {notice}
            </div>
          )}

          {loading && <div className="ad-empty">Loading users…</div>}

          {!loading && users.length === 0 && (
            <div className="ad-empty">No phone-verified users yet.</div>
          )}

          {!loading && users.length > 0 && visibleUsers.length === 0 && (
            <div className="ad-empty">No users match your search.</div>
          )}

          {visibleUsers.map((user) => (
            <div className={`ad-user${user.disabled ? " banned" : ""}`} key={user.uid}>
              <div className="ad-user-main">
                <div className="ad-user-name">
                  {user.name || <span className="ad-user-unnamed">No name saved</span>}
                </div>
                <div className="ad-user-phone">{formatPhone(user.phoneNumber)}</div>
                <div className="ad-user-meta">
                  <span>Joined {formatDate(user.createdAt)}</span>
                  <span>·</span>
                  <span>Last sign-in {formatDate(user.lastSignInAt)}</span>
                  <span>·</span>
                  <span className="ad-user-id">ID {user.uid.slice(0, 8).toUpperCase()}</span>
                </div>
              </div>
              <div className="ad-user-side">
                <span
                  className={`ad-user-badge ${user.disabled ? "banned" : "active"}`}
                >
                  {user.disabled ? "Banned" : "Active"}
                </span>
                <div className="ad-user-actions">
                  <button
                    type="button"
                    className="ad-q-edit"
                    disabled={busy}
                    onClick={() =>
                      setPending({
                        kind: user.disabled ? "unban" : "ban",
                        user,
                      })
                    }
                  >
                    {user.disabled ? "Unban" : "Ban"}
                  </button>
                  <button
                    type="button"
                    className="ad-q-del"
                    disabled={busy}
                    onClick={() => setPending({ kind: "delete", user })}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}

          {loadingMore && <div className="ad-empty small">Loading more users…</div>}

          {!loading && nextPageToken && !loadingMore && (
            <div style={{ textAlign: "center", padding: "1rem 0" }}>
              <button type="button" className="ad-q-clear" onClick={loadMore}>
                Load more users
              </button>
            </div>
          )}

          {!loading && !nextPageToken && users.length > 20 && (
            <div className="ad-list-end">— End of the list —</div>
          )}
        </>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={copy?.title ?? ""}
        description={copy?.description ?? ""}
        confirmLabel={copy?.label}
        danger={copy?.danger}
        onCancel={() => setPending(null)}
        onConfirm={runAction}
      />
    </>
  );
}

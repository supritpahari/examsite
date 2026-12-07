/* VisitorTracker — registers the visitor, sends heartbeats, and records the
 * current page plus sign-in state so the admin can see live activity.
 * Included once in the root layout. */
"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { onAuthState } from "@/lib/firebase/client";
import {
  collectDeviceInfo,
  getOrCreateVisitorId,
  markVisitorSignedOut,
  registerVisitor,
  reportVisitorNetwork,
  startHeartbeat,
  updateVisitorActivity,
} from "@/lib/stats";

export function VisitorTracker() {
  const pathname = usePathname();
  const networkReported = useRef(false);

  useEffect(() => {
    const visitorId = getOrCreateVisitorId();
    if (!visitorId) return;
    registerVisitor(visitorId);
    const stopHeartbeat = startHeartbeat(visitorId);
    // IP + location are resolved once per browser, not on every page change.
    if (!networkReported.current) {
      networkReported.current = true;
      void reportVisitorNetwork(visitorId);
    }
    const device = collectDeviceInfo();

    let wasSignedIn = false;
    const unsubAuth = onAuthState((user) => {
      const search = typeof window !== "undefined" ? window.location.search : "";
      if (!user && wasSignedIn) {
        void markVisitorSignedOut(visitorId);
      }
      wasSignedIn = Boolean(user);
      void updateVisitorActivity(visitorId, {
        page: `${pathname}${search}`,
        signedIn: Boolean(user),
        authLabel: user
          ? user.phoneNumber || user.email || `uid ${user.uid.slice(0, 8)}`
          : "",
        device,
      });
    });

    return () => {
      stopHeartbeat();
      unsubAuth();
    };
  }, [pathname]);

  return null;
}

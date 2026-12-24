"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { getOrCreateAnalyticsIdentity } from "@/lib/analytics/client";
import { getUtmParams } from "@/lib/analytics/shared";
import { rememberReferral } from "@/lib/referral";

export default function AffiliateTracker() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const lastRef = useRef<string | null>(null);

  useEffect(() => {
    const ref = searchParams.get("ref");
    if (!ref || ref === lastRef.current) {
      return;
    }
    lastRef.current = ref;
    const storageKey = `px_aff_click_${ref}`;
    const clickId =
      sessionStorage.getItem(storageKey) ??
      (() => {
        const id = crypto.randomUUID();
        sessionStorage.setItem(storageKey, id);
        return id;
      })();
    const { visitorId, sessionId } = getOrCreateAnalyticsIdentity();
    const utm = getUtmParams(searchParams);

    fetch("/api/affiliates/track", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ref,
        path: pathname,
        click_id: clickId,
        visitor_id: visitorId,
        visitor_session_id: sessionId,
        ...utm,
      }),
    }).then(async (response) => {
      const result = await response.json().catch(() => null) as { accepted_ref?: string } | null;
      if (result?.accepted_ref) rememberReferral(result.accepted_ref, pathname);
    }).catch(() => undefined);
  }, [searchParams, pathname]);

  return null;
}

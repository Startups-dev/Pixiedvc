import { NextResponse } from "next/server";

import {
  AFFILIATE_CLICK_COOKIE,
  AFFILIATE_COOKIE,
  AFFILIATE_COOKIE_MAX_AGE,
  AFFILIATE_SESSION_COOKIE,
  AFFILIATE_VISITOR_COOKIE,
} from "@/lib/affiliate-cookies";
import { recordAffiliateClickAttribution } from "@/lib/affiliate-attribution";

function getCookie(request: Request, name: string) {
  return request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    ref?: string;
    path?: string;
    click_id?: string;
    visitor_id?: string;
    visitor_session_id?: string;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    utmTerm?: string | null;
    utmContent?: string | null;
  } | null;
  const ref = body?.ref?.trim();
  const clickId = body?.click_id?.trim();
  if (!ref) {
    return NextResponse.json({ ok: true });
  }
  if (!clickId) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const result = await recordAffiliateClickAttribution({
    ref,
    clickId,
    visitorId: body?.visitor_id,
    visitorSessionId: body?.visitor_session_id,
    landingPath: body?.path,
    referrer: request.headers.get("referer"),
    userAgent: request.headers.get("user-agent"),
    utmSource: body?.utmSource ?? null,
    utmMedium: body?.utmMedium ?? null,
    utmCampaign: body?.utmCampaign ?? null,
    utmTerm: body?.utmTerm ?? null,
    utmContent: body?.utmContent ?? null,
    headers: request.headers,
  });

  if (!result.ok && result.status === 404) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  if (!result.ok) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  // Affiliate terms define first-touch attribution for 90 days. Keep recording
  // clicks, but never replace the accepted referral on later visits.
  const rawExistingRef = getCookie(request, AFFILIATE_COOKIE);
  let existingRef: string | null = null;
  try {
    const decoded = rawExistingRef ? decodeURIComponent(rawExistingRef) : "";
    if (/^[a-zA-Z0-9_-]{3,32}$/.test(decoded)) existingRef = decoded;
  } catch { /* invalid cookies are ignored */ }
  const acceptedRef = existingRef ?? ref;
  const response = NextResponse.json({ ok: true, accepted_ref: acceptedRef });
  if (!existingRef) {
    response.cookies.set(AFFILIATE_COOKIE, ref, {
      path: "/",
      maxAge: AFFILIATE_COOKIE_MAX_AGE,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  }
  if (!existingRef || (acceptedRef === ref && !getCookie(request, AFFILIATE_CLICK_COOKIE))) {
    response.cookies.set(AFFILIATE_CLICK_COOKIE, clickId, {
      path: "/",
      maxAge: AFFILIATE_COOKIE_MAX_AGE,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  }
  if (!getCookie(request, AFFILIATE_VISITOR_COOKIE)) response.cookies.set(AFFILIATE_VISITOR_COOKIE, result.visitorId, {
    path: "/",
    maxAge: AFFILIATE_COOKIE_MAX_AGE,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  if (!getCookie(request, AFFILIATE_SESSION_COOKIE)) response.cookies.set(AFFILIATE_SESSION_COOKIE, result.visitorSessionId, {
    path: "/",
    maxAge: AFFILIATE_COOKIE_MAX_AGE,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return response;
}

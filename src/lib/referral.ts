import { getAffiliateRef, setAffiliateRef } from "@/lib/affiliate-cookies";

const REF_REGEX = /^[a-zA-Z0-9_-]{3,32}$/;
const REFERRAL_META_KEY = "px_aff_meta";
const REFERRAL_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

type ReferralMetaRecord = { referral: string; setAt: string; landing: string | null };

function readMeta(): ReferralMetaRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(REFERRAL_META_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as ReferralMetaRecord;
    if (!value?.referral || !value?.setAt || Date.now() - Date.parse(value.setAt) > REFERRAL_MAX_AGE_MS) {
      window.localStorage.removeItem(REFERRAL_META_KEY);
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

export function rememberReferral(ref: string, landingPath?: string | null) {
  if (typeof window === "undefined" || !REF_REGEX.test(ref)) return null;
  const existing = readMeta();
  if (existing) return existing;
  const meta: ReferralMetaRecord = { referral: ref, setAt: new Date().toISOString(), landing: landingPath ?? null };
  try { window.localStorage.setItem(REFERRAL_META_KEY, JSON.stringify(meta)); } catch { /* browser storage can be disabled */ }
  return meta;
}

type SearchParamsLike = URLSearchParams | { get: (key: string) => string | null };

export function getRefFromUrl(searchParams?: SearchParamsLike | null) {
  if (!searchParams) return null;
  const ref = searchParams.get("ref");
  return ref && ref.trim() ? ref.trim() : null;
}

export function getReferral() {
  return getAffiliateRef() ?? readMeta()?.referral ?? null;
}

export function getReferralMeta() {
  const stored = readMeta();
  return {
    referral: getAffiliateRef() ?? stored?.referral ?? null,
    setAt: stored?.setAt ?? null,
    landing: stored?.landing ?? null,
  };
}

export function setReferral(ref: string, landingPath?: string) {
  void landingPath;
  const existing = getReferral();
  if (existing) {
    return existing;
  }
  if (!REF_REGEX.test(ref)) {
    return null;
  }
  rememberReferral(ref, landingPath);
  return setAffiliateRef(ref);
}

export function appendRefToUrl(url: string, ref: string | null) {
  if (!ref) return url;
  try {
    const base =
      process.env.NEXT_PUBLIC_APP_URL ??
      (typeof window !== "undefined" ? window.location.origin : "https://pixiedvc.invalid");
    const parsed = new URL(url, base);
    if (!parsed.searchParams.get("ref")) {
      parsed.searchParams.set("ref", ref);
    }
    const full = parsed.toString();
    if (full.startsWith(base)) {
      return full.replace(base, "");
    }
    return full;
  } catch {
    return url;
  }
}

export function isValidReferral(ref: string | null) {
  if (!ref) return false;
  return REF_REGEX.test(ref);
}

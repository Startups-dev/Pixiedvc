"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Facebook,
  Instagram,
  Link as LinkIcon,
  MessageCircle,
  Music2,
  Share2,
  UsersRound,
  X,
  Download,
  Copy,
} from "lucide-react";

type ShareTarget = "Instagram" | "TikTok";
type CurrentShareData = {
  id: string;
  resortName: string;
  checkIn: string;
  checkOut: string;
  points: number;
  guestPricePerPointCents: number;
  guestTotalCents: number;
  href: string;
};

type OwnerReadyStayShareProps = {
  id: string;
  resortName: string;
  dateLabel: string;
  pointsLabel: string;
  guestPricePerPointCents: number;
  guestTotalCents: number;
  href: string;
};

function formatUsd(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function formatStayDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

function closeShareFlow(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

async function copyToClipboard(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) throw new Error("Clipboard access is unavailable.");
}

async function drawSocialCard(input: {
  resortName: string;
  dateLabel: string;
  pointsLabel: string;
  guestPrice: string;
  guestTotal: string;
  url: string;
}): Promise<File | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const context = canvas.getContext("2d");
  if (!context) return null;

  context.fillStyle = "#fbfaf7";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#10224a";
  context.fillRect(0, 0, canvas.width, 14);
  context.strokeStyle = "#d9cdb8";
  context.lineWidth = 2;
  context.strokeRect(38, 38, 1124, 554);

  context.fillStyle = "#53617a";
  context.font = "600 24px Arial, sans-serif";
  context.letterSpacing = "5px";
  context.fillText("READY STAY", 84, 112);
  context.letterSpacing = "0px";
  context.fillStyle = "#10224a";
  context.font = "700 58px Georgia, serif";
  context.fillText(input.resortName.slice(0, 32), 84, 205);
  context.fillStyle = "#51607a";
  context.font = "400 32px Arial, sans-serif";
  context.fillText(input.dateLabel.slice(0, 48), 84, 270);
  context.font = "600 28px Arial, sans-serif";
  context.fillText(`${input.pointsLabel}  ·  ${input.guestPrice} per point`, 84, 346);
  context.fillStyle = "#9a6a1e";
  context.font = "700 36px Georgia, serif";
  context.fillText(`${input.guestTotal} total`, 84, 416);

  context.fillStyle = "#53617a";
  context.font = "700 30px Georgia, serif";
  context.fillText("HannaDVC", 84, 520);
  context.fillStyle = "#9a6a1e";
  context.fillRect(84, 535, 180, 3);
  context.textAlign = "right";
  context.font = "400 18px Arial, sans-serif";
  context.fillText(input.url.slice(0, 80), 1116, 550);
  context.textAlign = "left";

  const logo = new Image();
  logo.src = new URL("/images/hannadvc-logo.png", window.location.origin).toString();
  try {
    await logo.decode();
    context.drawImage(logo, 84, 476, 200, 42);
  } catch {
    // The HannaDVC wordmark and brand colors remain on the card if the logo is unavailable.
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return null;
  return new File([blob], `hannadvc-ready-stay-${input.url.split("/").pop() || "listing"}.png`, { type: "image/png" });
}

function downloadFile(file: File) {
  const objectUrl = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(objectUrl);
}

export default function OwnerReadyStayShare({
  id,
  resortName,
  dateLabel,
  pointsLabel,
  guestPricePerPointCents,
  guestTotalCents,
  href,
}: OwnerReadyStayShareProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fallbackTarget, setFallbackTarget] = useState<ShareTarget | null>(null);
  const [continueTarget, setContinueTarget] = useState<ShareTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [currentData, setCurrentData] = useState<CurrentShareData | null>(null);
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [sharePreparing, setSharePreparing] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const continueRef = useRef<HTMLElement>(null);
  const shareAttemptRef = useRef(0);
  const shareData = currentData ?? { id, resortName, checkIn: dateLabel, checkOut: "", points: Number(pointsLabel.replace(/\D/g, "")) || 0, guestPricePerPointCents, guestTotalCents, href };
  const publicUrl = typeof window === "undefined" ? href : new URL(shareData.href, window.location.origin).toString();
  const guestPrice = formatUsd(shareData.guestPricePerPointCents);
  const guestTotal = formatUsd(shareData.guestTotalCents);
  const currentDateLabel = shareData.checkOut ? `${formatStayDate(shareData.checkIn)} – ${formatStayDate(shareData.checkOut)}` : shareData.checkIn;
  const currentPointsLabel = `${shareData.points} points`;
  const caption = `${shareData.resortName} · ${currentDateLabel} · ${currentPointsLabel} · ${guestPrice} per point (${guestTotal} total)`;

  async function refreshShareData(createCard = false) {
    setLoading(true);
    try {
      const response = await fetch(`/api/owner/ready-stays/${encodeURIComponent(id)}/share`, { cache: "no-store", credentials: "same-origin" });
      const value = await response.json() as CurrentShareData & { error?: string };
      if (!response.ok) throw new Error(value.error || "This Ready Stay is no longer available to share.");
      const absoluteUrl = new URL(value.href, window.location.origin).toString();
      const fresh = { ...value, href: absoluteUrl };
      setCurrentData(fresh);
      const file = createCard ? await drawSocialCard({
        resortName: fresh.resortName,
        dateLabel: `${formatStayDate(fresh.checkIn)} – ${formatStayDate(fresh.checkOut)}`,
        pointsLabel: `${fresh.points} points`,
        guestPrice: formatUsd(fresh.guestPricePerPointCents),
        guestTotal: formatUsd(fresh.guestTotalCents),
        url: absoluteUrl,
      }) : null;
      if (createCard) setPreparedFile(file);
      return { fresh, file };
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menuOpen]);

  const cancelSharing = useCallback(() => {
    shareAttemptRef.current += 1;
    setMenuOpen(false);
    setFallbackTarget(null);
    setContinueTarget(null);
    setSharePreparing(false);
  }, []);

  useEffect(() => {
    if (!menuOpen && !fallbackTarget && !continueTarget) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelSharing();
        triggerRef.current?.focus();
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || continueRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      cancelSharing();
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [menuOpen, fallbackTarget, continueTarget, cancelSharing]);

  async function toggleMenu() {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(384, window.innerWidth - 32);
      const left = Math.max(16, Math.min(rect.right - width, window.innerWidth - width - 16));
      const estimatedHeight = 190;
      const top = rect.bottom + estimatedHeight + 16 > window.innerHeight
        ? Math.max(16, rect.top - estimatedHeight - 8)
        : rect.bottom + 8;
      setMenuPosition({ top, left });
    }
    setFallbackTarget(null);
    setContinueTarget(null);
    setMenuOpen(true);
    void refreshShareData(true).catch((error) => {
      setMenuOpen(false);
      setToast(error instanceof Error ? error.message : "This Ready Stay is no longer available to share.");
    });
  }

  async function shareNatively(target: ShareTarget) {
    const attemptId = ++shareAttemptRef.current;
    setContinueTarget(target);
    setSharePreparing(true);
    if (!preparedFile || typeof navigator.share !== "function" || !navigator.canShare?.({ files: [preparedFile] })) {
      setMenuOpen(false);
      setContinueTarget(null);
      setSharePreparing(false);
      setFallbackTarget(target);
      return;
    }
    let fresh: CurrentShareData;
    let file: File | null;
    try {
      ({ fresh, file } = await refreshShareData(true));
    } catch (error) {
      if (attemptId !== shareAttemptRef.current) return;
      setMenuOpen(false);
      setFallbackTarget(null);
      setContinueTarget(null);
      setSharePreparing(false);
      setToast(error instanceof Error ? error.message : "This Ready Stay is no longer available to share.");
      return;
    }
    if (attemptId !== shareAttemptRef.current) return;
    setMenuOpen(false);
    if (!file || typeof navigator.share !== "function" || !navigator.canShare?.({ files: [file] })) {
      setContinueTarget(null);
      setSharePreparing(false);
      setFallbackTarget(target);
      return;
    }
    setPreparedFile(file);
    setCurrentData(fresh);
    setSharePreparing(false);
  }

  function continueNativeShare() {
    const target = continueTarget;
    if (!target || !currentData || !preparedFile || typeof navigator.share !== "function") return;
    const fresh = currentData;
    const freshUrl = new URL(fresh.href, window.location.origin).toString();
    const freshPrice = formatUsd(fresh.guestPricePerPointCents);
    const freshTotal = formatUsd(fresh.guestTotalCents);
    const freshCaption = `${fresh.resortName} · ${formatStayDate(fresh.checkIn)} – ${formatStayDate(fresh.checkOut)} · ${fresh.points} points · ${freshPrice} per point (${freshTotal} total)`;
    const handleShareError = (error: unknown) => {
      if (closeShareFlow(error)) {
        setContinueTarget(null);
      } else if (typeof error === "object" && error !== null && "name" in error && error.name === "NotAllowedError") {
        // Keep the explicit Continue action available; a permission/activation error does not prove file sharing is unsupported.
        setToast("Tap Continue sharing to try again.");
      } else {
        setContinueTarget(null);
        setFallbackTarget(target);
      }
    };
    try {
      const result = navigator.share({ title: `Ready Stay at ${fresh.resortName}`, text: `${freshCaption}\n${freshUrl}`, files: [preparedFile] });
      void result.then(() => setContinueTarget(null)).catch(handleShareError);
    } catch (error) {
      handleShareError(error);
    }
  }

  async function copyLink() {
    try {
      const { fresh } = await refreshShareData();
      await copyToClipboard(new URL(fresh.href, window.location.origin).toString());
      setToast("Link copied");
      setMenuOpen(false);
    } catch {
      setToast("Link could not be copied");
    }
  }

  const portal = typeof document === "undefined" ? null : document.body;
  return (
    <div className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen || Boolean(fallbackTarget) || Boolean(continueTarget)}
        aria-label={`Share ${resortName} Ready Stay`}
        onClick={() => void toggleMenu()}
        disabled={loading}
        className="inline-flex min-h-11 items-center gap-2 rounded-md border border-[#C89A3D] bg-white px-4 py-3 text-sm font-semibold text-[#10224A] transition hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        Share
      </button>

      {portal && menuOpen ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label="Share this Ready Stay"
          aria-busy={loading}
          onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) return;
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
            if (!items.length) return;
            event.preventDefault();
            const currentIndex = items.indexOf(document.activeElement as HTMLElement);
            const nextIndex = event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : event.key === "ArrowDown" || event.key === "ArrowRight"
                  ? (currentIndex + 1) % items.length
                  : (currentIndex - 1 + items.length) % items.length;
            items[nextIndex].focus();
          }}
          style={{ top: menuPosition?.top ?? 16, left: menuPosition?.left ?? 16 }}
          className="fixed z-[100] grid w-[min(384px,calc(100vw-32px))] grid-cols-3 overflow-hidden rounded-xl border border-[#D8D8D8] bg-white p-2 text-[#10224A] shadow-[0_10px_28px_rgba(15,23,42,0.2)]"
        >
          {loading ? <span role="status" className="col-span-3 py-1 text-center text-xs text-[#53617A]">Preparing share…</span> : null}
          <a role="menuitem" aria-disabled={loading} href={`https://wa.me/?text=${encodeURIComponent(`${caption}\n${publicUrl}`)}`} target="_blank" rel="noreferrer" onClick={(event) => { if (loading) { event.preventDefault(); return; } setMenuOpen(false); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <MessageCircle aria-hidden="true" className="h-6 w-6 text-[#20B85A]" />WhatsApp
          </a>
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) void shareNatively("Instagram"); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <Instagram aria-hidden="true" className="h-6 w-6 text-[#C13584]" />Instagram
          </button>
          <a role="menuitem" aria-disabled={loading} href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(publicUrl)}&quote=${encodeURIComponent(caption)}`} target="_blank" rel="noreferrer" onClick={(event) => { if (loading) { event.preventDefault(); return; } setMenuOpen(false); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <Facebook aria-hidden="true" className="h-6 w-6 text-[#1877F2]" />Facebook
          </a>
          <a role="menuitem" aria-disabled={loading} href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(publicUrl)}&quote=${encodeURIComponent(caption)}`} target="_blank" rel="noreferrer" onClick={(event) => { if (loading) { event.preventDefault(); return; } setMenuOpen(false); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <UsersRound aria-hidden="true" className="h-6 w-6 text-[#1877F2]" />Facebook groups
          </a>
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) void shareNatively("TikTok"); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <Music2 aria-hidden="true" className="h-6 w-6 text-[#101010] drop-shadow-[2px_1px_0_#25f4ee]" />TikTok
          </button>
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) void copyLink(); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <LinkIcon aria-hidden="true" className="h-6 w-6 text-[#53617A]" />Copy link
          </button>
        </div>, portal) : null}

      {portal && continueTarget ? createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/20 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) cancelSharing(); }}>
          <section ref={continueRef} role="dialog" aria-modal="true" aria-busy={sharePreparing} aria-labelledby="ready-stay-share-continue-title" className="w-full max-w-xs rounded-xl border border-[#D9CDB8] bg-white p-4 text-[#10224A] shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 id="ready-stay-share-continue-title" className="text-sm font-semibold">Continue to {continueTarget}</h2>
              <button type="button" aria-label="Close sharing" onClick={cancelSharing} className="rounded p-1 text-[#53617A] hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D]"><X className="h-5 w-5" /></button>
            </div>
            {sharePreparing ? <p role="status" className="mt-2 text-xs text-[#53617A]">Checking listing and preparing image…</p> : null}
            <button type="button" disabled={sharePreparing} onClick={continueNativeShare} className="mt-3 inline-flex min-h-10 items-center rounded-md bg-[#10224A] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1B3267] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D] disabled:cursor-wait disabled:opacity-60">Continue sharing</button>
          </section>
        </div>, portal) : null}

      {portal && fallbackTarget ? createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/20 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFallbackTarget(null); }}>
          <section ref={menuRef} role="dialog" aria-modal="true" aria-labelledby="ready-stay-share-fallback-title" className="w-full max-w-sm rounded-xl border border-[#D9CDB8] bg-white p-5 text-[#10224A] shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <h2 id="ready-stay-share-fallback-title" className="text-base font-semibold">Share on {fallbackTarget}</h2>
              <button type="button" aria-label="Close sharing" onClick={() => setFallbackTarget(null)} className="rounded p-1 text-[#53617A] hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D]"><X className="h-5 w-5" /></button>
            </div>
            <p className="mt-2 text-sm text-[#51607A]">Download the card, then share it in the app.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => void refreshShareData(true).then(({ file }) => { if (!file) throw new Error("Card download is unavailable"); downloadFile(file); }).catch((error) => { setFallbackTarget(null); setToast(error instanceof Error ? error.message : "Card download is unavailable"); })} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#10224A] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1B3267] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"><Download className="h-4 w-4" />Download social card</button>
              <button type="button" onClick={() => void refreshShareData().then(({ fresh }) => copyToClipboard(`${fresh.resortName} · ${formatStayDate(fresh.checkIn)} – ${formatStayDate(fresh.checkOut)} · ${fresh.points} points · ${formatUsd(fresh.guestPricePerPointCents)} per point (${formatUsd(fresh.guestTotalCents)} total)\n${new URL(fresh.href, window.location.origin).toString()}`)).then(() => { setToast("Caption copied"); setFallbackTarget(null); }).catch((error) => { setFallbackTarget(null); setToast(error instanceof Error ? error.message : "Caption could not be copied"); })} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#D9CDB8] px-3 py-2 text-sm font-semibold text-[#10224A] hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"><Copy className="h-4 w-4" />Copy caption</button>
            </div>
          </section>
        </div>, portal) : null}
      {toast ? <span role="status" className="sr-only">{toast}</span> : null}
    </div>
  );
}

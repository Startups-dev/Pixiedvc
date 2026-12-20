"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import NextImage from "next/image";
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

type ShareTarget = "Instagram" | "TikTok" | "Facebook groups";
type ShareFormat = "landscape" | "feed" | "story";
type CurrentShareData = {
  id: string;
  resortName: string;
  checkIn: string;
  checkOut: string;
  points: number;
  guestPricePerPointCents: number;
  guestTotalCents: number;
  imageUrl: string;
  roomType: string | null;
  href: string;
};

const PUBLIC_HANNADVC_ORIGIN = "https://hannadvc.com";
const PRICE_CHANGE_NOTICE = "Price and availability subject to change.";

function publicListingUrl(href: string) {
  const path = href.startsWith("/") ? href : new URL(href).pathname;
  return new URL(path, PUBLIC_HANNADVC_ORIGIN).toString();
}

type ReadyStayShareProps = {
  id: string;
  resortName: string;
  dateLabel: string;
  pointsLabel: string;
  guestPricePerPointCents: number;
  guestTotalCents: number;
  href: string;
  dataEndpoint?: string;
  triggerVariant?: "default" | "card" | "overlay";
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

function stayNights(checkIn: string, checkOut: string) {
  const parseDay = (value: string) => {
    const match = value.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const [, year, month, day] = match;
    return Date.UTC(Number(year), Number(month) - 1, Number(day));
  };
  const start = parseDay(checkIn);
  const end = parseDay(checkOut);
  if (start == null || end == null || end <= start) return null;
  return Math.round((end - start) / 86_400_000);
}

function formatRoomType(value: string | null | undefined) {
  return value?.trim().replace(/\s+-\s+/g, " · ") || null;
}

function buildShareCaption(data: CurrentShareData) {
  const nights = stayNights(data.checkIn, data.checkOut);
  return [
    data.resortName,
    formatRoomType(data.roomType),
    `${formatStayDate(data.checkIn)} – ${formatStayDate(data.checkOut)}${nights == null ? "" : ` · ${nights} ${nights === 1 ? "night" : "nights"}`}`,
    `USD ${formatUsd(data.guestTotalCents)} total stay price`,
    `${data.points} points`,
    PRICE_CHANGE_NOTICE,
  ].filter(Boolean).join(" · ");
}

function drawWrappedText(context: CanvasRenderingContext2D, value: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines = 2) {
  const words = value.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  const visibleLines = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let lastLine = visibleLines[maxLines - 1];
    while (lastLine.length > 1 && context.measureText(`${lastLine}…`).width > maxWidth) lastLine = lastLine.slice(0, -1);
    visibleLines[maxLines - 1] = `${lastLine}…`;
  }
  visibleLines.forEach((text, index) => context.fillText(text, x, y + index * lineHeight));
  return visibleLines.length;
}

function closeShareFlow(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

function isMobileDevice() {
  if (typeof navigator === "undefined") return false;
  const userAgentData = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (typeof userAgentData.userAgentData?.mobile === "boolean") return userAgentData.userAgentData.mobile;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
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

export async function drawSocialCard(input: {
  resortName: string;
  roomType: string | null;
  checkIn: string;
  checkOut: string;
  dateLabel: string;
  pointsLabel: string;
  guestTotal: string;
  imageUrl: string;
  url: string;
  format: ShareFormat;
}): Promise<File | null> {
  const canvas = document.createElement("canvas");
  const dimensions = input.format === "landscape"
    ? { width: 1200, height: 630, photoHeight: 630 }
    : input.format === "feed"
      ? { width: 1080, height: 1350, photoHeight: 900 }
      : { width: 1080, height: 1920, photoHeight: 1300 };
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const context = canvas.getContext("2d");
  if (!context) return null;

  context.fillStyle = "#10224a";
  context.fillRect(0, 0, canvas.width, canvas.height);

  try {
    const resortPhoto = new Image();
    resortPhoto.crossOrigin = "anonymous";
    resortPhoto.src = input.imageUrl;
    await resortPhoto.decode();
    const scale = Math.max(canvas.width / resortPhoto.naturalWidth, dimensions.photoHeight / resortPhoto.naturalHeight);
    const photoWidth = resortPhoto.naturalWidth * scale;
    const photoHeight = resortPhoto.naturalHeight * scale;
    context.save();
    context.beginPath();
    context.rect(0, 0, canvas.width, dimensions.photoHeight);
    context.clip();
    context.drawImage(resortPhoto, (canvas.width - photoWidth) / 2, (dimensions.photoHeight - photoHeight) / 2, photoWidth, photoHeight);
    context.restore();
  } catch {
    // Keep the card usable with a branded backdrop if the public resort image is unavailable.
  }

  const isLandscape = input.format === "landscape";
  const photoShade = isLandscape
    ? context.createLinearGradient(0, 0, canvas.width, 0)
    : context.createLinearGradient(0, 0, 0, dimensions.photoHeight);
  if (isLandscape) {
    photoShade.addColorStop(0, "rgba(7, 19, 43, 0.88)");
    photoShade.addColorStop(0.52, "rgba(7, 19, 43, 0.68)");
    photoShade.addColorStop(0.76, "rgba(7, 19, 43, 0.30)");
    photoShade.addColorStop(1, "rgba(7, 19, 43, 0.20)");
  } else {
    photoShade.addColorStop(0, "rgba(7, 19, 43, 0.64)");
    photoShade.addColorStop(0.50, "rgba(7, 19, 43, 0.42)");
    photoShade.addColorStop(1, "rgba(7, 19, 43, 0.88)");
  }
  context.fillStyle = photoShade;
  context.fillRect(0, 0, canvas.width, dimensions.photoHeight);
  if (!isLandscape) {
    const fadeHeight = input.format === "feed" ? 230 : 300;
    const lowerPhotoFade = context.createLinearGradient(0, dimensions.photoHeight - fadeHeight, 0, dimensions.photoHeight);
    lowerPhotoFade.addColorStop(0, "rgba(16, 34, 74, 0)");
    lowerPhotoFade.addColorStop(1, "rgba(16, 34, 74, 1)");
    context.fillStyle = lowerPhotoFade;
    context.fillRect(0, dimensions.photoHeight - fadeHeight, canvas.width, fadeHeight);
  }

  context.strokeStyle = "rgba(218, 180, 103, 0.8)";
  context.lineWidth = 2;
  context.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

  const logo = new Image();
  logo.src = new URL("/images/hannadvc-logo.png", window.location.origin).toString();
  try {
    await logo.decode();
    context.drawImage(logo, 72, input.format === "story" ? 88 : 52, 210, 86);
  } catch {
    context.fillStyle = "#ffffff";
    context.font = "700 30px Georgia, serif";
    context.fillText("HannaDVC", 76, 112);
  }

  const roomType = formatRoomType(input.roomType);
  const nights = stayNights(input.checkIn, input.checkOut);
  const stayDetails = `${input.dateLabel}${nights == null ? "" : ` · ${nights} ${nights === 1 ? "night" : "nights"}`}`;
  const drawPricePanel = (regionX: number, y: number, regionWidth: number, amountSize: number, labelSize: number, verticallyCentered = false) => {
    const horizontalPadding = 30;
    const verticalPadding = 30;
    const currencySize = Math.max(16, Math.round(amountSize * 0.5));
    const currencyGap = 8;
    const amountText = input.guestTotal;
    let fittedAmountSize = amountSize;
    context.font = `700 ${currencySize}px Arial, sans-serif`;
    const currencyWidth = context.measureText("USD").width;
    context.font = `700 ${fittedAmountSize}px Georgia, serif`;
    while (currencyWidth + currencyGap + context.measureText(amountText).width > regionWidth - horizontalPadding * 2 && fittedAmountSize > 28) {
      fittedAmountSize -= 2;
      context.font = `700 ${fittedAmountSize}px Georgia, serif`;
    }
    const amountRowWidth = currencyWidth + currencyGap + context.measureText(amountText).width;
    context.font = `500 ${labelSize}px Arial, sans-serif`;
    const labelWidth = context.measureText("total stay price").width;
    const tileWidth = Math.min(regionWidth, Math.ceil(Math.max(amountRowWidth, labelWidth) + horizontalPadding * 2));
    const tileHeight = verticalPadding * 2 + fittedAmountSize + 8 + labelSize;
    const x = regionX + (regionWidth - tileWidth) / 2;
    const tileY = verticallyCentered ? (canvas.height - tileHeight) / 2 : y;
    context.fillStyle = "rgba(255, 255, 255, 0.96)";
    context.beginPath();
    context.roundRect(x, tileY, tileWidth, tileHeight, 18);
    context.fill();
    context.fillStyle = "#10224a";
    context.font = `700 ${currencySize}px Arial, sans-serif`;
    const textBaseline = tileY + verticalPadding + fittedAmountSize;
    context.fillText("USD", x + horizontalPadding, textBaseline);
    context.font = `700 ${fittedAmountSize}px Georgia, serif`;
    context.fillText(amountText, x + horizontalPadding + currencyWidth + currencyGap, textBaseline);
    context.fillStyle = "#52607a";
    context.font = `500 ${labelSize}px Arial, sans-serif`;
    context.fillText("total stay price", x + horizontalPadding, textBaseline + 8 + labelSize);
  };
  const drawPublicFooter = (y: number, width: number, urlFontSize: number) => {
    context.fillStyle = "#e2bd72";
    context.font = "600 20px Arial, sans-serif";
    drawWrappedText(context, PRICE_CHANGE_NOTICE, 76, y, width - 152, 26, 1);
    context.fillStyle = "rgba(255, 255, 255, 0.92)";
    context.font = `400 ${urlFontSize}px Arial, sans-serif`;
    drawWrappedText(context, input.url, 76, y + 44, width - 152, urlFontSize + 8, 2);
  };

  if (input.format === "landscape") {
    context.fillStyle = "#e2bd72";
    context.font = "600 17px Arial, sans-serif";
    context.letterSpacing = "4px";
    context.fillText("READY STAY", 78, 190);
    context.letterSpacing = "0px";
    context.fillStyle = "#ffffff";
    context.font = "700 50px Georgia, serif";
    const titleY = 256;
    const titleLineHeight = 56;
    const titleLines = drawWrappedText(context, input.resortName, 76, titleY, 660, titleLineHeight, 3);
    let detailY = titleY + titleLines * titleLineHeight + 12;
    if (roomType) {
      context.fillStyle = "rgba(255, 255, 255, 0.94)";
      context.font = "500 22px Arial, sans-serif";
      const roomLines = drawWrappedText(context, roomType, 80, detailY, 650, 28, 2);
      detailY += roomLines * 28 + 16;
    }
    context.fillStyle = "rgba(255, 255, 255, 0.92)";
    context.font = "400 21px Arial, sans-serif";
    const dateLines = drawWrappedText(context, stayDetails, 80, detailY, 650, 27, 2);
    detailY += dateLines * 27 + 10;
    context.fillStyle = "#ffffff";
    context.font = "600 18px Arial, sans-serif";
    const pointsLines = drawWrappedText(context, input.pointsLabel, 80, detailY, 650, 24, 1);
    detailY += pointsLines * 24;
    drawPricePanel(790, 0, 314, 55, 19, true);
    drawPublicFooter(Math.max(515, detailY + 28), canvas.width, 15);
  } else if (input.format === "feed") {
    context.fillStyle = "#e2bd72";
    context.font = "600 19px Arial, sans-serif";
    context.letterSpacing = "4px";
    context.fillText("READY STAY", 78, 218);
    context.letterSpacing = "0px";
    context.fillStyle = "#ffffff";
    context.font = "700 54px Georgia, serif";
    const titleY = 304;
    const titleLineHeight = 64;
    const titleLines = drawWrappedText(context, input.resortName, 76, titleY, 900, titleLineHeight, 3);
    let detailY = titleY + titleLines * titleLineHeight + 24;
    if (roomType) {
      context.fillStyle = "rgba(255, 255, 255, 0.94)";
      context.font = "500 32px Arial, sans-serif";
      const roomLines = drawWrappedText(context, roomType, 80, detailY, 900, 40, 3);
      detailY += roomLines * 40 + 20;
    }
    context.fillStyle = "rgba(255, 255, 255, 0.94)";
    context.font = "400 30px Arial, sans-serif";
    const dateLines = drawWrappedText(context, stayDetails, 80, detailY, 900, 38, 2);
    detailY += dateLines * 38 + 14;
    context.fillStyle = "#ffffff";
    context.font = "600 25px Arial, sans-serif";
    const pointsLines = drawWrappedText(context, input.pointsLabel, 80, detailY, 900, 32, 1);
    detailY += pointsLines * 32;
    drawPricePanel(68, Math.max(670, detailY + 24), 944, 82, 28);
    drawPublicFooter(1040, canvas.width, 20);
  } else {
    context.fillStyle = "#e2bd72";
    context.font = "600 20px Arial, sans-serif";
    context.letterSpacing = "4px";
    context.fillText("READY STAY", 78, 356);
    context.letterSpacing = "0px";
    context.fillStyle = "#ffffff";
    context.font = "700 60px Georgia, serif";
    const titleY = 454;
    const titleLineHeight = 72;
    const titleLines = drawWrappedText(context, input.resortName, 76, titleY, 910, titleLineHeight, 3);
    let detailY = titleY + titleLines * titleLineHeight + 24;
    if (roomType) {
      context.fillStyle = "rgba(255, 255, 255, 0.94)";
      context.font = "500 35px Arial, sans-serif";
      const roomLines = drawWrappedText(context, roomType, 80, detailY, 900, 45, 3);
      detailY += roomLines * 45 + 20;
    }
    context.fillStyle = "rgba(255, 255, 255, 0.94)";
    context.font = "400 33px Arial, sans-serif";
    const dateLines = drawWrappedText(context, stayDetails, 80, detailY, 900, 41, 2);
    detailY += dateLines * 41 + 15;
    context.fillStyle = "#ffffff";
    context.font = "600 28px Arial, sans-serif";
    const pointsLines = drawWrappedText(context, input.pointsLabel, 80, detailY, 900, 36, 1);
    detailY += pointsLines * 36;
    drawPricePanel(78, Math.max(900, detailY + 28), 924, 94, 32);
    drawPublicFooter(1480, canvas.width, 22);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return null;
  return new File([blob], `hannadvc-ready-stay-${input.format}-${input.url.split("/").pop() || "listing"}.png`, { type: "image/png" });
}

function downloadFile(file: File) {
  const objectUrl = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(objectUrl);
}

export default function ReadyStayShare({
  id,
  resortName,
  dateLabel,
  pointsLabel,
  guestPricePerPointCents,
  guestTotalCents,
  href,
  dataEndpoint,
  triggerVariant = "default",
}: ReadyStayShareProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fallbackTarget, setFallbackTarget] = useState<ShareTarget | null>(null);
  const [fallbackFormat, setFallbackFormat] = useState<ShareFormat | null>(null);
  const [continueTarget, setContinueTarget] = useState<Exclude<ShareTarget, "Facebook groups"> | null>(null);
  const [continueFormat, setContinueFormat] = useState<ShareFormat | null>(null);
  const [instagramChoiceOpen, setInstagramChoiceOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [currentData, setCurrentData] = useState<CurrentShareData | null>(null);
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [fallbackPreviewUrl, setFallbackPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sharePreparing, setSharePreparing] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const continueRef = useRef<HTMLElement>(null);
  const formatChoiceRef = useRef<HTMLElement>(null);
  const shareAttemptRef = useRef(0);
  const shareData = currentData ?? { id, resortName, checkIn: dateLabel, checkOut: "", points: Number(pointsLabel.replace(/\D/g, "")) || 0, guestPricePerPointCents, guestTotalCents, imageUrl: "", roomType: null, href };
  const publicUrl = publicListingUrl(shareData.href);
  const caption = buildShareCaption(shareData);

  async function refreshShareData(format: ShareFormat | null = null) {
    setLoading(true);
    try {
      const endpoint = dataEndpoint ?? `/api/owner/ready-stays/${encodeURIComponent(id)}/share`;
      const response = await fetch(endpoint, { cache: "no-store", credentials: "same-origin" });
      const value = await response.json() as CurrentShareData & { error?: string };
      if (!response.ok) throw new Error(value.error || "This Ready Stay is no longer available to share.");
      const absoluteUrl = publicListingUrl(value.href);
      const fresh = { ...value, href: absoluteUrl };
      setCurrentData(fresh);
      const file = format ? await drawSocialCard({
        resortName: fresh.resortName,
        roomType: fresh.roomType,
        dateLabel: `${formatStayDate(fresh.checkIn)} – ${formatStayDate(fresh.checkOut)}`,
        checkIn: fresh.checkIn,
        checkOut: fresh.checkOut,
        pointsLabel: `${fresh.points} points`,
        guestTotal: formatUsd(fresh.guestTotalCents),
        imageUrl: fresh.imageUrl,
        url: absoluteUrl,
        format,
      }) : null;
      if (format) setPreparedFile(file);
      return { fresh, file };
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!instagramChoiceOpen) return;
    formatChoiceRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [instagramChoiceOpen]);

  useEffect(() => {
    if ((!fallbackTarget && !continueTarget) || !preparedFile || typeof URL.createObjectURL !== "function") {
      setFallbackPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(preparedFile);
    setFallbackPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [fallbackTarget, continueTarget, preparedFile]);

  const cancelSharing = useCallback(() => {
    shareAttemptRef.current += 1;
    setMenuOpen(false);
    setFallbackTarget(null);
    setFallbackFormat(null);
    setContinueTarget(null);
    setContinueFormat(null);
    setInstagramChoiceOpen(false);
    setSharePreparing(false);
  }, []);

  useEffect(() => {
    if (!menuOpen && !fallbackTarget && !continueTarget && !instagramChoiceOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelSharing();
        triggerRef.current?.focus();
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuOpen) return;
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [menuOpen, fallbackTarget, continueTarget, instagramChoiceOpen, cancelSharing]);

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
    setFallbackFormat(null);
    setContinueTarget(null);
    setContinueFormat(null);
    setInstagramChoiceOpen(false);
    setMenuOpen(true);
    void refreshShareData().catch((error) => {
      setMenuOpen(false);
      setToast(error instanceof Error ? error.message : "This Ready Stay is no longer available to share.");
    });
  }

  async function shareNatively(target: Exclude<ShareTarget, "Facebook groups">, format: ShareFormat) {
    const attemptId = ++shareAttemptRef.current;
    setContinueTarget(null);
    setContinueFormat(null);
    setSharePreparing(true);
    let fresh: CurrentShareData;
    let file: File | null;
    try {
      ({ fresh, file } = await refreshShareData(format));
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
    setCurrentData(fresh);
    setPreparedFile(file);
    const supportsMobileFileShare = isMobileDevice()
      && typeof navigator.share === "function"
      && Boolean(file && navigator.canShare?.({ files: [file] }));
    if (!file || !supportsMobileFileShare) {
      setSharePreparing(false);
      setFallbackTarget(target);
      setFallbackFormat(format);
      return;
    }
    setSharePreparing(false);
    setContinueTarget(target);
    setContinueFormat(format);
  }

  function continueNativeShare() {
    const target = continueTarget;
    const format = continueFormat;
    if (!target || !format || !currentData || !preparedFile || typeof navigator.share !== "function") return;
    const fresh = currentData;
    const freshUrl = publicListingUrl(fresh.href);
    const freshCaption = buildShareCaption(fresh);
    const handleShareError = (error: unknown) => {
      if (closeShareFlow(error)) {
        setContinueTarget(null);
        setContinueFormat(null);
      } else if (typeof error === "object" && error !== null && "name" in error && error.name === "NotAllowedError") {
        // Keep the explicit Continue action available; a permission/activation error does not prove file sharing is unsupported.
        setToast("Tap Continue sharing to try again.");
      } else {
        setContinueTarget(null);
        setContinueFormat(null);
        setFallbackTarget(target);
        setFallbackFormat(format);
      }
    };
    try {
      const result = navigator.share({ title: `Ready Stay at ${fresh.resortName}`, text: `${freshCaption}\n${freshUrl}`, files: [preparedFile] });
      void result.then(() => setContinueTarget(null)).catch(handleShareError);
    } catch (error) {
      handleShareError(error);
    }
  }

  async function downloadPreparedImage(format: ShareFormat | null) {
    if (!format) return;
    try {
      const { file } = await refreshShareData(format);
      if (!file) throw new Error("Card download is unavailable.");
      downloadFile(file);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Card download is unavailable.");
    }
  }

  async function copyFreshCaptionAndLink() {
    try {
      const { fresh } = await refreshShareData();
      await copyToClipboard(`${buildShareCaption(fresh)}\n${publicListingUrl(fresh.href)}`);
      setToast("Caption copied");
      setFallbackTarget(null);
      setFallbackFormat(null);
      setContinueTarget(null);
      setContinueFormat(null);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Caption could not be copied");
    }
  }

  function platformUrl(target: Exclude<ShareTarget, "Facebook groups">) {
    return target === "Instagram" ? "https://www.instagram.com/" : "https://www.tiktok.com/";
  }

  function instructionFor(target: Exclude<ShareTarget, "Facebook groups">, format: ShareFormat | null, mobileNative: boolean) {
    if (mobileNative) return `Choose ${target} if it appears, or download the image.`;
    if (target === "Instagram" && format === "story") {
      return "Download the image, transfer it to your phone, then upload it in the Instagram app.";
    }
    return target === "Instagram"
      ? "Download the image, then upload it in Instagram."
      : "Download the image, then upload it in TikTok.";
  }

  function CardActions({
    target,
    format,
    mobileNative,
  }: {
    target: Exclude<ShareTarget, "Facebook groups">;
    format: ShareFormat | null;
    mobileNative: boolean;
  }) {
    return (
      <>
        <p className="mt-2 text-sm text-[#51607A]">{instructionFor(target, format, mobileNative)}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {mobileNative ? (
            <button type="button" onClick={continueNativeShare} className="inline-flex min-h-10 items-center rounded-md bg-[#10224A] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1B3267] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]">
              Open share menu
            </button>
          ) : null}
          <button type="button" onClick={() => void downloadPreparedImage(format)} className={`inline-flex min-h-10 items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D] ${mobileNative ? "border border-[#D9CDB8] text-[#10224A] hover:bg-[#FBFAF7]" : "bg-[#10224A] text-white hover:bg-[#1B3267]"}`}>
            <Download className="h-4 w-4" />Download image
          </button>
          <button type="button" onClick={() => void copyFreshCaptionAndLink()} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#D9CDB8] px-3 py-2 text-sm font-semibold text-[#10224A] hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]">
            <Copy className="h-4 w-4" />Copy caption + link
          </button>
          <a href={platformUrl(target)} target="_blank" rel="noreferrer" className="ml-auto inline-flex min-h-10 items-center px-2 text-sm font-medium text-[#53617A] underline decoration-[#C89A3D] underline-offset-4 hover:text-[#10224A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]">
            Open {target}
          </a>
        </div>
      </>
    );
  }

  function chooseInstagramFormat(format: "feed" | "story") {
    setInstagramChoiceOpen(false);
    void shareNatively("Instagram", format);
  }

  async function prepareFacebookGroupFallback() {
    setMenuOpen(false);
    setLoading(true);
    try {
      const { fresh, file } = await refreshShareData("landscape");
      setCurrentData(fresh);
      setPreparedFile(file);
      setFallbackTarget("Facebook groups");
      setFallbackFormat("landscape");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "This Ready Stay is no longer available to share.");
    } finally {
      setLoading(false);
    }
  }

  async function copyLink() {
    try {
      const { fresh } = await refreshShareData();
      await copyToClipboard(publicListingUrl(fresh.href));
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
        aria-expanded={menuOpen || Boolean(fallbackTarget) || Boolean(continueTarget) || instagramChoiceOpen}
        aria-label={`Share ${resortName} Ready Stay`}
        onClick={() => void toggleMenu()}
        disabled={loading}
        className={triggerVariant === "card"
          ? "inline-flex min-h-9 items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-sm font-medium text-[#10224A] shadow-none transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10224A]"
          : triggerVariant === "overlay"
            ? "inline-flex min-h-9 items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-sm font-medium text-white shadow-none drop-shadow transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            : "inline-flex min-h-11 items-center gap-2 rounded-md border border-[#C89A3D] bg-white px-4 py-3 text-sm font-semibold text-[#10224A] transition hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"}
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
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) { setMenuOpen(false); setInstagramChoiceOpen(true); } }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <Instagram aria-hidden="true" className="h-6 w-6 text-[#C13584]" />Instagram
          </button>
          <a role="menuitem" aria-disabled={loading} href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(publicUrl)}&quote=${encodeURIComponent(caption)}`} target="_blank" rel="noreferrer" onClick={(event) => { if (loading) { event.preventDefault(); return; } setMenuOpen(false); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <Facebook aria-hidden="true" className="h-6 w-6 text-[#1877F2]" />Facebook
          </a>
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) void prepareFacebookGroupFallback(); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <UsersRound aria-hidden="true" className="h-6 w-6 text-[#1877F2]" />Facebook groups
          </button>
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) void shareNatively("TikTok", "story"); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <Music2 aria-hidden="true" className="h-6 w-6 text-[#101010] drop-shadow-[2px_1px_0_#25f4ee]" />TikTok
          </button>
          <button role="menuitem" type="button" aria-disabled={loading} onClick={() => { if (!loading) void copyLink(); }} className={`flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-lg text-xs font-medium hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D] ${loading ? "opacity-50" : ""}`}>
            <LinkIcon aria-hidden="true" className="h-6 w-6 text-[#53617A]" />Copy link
          </button>
        </div>, portal) : null}

      {portal && instagramChoiceOpen ? createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/20 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) cancelSharing(); }}>
          <section ref={formatChoiceRef} role="dialog" aria-modal="true" aria-labelledby="ready-stay-share-format-title" className="w-full max-w-xs rounded-xl border border-[#D9CDB8] bg-white p-4 text-[#10224A] shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 id="ready-stay-share-format-title" className="text-sm font-semibold">Choose Instagram format</h2>
              <button type="button" aria-label="Close sharing" onClick={cancelSharing} className="rounded p-1 text-[#53617A] hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D]"><X className="h-5 w-5" /></button>
            </div>
            <p className="mt-2 text-xs text-[#53617A]">Choose a layout; Instagram controls the destination.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => chooseInstagramFormat("feed")} className="min-h-11 rounded-md bg-[#10224A] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1B3267] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]">Feed · 4:5</button>
              <button type="button" onClick={() => chooseInstagramFormat("story")} className="min-h-11 rounded-md border border-[#D9CDB8] px-3 py-2 text-sm font-semibold text-[#10224A] hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]">Story · 9:16</button>
            </div>
          </section>
        </div>, portal) : null}

      {portal && continueTarget ? createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/20 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) cancelSharing(); }}>
          <section ref={continueRef} role="dialog" aria-modal="true" aria-busy={sharePreparing} aria-labelledby="ready-stay-share-continue-title" className="w-full max-w-sm rounded-xl border border-[#D9CDB8] bg-white p-4 text-[#10224A] shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 id="ready-stay-share-continue-title" className="text-sm font-semibold">Share on {continueTarget}{continueTarget === "Instagram" && continueFormat ? ` · ${continueFormat === "feed" ? "Feed" : "Story"}` : ""}</h2>
              <button type="button" aria-label="Close sharing" onClick={cancelSharing} className="rounded p-1 text-[#53617A] hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D]"><X className="h-5 w-5" /></button>
            </div>
            {sharePreparing ? <p role="status" className="mt-2 text-xs text-[#53617A]">Checking listing and preparing image…</p> : null}
            {fallbackPreviewUrl && continueFormat ? <NextImage src={fallbackPreviewUrl} alt={`${continueFormat} social card preview`} width={continueFormat === "landscape" ? 1200 : 1080} height={continueFormat === "landscape" ? 630 : continueFormat === "feed" ? 1350 : 1920} unoptimized className="mx-auto mt-3 max-h-36 w-auto max-w-full rounded-md border border-[#E6DECF] object-contain" /> : null}
            <CardActions target={continueTarget} format={continueFormat} mobileNative />
          </section>
        </div>, portal) : null}

      {portal && fallbackTarget ? createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/20 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setFallbackTarget(null); setFallbackFormat(null); } }}>
          <section ref={menuRef} role="dialog" aria-modal="true" aria-labelledby="ready-stay-share-fallback-title" className="w-full max-w-sm rounded-xl border border-[#D9CDB8] bg-white p-4 text-[#10224A] shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <h2 id="ready-stay-share-fallback-title" className="text-base font-semibold">Share on {fallbackTarget}{fallbackTarget === "Instagram" && fallbackFormat ? ` · ${fallbackFormat === "feed" ? "Feed" : "Story"}` : ""}</h2>
              <button type="button" aria-label="Close sharing" onClick={() => { setFallbackTarget(null); setFallbackFormat(null); }} className="rounded p-1 text-[#53617A] hover:bg-[#F8F7F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C89A3D]"><X className="h-5 w-5" /></button>
            </div>
            {fallbackPreviewUrl && fallbackFormat ? <NextImage src={fallbackPreviewUrl} alt={`${fallbackFormat} social card preview`} width={fallbackFormat === "landscape" ? 1200 : 1080} height={fallbackFormat === "landscape" ? 630 : fallbackFormat === "feed" ? 1350 : 1920} unoptimized className="mx-auto mt-3 max-h-44 w-auto max-w-full rounded-md border border-[#E6DECF] object-contain" /> : null}
            {fallbackTarget === "Facebook groups" ? (
              <>
                <p className="mt-2 text-sm text-[#51607A]">Download the landscape card for your group post.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" onClick={() => { if (!fallbackFormat) return; void refreshShareData(fallbackFormat).then(({ file }) => { if (!file) throw new Error("Card download is unavailable"); downloadFile(file); }).catch((error) => { setFallbackTarget(null); setFallbackFormat(null); setToast(error instanceof Error ? error.message : "Card download is unavailable"); }); }} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#10224A] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1B3267] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"><Download className="h-4 w-4" />Download social card</button>
                  <button type="button" onClick={() => void refreshShareData().then(({ fresh }) => copyToClipboard(`${buildShareCaption(fresh)}\n${publicListingUrl(fresh.href)}`)).then(() => { setToast("Caption copied"); setFallbackTarget(null); setFallbackFormat(null); }).catch((error) => { setFallbackTarget(null); setFallbackFormat(null); setToast(error instanceof Error ? error.message : "Caption could not be copied"); })} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#D9CDB8] px-3 py-2 text-sm font-semibold text-[#10224A] hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"><Copy className="h-4 w-4" />Copy caption + link</button>
                </div>
              </>
            ) : (
              <CardActions target={fallbackTarget} format={fallbackFormat} mobileNative={false} />
            )}
          </section>
        </div>, portal) : null}
      {toast ? <span role="status" className="sr-only">{toast}</span> : null}
    </div>
  );
}

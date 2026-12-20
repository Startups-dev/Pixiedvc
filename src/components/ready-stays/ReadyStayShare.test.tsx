// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReadyStayShare, { drawSocialCard } from "./ReadyStayShare";

vi.mock("next/image", async () => {
  const React = await import("react");
  return { default: ({ unoptimized, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { unoptimized?: boolean }) => { void unoptimized; return React.createElement("img", props); } };
});

const data = {
  id: "6e7f9d13-7c6d-47c6-8914-a5941ea7685d",
  resortName: "Saratoga Springs",
  roomType: "Deluxe Studio - Preferred View",
  checkIn: "2027-01-18",
  checkOut: "2027-01-20",
  points: 26,
  guestPricePerPointCents: 3000,
  guestTotalCents: 78000,
  imageUrl: "https://images.example.test/saratoga.jpg",
  href: "/ready-stays/6e7f9d13-7c6d-47c6-8914-a5941ea7685d",
};

const canvasContext = {
  fillStyle: "",
  strokeStyle: "",
  lineWidth: 1,
  font: "",
  letterSpacing: "0px",
  fillRect: vi.fn(),
  createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  save: vi.fn(),
  beginPath: vi.fn(),
  rect: vi.fn(),
  clip: vi.fn(),
  drawImage: vi.fn(),
  restore: vi.fn(),
  strokeRect: vi.fn(),
  roundRect: vi.fn(),
  fill: vi.fn(),
  measureText: vi.fn(function (this: { font: string }, text: string) {
    const fontSize = Number(this.font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 16);
    return { width: text.length * fontSize * 0.54 };
  }),
  fillText: vi.fn(),
};

function setDevice(userAgent: string, mobile: boolean, fileShare: boolean) {
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: userAgent });
  Object.defineProperty(navigator, "userAgentData", { configurable: true, value: { mobile } });
  Object.defineProperty(navigator, "share", { configurable: true, value: shareMock });
  Object.defineProperty(navigator, "canShare", { configurable: true, value: vi.fn(() => fileShare) });
}

let shareMock: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;
let anchorClick: ReturnType<typeof vi.spyOn>;
let clipboardWrite: ReturnType<typeof vi.fn>;

function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Share Saratoga Springs Ready Stay" }));
  return waitFor(() => expect(screen.getByRole("menu", { name: "Share this Ready Stay" })).toBeInTheDocument());
}

async function selectInstagram(format: "Feed · 4:5" | "Story · 9:16") {
  await openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Instagram" }));
  fireEvent.click(screen.getByRole("button", { name: format }));
}

describe("Ready Stay Instagram and TikTok handoff", () => {
  beforeEach(() => {
    shareMock = vi.fn().mockResolvedValue(undefined);
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => data });
    clipboardWrite = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("Image", class {
      naturalWidth = 1200;
      naturalHeight = 800;
      crossOrigin = "";
      src = "";
      async decode() {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob(["synthetic-card"], { type: "image/png" })));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:synthetic-card"), revokeObjectURL: vi.fn() }));
    anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboardWrite } });
    setDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15", false, true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function renderShare() {
    return render(<ReadyStayShare
      id={data.id}
      resortName={data.resortName}
      dateLabel="Jan 18–20, 2027"
      pointsLabel="26 points"
      guestPricePerPointCents={data.guestPricePerPointCents}
      guestTotalCents={data.guestTotalCents}
      href={data.href}
      dataEndpoint={`/api/ready-stays/${data.id}/share`}
    />);
  }

  it("uses the compact download fallback on desktop even when file sharing exists", async () => {
    renderShare();
    await selectInstagram("Feed · 4:5");

    const dialog = await screen.findByRole("dialog", { name: "Share on Instagram · Feed" });
    expect(dialog).toHaveTextContent("Download the image, then upload it in Instagram.");
    expect(screen.getByRole("button", { name: "Download image" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy caption + link" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Instagram" })).toHaveAttribute("href", "https://www.instagram.com/");
    expect(await screen.findByAltText("feed social card preview")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open share menu" })).not.toBeInTheDocument();
    expect(shareMock).not.toHaveBeenCalled();
  });

  it("uses the supported mobile share menu with explicit download and copy choices", async () => {
    setDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", true, true);
    shareMock.mockRejectedValueOnce(Object.assign(new Error("User cancelled"), { name: "AbortError" }));
    renderShare();
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "TikTok" }));

    const dialog = await screen.findByRole("dialog", { name: "Share on TikTok" });
    expect(dialog).toHaveTextContent("Choose TikTok if it appears, or download the image.");
    expect(screen.getByRole("button", { name: "Open share menu" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download image" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy caption + link" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open TikTok" })).toHaveAttribute("href", "https://www.tiktok.com/");
    expect(shareMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Open share menu" }));
    await waitFor(() => expect(shareMock).toHaveBeenCalledTimes(1));
    const payload = shareMock.mock.calls[0][0] as ShareData;
    expect(payload.files?.[0]).toBeInstanceOf(File);
    expect(payload.files?.[0].type).toBe("image/png");
    expect(payload.title).toContain("Saratoga Springs");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share on TikTok" })).not.toBeInTheDocument());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps story instructions and download available when mobile file sharing is unsupported", async () => {
    setDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", true, false);
    renderShare();
    await selectInstagram("Story · 9:16");

    const dialog = await screen.findByRole("dialog", { name: "Share on Instagram · Story" });
    expect(dialog).toHaveTextContent("Download the image, transfer it to your phone, then upload it in the Instagram app.");
    expect(screen.getByRole("button", { name: "Download image" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy caption + link" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Instagram" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open share menu" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download image" }));
    await waitFor(() => expect(anchorClick).toHaveBeenCalled());
    expect((anchorClick.mock.instances[0] as HTMLAnchorElement | undefined)?.download).toContain("story");
    expect(shareMock).not.toHaveBeenCalled();
  });

  it("flows title, room, dates, points, and price without overlap in all card formats", async () => {
    const formats = ["landscape", "feed", "story"] as const;
    const resortNames = ["Saratoga Springs", "Disney’s Saratoga Springs Resort & Spa"];

    for (const format of formats) {
      for (const resortName of resortNames) {
        canvasContext.fillText.mockClear();
        const file = await drawSocialCard({
          resortName,
          roomType: "Deluxe Studio · Preferred View",
          checkIn: data.checkIn,
          checkOut: data.checkOut,
          dateLabel: "Jan 18, 2027 – Jan 20, 2027",
          pointsLabel: "26 points",
          guestTotal: "$780",
          imageUrl: data.imageUrl,
          url: "https://hannadvc.com/ready-stays/synthetic",
          format,
        });

        expect(file?.type).toBe("image/png");
        const textCalls = canvasContext.fillText.mock.calls as unknown as [string, number, number][];
        const readyLabelIndex = textCalls.findIndex(([text]) => text === "READY STAY");
        const roomIndex = textCalls.findIndex(([text], index) => index > readyLabelIndex && text.includes("Deluxe Studio"));
        const dateIndex = textCalls.findIndex(([text], index) => index > roomIndex && text.includes("Jan 18, 2027"));
        const pointsIndex = textCalls.findIndex(([text], index) => index > dateIndex && text.includes("26 points"));
        expect(readyLabelIndex).toBeGreaterThanOrEqual(0);
        expect(roomIndex).toBeGreaterThan(readyLabelIndex);
        expect(dateIndex).toBeGreaterThan(roomIndex);
        expect(pointsIndex).toBeGreaterThan(dateIndex);

        const titleBaselines = textCalls.slice(readyLabelIndex + 1, roomIndex).map(([, , y]) => y);
        const roomBaselines = textCalls.slice(roomIndex, dateIndex).map(([, , y]) => y);
        const dateBaselines = textCalls.slice(dateIndex, pointsIndex).map(([, , y]) => y);
        const pointsY = textCalls[pointsIndex][2];
        expect(textCalls[roomIndex][2]).toBeGreaterThan(titleBaselines.at(-1)!);
        expect(textCalls[dateIndex][2]).toBeGreaterThan(roomBaselines.at(-1)!);
        expect(pointsY).toBeGreaterThan(dateBaselines.at(-1)!);

        if (resortName.startsWith("Disney’s")) {
          expect(titleBaselines.length).toBeGreaterThan(1);
        }
        if (format !== "landscape") {
          const priceY = textCalls.find(([text]) => text === "USD")?.[2];
          expect(priceY).toBeGreaterThan(pointsY);
        }
      }
    }
  });
});

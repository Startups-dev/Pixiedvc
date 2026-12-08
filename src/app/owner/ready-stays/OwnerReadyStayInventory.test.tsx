// @vitest-environment jsdom

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import OwnerReadyStayInventory from "./OwnerReadyStayInventory";
import type { OwnerReadyStayListItem } from "@/lib/owner/secondary-subpages";

function readyStay(overrides: Partial<OwnerReadyStayListItem> = {}): OwnerReadyStayListItem {
  return {
    id: overrides.id ?? "stay-1",
    resortLabel: overrides.resortLabel ?? "Bay Lake Tower",
    roomLabel: overrides.roomLabel ?? "Deluxe Studio - Lake View",
    dateLabel: overrides.dateLabel ?? "Sep 1, 2026 - Sep 3, 2026",
    pointsLabel: overrides.pointsLabel ?? "32 pts",
    ownerRateLabel: overrides.ownerRateLabel ?? "$23",
    estimatedOwnerPayoutLabel: overrides.estimatedOwnerPayoutLabel ?? "$736",
    statusLabel: overrides.statusLabel ?? "Active",
    displayStatusLabel: overrides.displayStatusLabel ?? "LIVE",
    displayStatusDescription: overrides.displayStatusDescription ?? "Visible to guests",
    displayStatusTone: overrides.displayStatusTone ?? "live",
    proofLabel: overrides.proofLabel ?? "Received",
    updatedAtLabel: overrides.updatedAtLabel ?? "Aug 20, 2026",
    group: overrides.group ?? "active",
    detailHref: overrides.detailHref ?? "/owner/ready-stays/stay-1",
    publicHref: overrides.publicHref === undefined ? "/ready-stays/stay-1" : overrides.publicHref,
    isHistoricalEstimate: overrides.isHistoricalEstimate ?? false,
    isTestListing: overrides.isTestListing ?? false,
    bookingStatusNeedsReview: overrides.bookingStatusNeedsReview ?? false,
    imageUrl:
      overrides.imageUrl ??
      "https://hannadvc.test/storage/v1/object/public/resorts/bay-lake-tower/BTC1.png",
    imageAlt: overrides.imageAlt ?? "Bay Lake Tower resort",
    shareGuestPricePerPointCents: overrides.shareGuestPricePerPointCents === undefined ? 3000 : overrides.shareGuestPricePerPointCents,
    shareGuestTotalCents: overrides.shareGuestTotalCents === undefined ? 96000 : overrides.shareGuestTotalCents,
  };
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "canShare");
  Reflect.deleteProperty(navigator, "clipboard");
  vi.unstubAllGlobals();
});

function stubCurrentShareListing(overrides: Record<string, unknown> = {}) {
  const current = {
    id: "stay-1",
    resortName: "Bay Lake Tower",
    checkIn: "2027-01-18",
    checkOut: "2027-01-20",
    points: 26,
    guestPricePerPointCents: 3000,
    guestTotalCents: 78000,
    imageUrl: "https://hannadvc.test/storage/v1/object/public/resorts/saratoga-springs-resort/SSR1.png",
    roomType: "Deluxe Studio - Preferred View",
    href: "/ready-stays/stay-1",
    ...overrides,
  };
  const cardSizes: Array<[number, number]> = [];
  const drawnTexts: string[] = [];
  const drawnTextOperations: Array<{ text: string; font: string; x: number; y: number }> = [];
  const priceTiles: Array<[number, number, number, number]> = [];
  const context = {
    font: "",
    fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn((text: string, x = 0, y = 0) => {
      drawnTexts.push(text);
      drawnTextOperations.push({ text, font: context.font, x, y });
    }), drawImage: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), save: vi.fn(), restore: vi.fn(),
    roundRect: vi.fn((_x: number, _y: number, width: number, height: number) => { priceTiles.push([_x, _y, width, height]); }), fill: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 9 })),
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => current }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
    cardSizes.push([this.width, this.height]);
    callback(new Blob(["synthetic png"], { type: "image/png" }));
  });
  return { cardSizes, drawnTexts, drawnTextOperations, priceTiles };
}

async function openShareMenu(user: ReturnType<typeof userEvent.setup>, resortName: string) {
  await user.click(screen.getByRole("button", { name: `Share ${resortName} Ready Stay` }));
  await waitFor(() => expect(screen.getByRole("menu", { name: "Share this Ready Stay" })).toHaveAttribute("aria-busy", "false"));
}

async function continueShare(user: ReturnType<typeof userEvent.setup>) {
  const button = await screen.findByRole("button", { name: "Continue sharing" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
}

describe("OwnerReadyStayInventory", () => {
  it("renders active Ready Stays as visual reservation cards instead of a primary table", () => {
    render(
      <OwnerReadyStayInventory
        items={[readyStay()]}
        activeCount={1}
        pendingReviewCount={0}
        potentialPayoutLabel="$736"
      />,
    );

    expect(screen.getByRole("heading", { name: "Your Ready Stays" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "List a Ready Stay" })).toHaveAttribute(
      "href",
      "/owner/dashboard?tab=listings&mode=add",
    );
    expect(screen.getByText("Bay Lake Tower")).toBeInTheDocument();
    expect(screen.getByText("Deluxe Studio - Lake View")).toBeInTheDocument();
    expect(screen.getByText("Sep 1, 2026 - Sep 3, 2026")).toBeInTheDocument();
    expect(screen.getByText("32 pts")).toBeInTheDocument();
    expect(screen.getAllByText("$736")).toHaveLength(2);
    expect(screen.getByText("LIVE")).toBeInTheDocument();
    expect(screen.getByText("Visible to guests")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Bay Lake Tower resort" })).toHaveAttribute(
      "src",
      expect.stringContaining("/storage/v1/object/public/resorts/bay-lake-tower/BTC1.png"),
    );
    expect(screen.getByRole("link", { name: "View listing" })).toHaveAttribute("href", "/ready-stays/stay-1");
    expect(screen.getByRole("link", { name: "Manage listing" })).toHaveAttribute("href", "/owner/ready-stays/stay-1");
    expect(screen.getByRole("button", { name: "Share Bay Lake Tower Ready Stay" })).toBeInTheDocument();

    const primaryInventory = screen.getByTestId("ready-stay-card-list");
    expect(within(primaryInventory).queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders IN REVIEW for submitted draft listings", () => {
    render(
      <OwnerReadyStayInventory
        items={[
          readyStay({
            id: "stay-review",
            publicHref: null,
            displayStatusLabel: "IN REVIEW",
            displayStatusDescription: "We're verifying your reservation.",
            displayStatusTone: "review",
            group: "action_required",
          }),
        ]}
        activeCount={0}
        pendingReviewCount={1}
        potentialPayoutLabel="$736"
      />,
    );

    expect(screen.getByText("IN REVIEW")).toBeInTheDocument();
    expect(screen.getByText("We're verifying your reservation.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View listing" })).not.toBeInTheDocument();
    expect(screen.getByText("Not public yet")).toBeInTheDocument();
    expect(screen.getByText("Pending review")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share Bay Lake Tower Ready Stay" })).not.toBeInTheDocument();
  });

  it("offers the compact six-destination menu with only public price and listing URL", async () => {
    stubCurrentShareListing({ resortName: "Saratoga Springs" });
    const user = userEvent.setup();
    render(<OwnerReadyStayInventory items={[readyStay({ resortLabel: "Saratoga Springs", dateLabel: "Jan 18–20, 2027", pointsLabel: "26 pts", shareGuestTotalCents: 78000 })]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$650" />);

    await openShareMenu(user, "Saratoga Springs");
    const menu = screen.getByRole("menu", { name: "Share this Ready Stay" });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(6);
    for (const label of ["WhatsApp", "Instagram", "Facebook", "Facebook groups", "TikTok", "Copy link"]) {
      expect(within(menu).getByRole("menuitem", { name: label })).toBeInTheDocument();
    }

    const facebookLink = within(menu).getByRole("menuitem", { name: "Facebook" }) as HTMLAnchorElement;
    const facebookUrl = new URL(facebookLink.href);
    expect(facebookUrl.searchParams.get("u")).toBe("https://hannadvc.com/ready-stays/stay-1");
    expect(facebookUrl.searchParams.get("quote")).toContain("USD $780 total stay price");
    expect(facebookUrl.searchParams.get("quote")).not.toMatch(/owner payout|bonus/i);
  });

  it("copies the public listing link immediately", async () => {
    stubCurrentShareListing();
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);

    await openShareMenu(user, "Bay Lake Tower");
    await user.click(screen.getByRole("menuitem", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://hannadvc.com/ready-stays/stay-1");
    expect(screen.getByRole("status")).toHaveTextContent("Link copied");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("supports arrow-key navigation in the share menu", async () => {
    stubCurrentShareListing();
    const user = userEvent.setup();
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);

    await openShareMenu(user, "Bay Lake Tower");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Instagram" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share Bay Lake Tower Ready Stay" })).toHaveFocus();
  });

  it.each([
    { target: "Instagram" as const, formatChoice: "Feed", format: "feed", dimensions: [1080, 1350] },
    { target: "Instagram" as const, formatChoice: "Story", format: "story", dimensions: [1080, 1920] },
    { target: "TikTok" as const, formatChoice: null, format: "story", dimensions: [1080, 1920] },
  ])("uses the selected $target $format format for native image sharing", async ({ target, formatChoice, dimensions }) => {
    const { cardSizes, drawnTexts, drawnTextOperations, priceTiles } = stubCurrentShareListing({ resortName: "Saratoga Springs" });
    const user = userEvent.setup();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: vi.fn(({ files }) => files?.[0] instanceof File && files[0].type === "image/png") });
    render(<OwnerReadyStayInventory items={[readyStay({ resortLabel: "Saratoga Springs", pointsLabel: "26 pts", shareGuestTotalCents: 78000 })]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$650" />);

    await openShareMenu(user, "Saratoga Springs");
    await user.click(screen.getByRole("menuitem", { name: target }));
    if (formatChoice) {
      await user.click(screen.getByRole("button", { name: new RegExp(formatChoice) }));
    }
    await screen.findByRole("dialog", { name: new RegExp(`Continue to ${target}`) });
    expect(share).not.toHaveBeenCalled();
    await continueShare(user);
    expect(share).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining("USD $780 total stay price"),
      files: [expect.any(File)],
    }));
    expect(share.mock.calls[0][0].text).toContain("Deluxe Studio · Preferred View");
    expect(share.mock.calls[0][0].text).toContain("2 nights");
    expect(share.mock.calls[0][0].text).toContain("Price and availability subject to change.");
    expect((share.mock.calls[0][0] as ShareData).files?.[0]).toBeInstanceOf(File);
    expect(((share.mock.calls[0][0] as ShareData).files?.[0] as File).type).toBe("image/png");
    expect((share.mock.calls[0][0] as ShareData).text).toContain("https://hannadvc.com/ready-stays/stay-1");
    expect(cardSizes).toContainEqual(dimensions);
    const currency = drawnTextOperations.find(({ text }) => text === "USD");
    const amount = drawnTextOperations.find(({ text }) => text === "$780");
    expect(currency).toBeDefined();
    expect(amount).toBeDefined();
    expect(currency?.y).toBe(amount?.y);
    expect(Number(currency?.font.match(/(\d+)px/)?.[1])).toBeLessThan(Number(amount?.font.match(/(\d+)px/)?.[1]));
    expect(priceTiles[0][3]).toBeLessThan(200);
    expect(priceTiles[0][2]).toBeLessThan(500);
    expect(drawnTexts).toContain("total stay price");
    expect(drawnTexts).toContain("Price and availability subject to change.");
    expect(drawnTexts).toContain("https://hannadvc.com/ready-stays/stay-1");
    expect(drawnTexts).not.toContain("GUEST PRICE");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("treats a cancelled native share as a close, without showing the fallback", async () => {
    stubCurrentShareListing();
    const user = userEvent.setup();
    const share = vi.fn().mockRejectedValue(new DOMException("Share cancelled", "AbortError"));
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: vi.fn(() => true) });
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);

    await openShareMenu(user, "Bay Lake Tower");
    await user.click(screen.getByRole("menuitem", { name: "Instagram" }));
    await user.click(screen.getByRole("button", { name: "Feed · 4:5" }));
    await continueShare(user);
    await waitFor(() => expect(share).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the small social-card fallback when file sharing is unsupported and closes on cancel", async () => {
    stubCurrentShareListing();
    const user = userEvent.setup();
    const share = vi.fn();
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: vi.fn(() => false) });
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);

    await openShareMenu(user, "Bay Lake Tower");
    await user.click(screen.getByRole("menuitem", { name: "Instagram" }));
    await user.click(screen.getByRole("button", { name: "Feed · 4:5" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on Instagram" });
    expect(within(dialog).getByRole("button", { name: "Download social card" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Copy caption + link" })).toBeInTheDocument();
    expect(within(dialog).getByText("Download the Feed card, then choose where to post in Instagram.")).toBeInTheDocument();
    expect(share).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Close sharing" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("prepares the landscape card for manual Facebook group posting", async () => {
    const { cardSizes } = stubCurrentShareListing();
    const user = userEvent.setup();
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);

    await openShareMenu(user, "Bay Lake Tower");
    await user.click(screen.getByRole("menuitem", { name: "Facebook groups" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on Facebook groups" });
    expect(within(dialog).getByText("Download the landscape card for your group post.")).toBeInTheDocument();
    expect(cardSizes).toContainEqual([1200, 630]);
  });

  it("copies a public-only caption from the social fallback", async () => {
    stubCurrentShareListing();
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);

    await openShareMenu(user, "Bay Lake Tower");
    await user.click(screen.getByRole("menuitem", { name: "TikTok" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on TikTok" });
    await user.click(within(dialog).getByRole("button", { name: "Copy caption + link" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("USD $780 total stay price"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("https://hannadvc.com/ready-stays/stay-1"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Price and availability subject to change."));
    expect(writeText).not.toHaveBeenCalledWith(expect.stringMatching(/owner payout|bonus/i));
  });

  it("does not offer sharing for test, expired, or unlisted stays", () => {
    render(<OwnerReadyStayInventory items={[
      readyStay({ id: "test-stay", isTestListing: true }),
      readyStay({ id: "hidden-stay", publicHref: null }),
      readyStay({ id: "review-stay", displayStatusTone: "review" }),
    ]} activeCount={3} pendingReviewCount={0} potentialPayoutLabel="$2,208" pastItems={[readyStay({ id: "expired-stay", publicHref: null, displayStatusTone: "removed", isHistoricalEstimate: true })]} />);
    expect(screen.queryByRole("button", { name: /Share .* Ready Stay/ })).not.toBeInTheDocument();
  });

  it("rechecks server eligibility and guest price when Share opens, refusing sold or expired listings", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: "This Ready Stay is no longer available to share." }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<OwnerReadyStayInventory items={[readyStay()]} activeCount={1} pendingReviewCount={0} potentialPayoutLabel="$736" />);
    await user.click(screen.getByRole("button", { name: "Share Bay Lake Tower Ready Stay" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/owner/ready-stays/stay-1/share", expect.objectContaining({ cache: "no-store" })));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("no longer available");
  });

  it("keeps expired stays in Past / Expired with a not-earned estimate and details link", () => {
    render(<OwnerReadyStayInventory items={[]} pastItems={[readyStay({ id: "expired", estimatedOwnerPayoutLabel: "$736", displayStatusLabel: "Expired — not booked", isHistoricalEstimate: true, publicHref: null })]} activeCount={0} pendingReviewCount={0} potentialPayoutLabel="Unavailable" />);
    expect(screen.getByRole("heading", { name: "Past / Expired" })).toBeInTheDocument();
    expect(screen.getByText("Historical estimate · not earned", { exact: false })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "View details" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "View details" })[0]).toHaveAttribute("href", "/owner/ready-stays/stay-1");
    expect(screen.queryByText("Not public yet")).not.toBeInTheDocument();
  });

  it("renders the zero-listing empty state with the listing CTA", () => {
    render(
      <OwnerReadyStayInventory
        items={[]}
        activeCount={0}
        pendingReviewCount={0}
        potentialPayoutLabel="Unavailable"
      />,
    );

    expect(screen.getByText("No Ready Stays yet")).toBeInTheDocument();
    expect(screen.getByText("Have a confirmed DVC reservation you no longer need? List it for Hanna review.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Disney Vacation Club resort" })).toHaveAttribute(
      "src",
      expect.stringContaining("/storage/v1/object/public/resorts/saratoga-springs-resort/SSR1.png"),
    );
    expect(screen.getAllByRole("link", { name: "List a Ready Stay" })).toHaveLength(2);
  });
});

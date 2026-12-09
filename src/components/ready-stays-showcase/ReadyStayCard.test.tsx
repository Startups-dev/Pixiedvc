// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReadyStayCard from "./ReadyStayCard";

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...props }, children) };
});

const item = {
  id: "6e7f9d13-7c6d-47c6-8914-a5941ea7685d",
  resortSlug: "saratoga-springs", resortName: "Saratoga Springs", title: "Saratoga stay",
  startDate: "2027-01-18", endDate: "2027-01-20", nights: 2, sleeps: 4,
  totalPriceUsd: 780, imageUrl: "/synthetic.jpg", badge: "", ctaLabel: "View Stay",
  href: "/ready-stays/6e7f9d13-7c6d-47c6-8914-a5941ea7685d", status: "active", featured: true, priority: 1,
};

describe("featured Ready Stay sharing", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("opens Share without nesting it in or activating the independent detail link", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      id: item.id, resortName: item.resortName, roomType: "Deluxe Studio - Preferred View",
      checkIn: item.startDate, checkOut: item.endDate, points: 26, guestPricePerPointCents: 3000,
      guestTotalCents: 78000, imageUrl: "/synthetic.jpg", href: item.href,
    }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<ReadyStayCard item={item} />);
    const share = screen.getByRole("button", { name: "Share Saratoga Springs Ready Stay" });
    expect(share.closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: "View Details" })).toHaveAttribute("href", item.href);
    fireEvent.click(share);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/ready-stays/${item.id}/share`, expect.objectContaining({ cache: "no-store" }),
    ));
    expect(screen.getByRole("menu", { name: "Share this Ready Stay" })).toBeInTheDocument();
  });

  it("does not expose Share on a sample fallback card", () => {
    render(<ReadyStayCard item={{ ...item, id: "showcase-saratoga-1", status: undefined }} />);
    expect(screen.queryByRole("button", { name: /Share .* Ready Stay/ })).not.toBeInTheDocument();
  });

  it("closes gracefully when the public endpoint says the stay is no longer available", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: "This Ready Stay is no longer available to share." }),
    }));
    render(<ReadyStayCard item={item} />);
    fireEvent.click(screen.getByRole("button", { name: "Share Saratoga Springs Ready Stay" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("This Ready Stay is no longer available to share."));
    expect(screen.queryByRole("menu", { name: "Share this Ready Stay" })).not.toBeInTheDocument();
  });
});

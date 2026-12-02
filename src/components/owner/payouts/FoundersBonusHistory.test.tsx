import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import FoundersBonusHistory from "./FoundersBonusHistory";
import type { FoundersBonusHistoryReport } from "@/lib/owner/founders-bonus-history";

const report: FoundersBonusHistoryReport = {
  currency: "USD",
  paidCents: 3640,
  awaitingCents: 1560,
  estimatedCents: 5200,
  refundHistoryAvailable: true,
  rows: [{
    id: "rental:r1",
    rentalId: "r1",
    detailHref: "/owner/rentals/r1",
    resortLabel: "Beach Club Villas",
    checkIn: "2027-02-01",
    checkOut: "2027-02-05",
    points: 26,
    basePayoutCents: 59800,
    bonusCents: 5200,
    totalPayoutCents: 65000,
    reservationStatus: "Completed",
    paymentStatus: "Partially paid",
    kind: "confirmed",
    paidBonusCents: 3640,
    awaitingBonusCents: 1560,
    isCancelled: false,
    hasRefundOrReversal: false,
  }],
};

describe("Founders bonus history presentation", () => {
  it("shows separate paid, awaiting, and estimated totals plus reservation detail", () => {
    render(<FoundersBonusHistory report={report} />);
    expect(screen.getByText("Founders bonuses paid").parentElement).toHaveTextContent("$36.40");
    expect(screen.getByText("Confirmed bonuses awaiting payment").parentElement).toHaveTextContent("$15.60");
    expect(screen.getByText("Estimated bonuses").parentElement).toHaveTextContent("$52.00");
    expect(screen.getByRole("heading", { name: "Beach Club Villas" })).toBeInTheDocument();
    expect(screen.getByText(/26 points/)).toBeInTheDocument();
    expect(screen.getByText("$598.00")).toBeInTheDocument();
    expect(screen.getByText("$52.00", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("$650.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View reservation details" })).toHaveAttribute("href", "/owner/rentals/r1");
  });

  it("uses wrapping mobile rows and responsive columns without a horizontal-scroll container", () => {
    const { container } = render(<FoundersBonusHistory report={report} />);
    const details = container.querySelector("dl");
    const link = screen.getByRole("link", { name: "View reservation details" });
    expect(details).toHaveClass("grid-cols-2");
    expect(details).toHaveClass("sm:grid-cols-4");
    expect(container.querySelector("article")).toHaveClass("min-w-0");
    expect(link).toHaveClass("min-h-10");
    expect(container.querySelector(".overflow-x-auto")).not.toBeInTheDocument();
  });

  it("prints unavailable values instead of converting unknown historical amounts to zero", () => {
    render(<FoundersBonusHistory report={{ ...report, paidCents: null, awaitingCents: null }} />);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2);
  });
});

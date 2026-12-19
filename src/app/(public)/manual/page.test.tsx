import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import ManualPage, { metadata } from "./page";

describe("DVC owners manual landing page", () => {
  test("renders the requested heading, verified topics, author introduction, and cover preview", () => {
    render(<ManualPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Your DVC Owners Manual" })).toBeInTheDocument();
    expect(screen.getByText(/A practical guide to understanding your points/)).toBeInTheDocument();
    expect(screen.getByText(/Use Year basics, banking windows/)).toBeInTheDocument();
    expect(screen.getByText(/2027 annual dues examples/)).toBeInTheDocument();
    expect(screen.getByText(/Four options for a year you cannot travel/)).toBeInTheDocument();
    expect(screen.getByText(/Cristiano and Fernanda have owned DVC points since 2012/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /DVC Owner’s Manual, 2027 Edition/ })).toBeInTheDocument();
  });

  test("both public download links point directly to the attached PDF without a login flow", () => {
    render(<ManualPage />);

    const downloads = screen.getAllByRole("link", { name: "Download the Free Manual" });
    expect(downloads).toHaveLength(2);
    for (const link of downloads) {
      expect(link).toHaveAttribute("href", "/manual/dvc-owners-manual-2027.pdf");
      expect(link).toHaveAttribute("download", "dvc-owners-manual-2027.pdf");
    }
  });

  test("publishes canonical and social metadata for the shareable route", () => {
    expect(metadata.alternates?.canonical).toBe("/manual");
    expect(metadata.openGraph).toMatchObject({
      url: "https://hannadvc.com/manual",
      images: [expect.objectContaining({ url: "/images/dvc-owners-manual-2027-cover.webp" })],
    });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
  });
});

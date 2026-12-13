import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import SiteFooter from "./SiteFooter";

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: ({ href, children, ...props }: { href: string; children: ReactNode; [key: string]: unknown }) =>
      createElement("a", { ...props, href }, children),
  };
});

vi.mock("next/image", async () => {
  const { createElement } = await import("react");
  return {
    default: ({ alt, ...props }: { alt: string; [key: string]: unknown }) =>
      createElement("img", { ...props, alt }),
  };
});

describe("SiteFooter legal entity disclosure", () => {
  it("shows the operator directly before the unchanged Disney disclaimer and current copyright", () => {
    render(<SiteFooter />);

    const legalDisclosure = screen.getByText((_, element) => element?.tagName === "P" && element.textContent?.includes("HannaDVC is operated by AlphaFlare LLC, a limited liability company registered in the State of Delaware, United States.") === true);
    expect(legalDisclosure.textContent).toContain("HannaDVC is operated by AlphaFlare LLC, a limited liability company registered in the State of Delaware, United States.");
    expect(legalDisclosure.textContent?.indexOf("HannaDVC is operated by AlphaFlare LLC")).toBeLessThan(legalDisclosure.textContent?.indexOf("HannaDVC is an independent vacation rental platform"));
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === `© ${new Date().getFullYear()} AlphaFlare LLC. All rights reserved. HannaDVC is operated by AlphaFlare LLC.`)).toBeInTheDocument();
  });
});

// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ReadyStaysSection from "./ReadyStaysSection";

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...props }, children) };
});

describe("ReadyStaysSection", () => {
  it("hides the featured section when live inventory is empty", () => {
    const { container } = render(
      <ReadyStaysSection title="Skip the wait" subtitle="Current stays" items={[]} layout="row" />,
    );

    expect(container.querySelector("section")).toBeNull();
    expect(screen.queryByText("Skip the wait")).not.toBeInTheDocument();
  });
});

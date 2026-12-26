/**
 * The Play Store build (`vite build --mode android`) defines __STORE_BUILD__ = true.
 * These tests run the same code with that flag on and prove no payment/upgrade steering is rendered.
 */
const flag = vi.hoisted(() => {
  (globalThis as unknown as { __STORE_BUILD__: boolean }).__STORE_BUILD__ = true;
  return true;
});

import { render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { CloudSyncCard } from "@/components/finance/CloudSyncCard";
import { computeEntitlement } from "@/lib/cloud-api";
import { describeCloudError, toCloudError } from "@/lib/cloud-codec";
import { STORE_BUILD, upgradeUrl } from "@/lib/platform";
import { useLedger } from "@/hooks/use-ledger";
import type { CloudState } from "@/hooks/use-cloud";

afterEach(() => vi.unstubAllEnvs());

const cloudState = (over: Partial<CloudState> = {}): CloudState =>
  ({
    status: "signed-out",
    user: null,
    entitlement: null,
    hasCloudBook: false,
    preferCloud: false,
    error: null,
    active: false,
    readOnly: false,
    api: null,
    bookId: null,
    sendCode: vi.fn(),
    verifyCode: vi.fn(),
    signOut: vi.fn(),
    ensureBook: vi.fn(),
    setPreferCloud: vi.fn(),
    refresh: vi.fn(),
    ...over,
  }) as CloudState;

const renderCard = (cloud: CloudState) => {
  const { result } = renderHook(() => useLedger());
  return render(<CloudSyncCard cloud={cloud} ledger={result.current} />);
};

const FORBIDDEN =
  /upgrade|zbook pro|pro plan|renew|subscribe|buy|price|checkout|₹\s?\d+\s*\/\s*mo/i;

describe("store build: no payment steering", () => {
  it("is the store build and ignores any checkout URL", () => {
    expect(flag && STORE_BUILD).toBe(true);
    vi.stubEnv("VITE_PRO_CHECKOUT_URL", "https://pay.example.com/zbook");
    expect(upgradeUrl()).toBe("");
  });

  it("signed-out card has neutral copy and keeps backup/restore + sign-in", () => {
    const { container } = renderCard(cloudState());
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(screen.getByRole("button", { name: /Download backup/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Restore from file/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Email me a sign-in code/ })).toBeInTheDocument();
  });

  it("lapsed plan: read-only message with no link and no pricing, even with a checkout URL set", () => {
    vi.stubEnv("VITE_PRO_CHECKOUT_URL", "https://pay.example.com/zbook");
    const { container } = renderCard(
      cloudState({
        status: "ready",
        readOnly: true,
        user: { id: "u", email: "me@example.com" },
        entitlement: computeEntitlement({ plan: "free", trial_ends_at: "2020-01-01T00:00:00Z" }),
      }),
    );
    expect(screen.getByText(/not active for this account/)).toBeInTheDocument();
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(screen.getByRole("button", { name: /Download backup/ })).toBeEnabled();
  });

  it("active Pro and trial states are described without brand/plan names", () => {
    const { container, rerender } = renderCard(
      cloudState({
        status: "ready",
        user: { id: "u", email: "me@example.com" },
        entitlement: computeEntitlement({ plan: "pro", pro_until: null, trial_ends_at: null }),
      }),
    );
    expect(container.textContent).toMatch(/Cloud Sync is active/);
    expect(container.textContent).not.toMatch(/zbook pro/i);
    rerender(<div />);
  });

  it("plan error (ZB002) message does not mention a plan to buy", () => {
    const msg = describeCloudError(toCloudError({ code: "ZB002", message: "x" }));
    expect(msg).toMatch(/not active for this account/);
    expect(msg).not.toMatch(FORBIDDEN);
  });
});

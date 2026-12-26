import { afterEach, describe, expect, it, vi } from "vitest";

const fs = vi.hoisted(() => ({ writeFile: vi.fn() }));
const share = vi.hoisted(() => ({ share: vi.fn() }));
vi.mock("@capacitor/filesystem", () => ({
  Filesystem: fs,
  Directory: { Cache: "CACHE" },
  Encoding: { UTF8: "utf8" },
}));
vi.mock("@capacitor/share", () => ({ Share: share }));

import { isNativeApp, upgradeUrl } from "@/lib/platform";
import { downloadJson } from "@/lib/backup";

type Win = { Capacitor?: { isNativePlatform: () => boolean } };
const setNative = (on: boolean) => {
  if (on) (window as unknown as Win).Capacitor = { isNativePlatform: () => true };
  else delete (window as unknown as Win).Capacitor;
};

afterEach(() => {
  setNative(false);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("platform detection", () => {
  it("is not native in a normal browser, native only when Capacitor says so", () => {
    expect(isNativeApp()).toBe(false);
    setNative(true);
    expect(isNativeApp()).toBe(true);
    (window as unknown as Win).Capacitor = {
      isNativePlatform: () => {
        throw new Error("boom");
      },
    };
    expect(isNativeApp()).toBe(false);
  });

  it("web build: only an https checkout URL is used", () => {
    expect(upgradeUrl()).toBe("");
    vi.stubEnv("VITE_PRO_CHECKOUT_URL", "https://pay.example.com/zbook");
    expect(upgradeUrl()).toBe("https://pay.example.com/zbook");
    vi.stubEnv("VITE_PRO_CHECKOUT_URL", "javascript:alert(1)");
    expect(upgradeUrl()).toBe("");
    vi.stubEnv("VITE_PRO_CHECKOUT_URL", "http://insecure.example.com");
    expect(upgradeUrl()).toBe("");
  });
});

describe("downloadJson", () => {
  it("browser: triggers a normal file download and never touches the native plugins", async () => {
    const urls: Blob[] = [];
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: (b: Blob) => (urls.push(b), "blob:x"),
      revokeObjectURL: () => undefined,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    await downloadJson("b.json", { a: 1 });
    expect(urls).toHaveLength(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(share.share).not.toHaveBeenCalled();
    click.mockRestore();
    vi.unstubAllGlobals();
  });

  it("Android app: writes to the cache folder and opens the share sheet", async () => {
    setNative(true);
    fs.writeFile.mockResolvedValue({ uri: "file:///cache/b.json" });
    share.share.mockResolvedValue({});
    await downloadJson("b.json", { a: 1 });
    expect(fs.writeFile).toHaveBeenCalledWith({
      path: "b.json",
      data: JSON.stringify({ a: 1 }, null, 2),
      directory: "CACHE",
      encoding: "utf8",
    });
    expect(share.share).toHaveBeenCalledWith(
      expect.objectContaining({ files: ["file:///cache/b.json"] }),
    );
  });

  it("Android app: closing the share sheet is not an error, a real failure is", async () => {
    setNative(true);
    fs.writeFile.mockResolvedValue({ uri: "file:///cache/b.json" });
    share.share.mockRejectedValueOnce(new Error("Share canceled"));
    await expect(downloadJson("b.json", {})).resolves.toBeUndefined();
    share.share.mockRejectedValueOnce(new Error("No app can handle this"));
    await expect(downloadJson("b.json", {})).rejects.toThrow(/No app/);
    fs.writeFile.mockRejectedValueOnce(new Error("disk full"));
    await expect(downloadJson("b.json", {})).rejects.toThrow(/disk full/);
  });
});

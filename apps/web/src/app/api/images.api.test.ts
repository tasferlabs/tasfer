import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.fn();
vi.mock("@/platform", () => ({ getPlatform: () => ({ assets: { store } }) }));

// What browser-image-compression does: a plain Blob with a name stuck on it.
vi.mock("browser-image-compression", () => ({
  default: async (file: File) =>
    Object.assign(new Blob(["small"], { type: "image/webp" }), {
      name: file.name,
    }),
}));

import { uploadImage } from "./images.api";

beforeEach(() => {
  store.mockReset();
  store.mockImplementation(async (file: File) => ({
    hash: "abc",
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
  }));
});

describe("uploadImage", () => {
  it("keeps the name of a compressed image as a real File", async () => {
    const large = new File([new Uint8Array(600 * 1024)], "photo.png", {
      type: "image/png",
    });

    const image = await uploadImage(large);

    // Only a File keeps its name when it is sent to the engine's worker.
    const stored = store.mock.calls[0][0];
    expect(stored).toBeInstanceOf(File);
    expect(stored.name).toBe("photo.png");
    expect(stored.type).toBe("image/webp");
    expect(image.url).toBe("abc");
  });
});

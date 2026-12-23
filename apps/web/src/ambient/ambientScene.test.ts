import { expect, it } from "vite-plus/test";

import { readAmbientScene, requestAmbientScene } from "./ambientScene";

it("shows the latest page's scene and falls back when it leaves", () => {
  expect(readAmbientScene()).toBeNull();
  const leaveChat = requestAmbientScene("quiet");
  const leaveDraft = requestAmbientScene("full");
  expect(readAmbientScene()).toBe("full");
  leaveDraft();
  expect(readAmbientScene()).toBe("quiet");
  leaveChat();
  expect(readAmbientScene()).toBeNull();
});

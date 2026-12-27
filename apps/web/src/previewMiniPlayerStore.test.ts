import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useDetachedPanelStore } from "./detachedPanels/detachedPanelStore";
import {
  browserMiniPlayerSource,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "./previewMiniPlayerStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const tabA = browserMiniPlayerSource("tab-a");
const tabB = browserMiniPlayerSource("tab-b");

beforeEach(() => {
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
  useDetachedPanelStore.setState({ byName: {} });
});

describe("previewMiniPlayerStore", () => {
  it("never floats a source that is open in its own window", () => {
    useDetachedPanelStore.getState().detach(refA, "browser:tab-a");
    usePreviewMiniPlayerStore.getState().open(refA, tabA);
    expect(
      selectThreadPreviewMiniPlayer(usePreviewMiniPlayerStore.getState().byThreadKey, refA),
    ).toBeNull();

    usePreviewMiniPlayerStore.getState().open(refA, tabB);
    expect(
      selectThreadPreviewMiniPlayer(usePreviewMiniPlayerStore.getState().byThreadKey, refA)?.source,
    ).toEqual(tabB);
  });
});

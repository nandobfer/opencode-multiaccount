import { Plugin } from "@opencode/plugin"
import { setupMultiaccount } from "./src/plugin/setup.ts"

export default Plugin.define({
  id: "opencode-multiaccount",
  setup: (ctx) => setupMultiaccount(ctx),
})

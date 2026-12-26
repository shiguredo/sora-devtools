import { assert, test } from "vite-plus/test";

import { formatChartUnixSecJst } from "./components/Sessions/chartFormat.ts";

test("formatChartUnixSecJst は JST の時刻を返す", () => {
  // 2024-01-01T00:00:00Z = 2024-01-01 09:00:00 JST
  assert.equal(formatChartUnixSecJst(1_704_067_200, false), "09:00:00");
});

test("formatChartUnixSecJst は日付付きも JST で返す", () => {
  assert.equal(formatChartUnixSecJst(1_704_067_200, true), "01/01 09:00:00");
});

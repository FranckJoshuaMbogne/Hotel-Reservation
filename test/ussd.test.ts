import { expect, test } from "vitest";
import { ussdFor } from "../src/shared/api";
import { buildUssd, splitUssd } from "../src/web/ussd";

test("début prérempli, code marchand à compléter, puis relecture du code enregistré", () => {
  expect(splitUssd("orange", undefined)).toEqual({ prefix: "#150*47*", merchantCode: "", custom: "" });
  const code = buildUssd("*126*4*", " 123456 ");
  expect(ussdFor(code, 1500)).toBe("*126*4*123456*1500#");
  expect(splitUssd("mtn", code)).toEqual({ prefix: "*126*4*", merchantCode: "123456", custom: "" });
  expect(buildUssd("#150*47", "9")).toBe("#150*47*9*{montant}#");
  expect(splitUssd("orange", "#150*47#").custom).toBe("#150*47#");
});

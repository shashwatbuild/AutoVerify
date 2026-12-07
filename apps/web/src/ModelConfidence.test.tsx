import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import ModelConfidence from "./ModelConfidence";
it("does not round a below-threshold score up to 90 or lose the review requirement", () => {
  const html=renderToStaticMarkup(createElement(ModelConfidence,{score:.89999}));
  expect(html).toContain("89.9%"); expect(html).toContain("Human review required");
});
it("keeps uncertain high scores and unavailable scores in human review", () => {
  expect(renderToStaticMarkup(createElement(ModelConfidence,{score:.98,needsReview:true}))).toContain("Human review required");
  expect(renderToStaticMarkup(createElement(ModelConfidence,{score:NaN}))).toContain("Unavailable");
  expect(renderToStaticMarkup(createElement(ModelConfidence,{score:.9}))).not.toContain("Human review required");
});

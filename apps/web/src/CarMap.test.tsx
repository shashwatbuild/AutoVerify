import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CarMap } from "./CarMap";
import { PANEL_CENTERS, PANEL_PATHS } from "./reportPanels";
import { ZONE_LABEL } from "./damageModel";

it("draws the report illustration once per map and tints only the parts with damage", () => {
  const html = renderToStaticMarkup(createElement(CarMap, {variant:"pattern", severity:{front:"high",left_front:"medium",right_rear:"low"}, label:"Damage map"}));
  expect([...html.matchAll(/<image /g)]).toHaveLength(1);
  expect(html).toContain("report-car-illustration.webp");
  for (const level of ["high", "medium", "low"]) expect(html).toContain(`dm-zone sev-${level}`);
  expect(html).not.toContain("clipPath");
  expect([...renderToStaticMarkup(createElement(CarMap, {variant:"blueprint", severity:{}, label:"Damage map"})).matchAll(/<image /g)]).toHaveLength(1);
});

it("has an outline and a dot position inside the picture for every part", () => {
  for (const zone of Object.keys(ZONE_LABEL) as (keyof typeof ZONE_LABEL)[]) {
    expect(PANEL_PATHS[zone].startsWith("M")).toBe(true);
    const [x, y] = PANEL_CENTERS[zone];
    expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(1024); expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(1536);
  }
});

it("places each dot at the traced centre of its part when counts are given", () => {
  const html = renderToStaticMarkup(createElement(Fragment, null, createElement(CarMap, {variant:"blueprint", severity:{}, counts:{front:1}, label:"Damage map"})));
  const [x, y] = PANEL_CENTERS.front;
  expect(html).toContain(`cx="${x * 244 / 1024}"`);
  expect(html).toContain(`cy="${y * 244 / 1024}"`);
});

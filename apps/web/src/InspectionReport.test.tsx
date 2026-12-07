import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import InspectionReport from "./InspectionReport";

it("uses three report tabs without additional content, footer navigation or preview identities", () => {
  const html = renderToStaticMarkup(createElement(InspectionReport, {
    shoots:[{id:"FRONT",shotCode:"FRONT",shotTitle:"Front",jobId:"j",sample:true,findings:[]}],
    decisions:{}, sample:true, onBack:()=>{}, photo:()=>null,
  }));
  expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
  expect(html).toContain('report-tab-pattern');
  expect(html).not.toContain('report-tab-notes');
  expect(html).not.toContain('ir-foot-nav');
  expect(html).not.toContain('DEMO');
  expect(html).not.toContain('Sample vehicle');
});

it("shows severity rather than repeating damage counts or inferred location bars", () => {
  const html = renderToStaticMarkup(createElement(InspectionReport, {
    initialTab:"pattern", shoots:[{id:"r",shotCode:"REAR_RIGHT_45",shotTitle:"Rear-right corner",jobId:"j",sample:true,findings:[{id:"d",shotCode:"REAR_RIGHT_45",shotTitle:"Rear-right corner",label:"DENT",confidence:0.7,bbox:{x:0.5,y:0.5,w:0.1,h:0.1},jobId:"j",sample:true}]}],
    decisions:{}, onBack:()=>{}, photo:()=>null,
  }));
  expect(html).toContain("Severity overview");
  expect(html).toContain("Highest estimated impact");
  expect(html).not.toContain("ir-bars");
  expect(html).not.toContain("ir-chips");
  expect(html).not.toContain("Most common");
  expect(html).not.toContain("damage identified");
});

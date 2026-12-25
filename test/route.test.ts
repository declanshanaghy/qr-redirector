import { describe, expect, it } from "vitest";
import { panelKey, parseRoute, type Route, routeHref, statsKey } from "../src/ui/app/route";
import { DEFAULT_VIEW_STATE } from "../src/ui/stats/view";

const PLAIN: Route = { linkId: null, view: DEFAULT_VIEW_STATE, panel: null };

describe("admin routes", () => {
  it("reads the plain page as no selection and no panel", () => {
    expect(parseRoute("", "")).toEqual(PLAIN);
    expect(routeHref(PLAIN)).toBe("/admin/");
  });

  it("round-trips the selected link, the window and the panel", () => {
    const route: Route = { linkId: 7, view: { days: 90, excludeBots: false }, panel: "edit" };
    expect(routeHref(route)).toBe("/admin/?link=7&days=90&excludeBots=false#edit");
    expect(parseRoute("?link=7&days=90&excludeBots=false", "#edit")).toEqual(route);
    expect(parseRoute("?link=7", "#new")).toEqual({ ...PLAIN, linkId: 7, panel: "new" });
    expect(routeHref({ ...PLAIN, panel: "new" })).toBe("/admin/#new");
  });

  it("ignores a junk link id and an edit panel with nothing to edit", () => {
    expect(parseRoute("?link=abc", "#edit")).toEqual(PLAIN);
    expect(parseRoute("?link=-3", "")).toEqual(PLAIN);
    expect(parseRoute("", "#edit").panel).toBeNull();
    expect(parseRoute("", "#elsewhere").panel).toBeNull();
  });

  it("names what the panel and the stats area hold", () => {
    expect(panelKey(PLAIN)).toBeNull();
    expect(panelKey({ ...PLAIN, panel: "new" })).toBe("new");
    expect(panelKey({ ...PLAIN, linkId: 7, panel: "edit" })).toBe("edit:7");
    expect(statsKey(PLAIN)).toBe("all|30|true");
    expect(statsKey({ ...PLAIN, linkId: 7, panel: "new" })).toBe("7|30|true");
    // Opening the panel alone must not ask for new numbers.
    expect(statsKey({ ...PLAIN, panel: "new" })).toBe(statsKey(PLAIN));
  });
});

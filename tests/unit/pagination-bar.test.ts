import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  PAGE_SIZE_OPTIONS,
  PaginationBar,
  advanceCursorStack,
  clampPageSize,
  computePageRange,
  computeTotalPages,
  createCursorStack,
  resolveCursorStack,
  retreatCursorStack,
} from "@/components/data/pagination-bar";

function findElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>>[] {
  const results: ReactElement<Record<string, unknown>>[] = [];
  const visit = (cur: ReactNode) => {
    if (Array.isArray(cur)) {
      for (const item of cur) visit(item);
      return;
    }
    if (!isValidElement(cur)) return;
    const el = cur as ReactElement<Record<string, unknown>>;
    if (predicate(el)) {
      results.push(el);
    }
    const children = el.props?.children as ReactNode;
    if (children !== undefined) {
      visit(children);
    }
  };
  visit(node);
  return results;
}

describe("PAGE_SIZE_OPTIONS & clampPageSize", () => {
  it("exposes supported page sizes", () => {
    expect(PAGE_SIZE_OPTIONS).toEqual([10, 25, 50]);
  });

  it("preserves valid page sizes", () => {
    expect(clampPageSize(10)).toBe(10);
    expect(clampPageSize(25)).toBe(25);
    expect(clampPageSize(50)).toBe(50);
  });

  it("falls back for invalid, missing, or unsupported values", () => {
    expect(clampPageSize(null)).toBe(25);
    expect(clampPageSize(undefined)).toBe(25);
    expect(clampPageSize(Number.NaN)).toBe(25);
    expect(clampPageSize(Number.POSITIVE_INFINITY)).toBe(25);
    expect(clampPageSize(0)).toBe(25);
    expect(clampPageSize(-10)).toBe(25);
    expect(clampPageSize(15)).toBe(25);
    expect(clampPageSize(100)).toBe(25);
    expect(clampPageSize(15, 10)).toBe(10);
    expect(clampPageSize(null, 50)).toBe(50);
  });
});

describe("computePageRange", () => {
  it("returns zeroes when itemCount is empty or negative", () => {
    expect(computePageRange(1, 25, 0)).toEqual({ start: 0, end: 0 });
    expect(computePageRange(2, 25, 0)).toEqual({ start: 0, end: 0 });
    expect(computePageRange(1, 10, -3)).toEqual({ start: 0, end: 0 });
  });

  it("computes page 1 full and partial ranges", () => {
    expect(computePageRange(1, 25, 25)).toEqual({ start: 1, end: 25 });
    expect(computePageRange(1, 25, 7)).toEqual({ start: 1, end: 7 });
  });

  it("computes page 2 partial ranges and custom sizes", () => {
    expect(computePageRange(2, 25, 12)).toEqual({ start: 26, end: 37 });
    expect(computePageRange(2, 10, 4)).toEqual({ start: 11, end: 14 });
    expect(computePageRange(3, 50, 50)).toEqual({ start: 101, end: 150 });
  });

  it("clamps non-positive page and pageSize defensively", () => {
    expect(computePageRange(0, 10, 5)).toEqual({ start: 1, end: 5 });
    expect(computePageRange(2, 0, 5)).toEqual({ start: 2, end: 6 });
  });
});

describe("computeTotalPages", () => {
  it("returns null for nullish or invalid inputs", () => {
    expect(computeTotalPages(null, 25)).toBeNull();
    expect(computeTotalPages(undefined, 25)).toBeNull();
    expect(computeTotalPages(Number.NaN, 25)).toBeNull();
    expect(computeTotalPages(-1, 25)).toBeNull();
    expect(computeTotalPages(10, 0)).toBeNull();
    expect(computeTotalPages(10, -5)).toBeNull();
    expect(computeTotalPages(10, Number.NaN)).toBeNull();
  });

  it("returns 0 for zero totalCount and ceils positive totals", () => {
    expect(computeTotalPages(0, 25)).toBe(0);
    expect(computeTotalPages(1, 10)).toBe(1);
    expect(computeTotalPages(10, 10)).toBe(1);
    expect(computeTotalPages(11, 10)).toBe(2);
    expect(computeTotalPages(25, 25)).toBe(1);
    expect(computeTotalPages(26, 25)).toBe(2);
    expect(computeTotalPages(51, 50)).toBe(2);
  });
});

describe("cursor stack transitions (including goFirst/reset semantics)", () => {
  it("initializes on page 1 with null cursor", () => {
    expect(createCursorStack("k1")).toEqual({
      key: "k1",
      stack: [null],
      index: 0,
    });
  });

  it("advances, retreats, and resets to page 1 cleanly", () => {
    const s0 = createCursorStack("k1");
    const s1 = advanceCursorStack(s0, "k1", "cur_1");
    expect(s1).toEqual({ key: "k1", stack: [null, "cur_1"], index: 1 });

    const s2 = advanceCursorStack(s1, "k1", "cur_2");
    expect(s2).toEqual({
      key: "k1",
      stack: [null, "cur_1", "cur_2"],
      index: 2,
    });

    const back1 = retreatCursorStack(s2, "k1");
    expect(back1).toEqual({
      key: "k1",
      stack: [null, "cur_1", "cur_2"],
      index: 1,
    });

    const back0 = retreatCursorStack(back1, "k1");
    expect(back0.index).toBe(0);
    expect(retreatCursorStack(back0, "k1")).toBe(back0);

    // goFirst calls createCursorStack(resetKey)
    const first = createCursorStack("k1");
    expect(first).toEqual({ key: "k1", stack: [null], index: 0 });
  });

  it("ignores empty nextCursor and replaces forward branch after retreat", () => {
    const s0 = createCursorStack("k1");
    expect(advanceCursorStack(s0, "k1", null)).toBe(s0);
    expect(advanceCursorStack(s0, "k1", undefined)).toBe(s0);
    expect(advanceCursorStack(s0, "k1", "")).toBe(s0);

    const s1 = advanceCursorStack(s0, "k1", "cur_1");
    const s2 = advanceCursorStack(s1, "k1", "cur_2");
    const back1 = retreatCursorStack(s2, "k1");
    const branch = advanceCursorStack(back1, "k1", "cur_2b");
    expect(branch).toEqual({
      key: "k1",
      stack: [null, "cur_1", "cur_2b"],
      index: 2,
    });
  });

  it("auto-resets when resetKey changes without mutating prior state", () => {
    const s0 = createCursorStack("filter=a");
    const s1 = advanceCursorStack(s0, "filter=a", "cur_1");

    expect(resolveCursorStack(s1, "filter=a")).toBe(s1);
    expect(resolveCursorStack(s1, "filter=b")).toEqual({
      key: "filter=b",
      stack: [null],
      index: 0,
    });
    expect(advanceCursorStack(s1, "filter=b", "cur_b1")).toEqual({
      key: "filter=b",
      stack: [null, "cur_b1"],
      index: 1,
    });
    expect(retreatCursorStack(s1, "filter=b")).toEqual({
      key: "filter=b",
      stack: [null],
      index: 0,
    });
    expect(s1.index).toBe(1);
    expect(s1.stack).toEqual([null, "cur_1"]);
  });
});

describe("PaginationBar rendering & First button behavior", () => {
  it("renders Page X of Y and Showing A–B of N when totalCount is known", () => {
    const html = renderToStaticMarkup(
      PaginationBar({
        page: 2,
        itemCount: 10,
        pageSize: 10,
        onPageSizeChange: () => {},
        canPrevious: true,
        canNext: true,
        onPrevious: () => {},
        onNext: () => {},
        onFirst: () => {},
        totalCount: 25,
      }),
    );

    expect(html).toContain("Showing 11–20 of 25");
    expect(html).toContain("Page 2 of 3");
    expect(html).toContain('aria-label="First page"');
    expect(html).toContain("First");
  });

  it("renders cursor-only Page X and Showing A–B without 'of N' when totalCount is omitted", () => {
    const html = renderToStaticMarkup(
      PaginationBar({
        page: 2,
        itemCount: 10,
        pageSize: 10,
        onPageSizeChange: () => {},
        canPrevious: true,
        canNext: true,
        onPrevious: () => {},
        onNext: () => {},
      }),
    );

    expect(html).toContain("Showing 11–20");
    expect(html).not.toContain("Showing 11–20 of");
    expect(html).toContain("Page 2");
    expect(html).not.toContain("Page 2 of");
    expect(html).not.toContain('aria-label="First page"');
  });

  it("sanitizes non-finite/negative totalCount and clamps page above totalPages", () => {
    for (const invalidTotal of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      const html = renderToStaticMarkup(
        PaginationBar({
          page: 2,
          itemCount: 10,
          pageSize: 10,
          onPageSizeChange: () => {},
          canPrevious: true,
          canNext: false,
          onPrevious: () => {},
          onNext: () => {},
          totalCount: invalidTotal,
        }),
      );

      expect(html).toContain("Showing 11–20");
      expect(html).not.toContain("of NaN");
      expect(html).not.toContain("of -1");
      expect(html).not.toContain("of Infinity");
      expect(html).toContain("Page 2");
      expect(html).not.toContain("Page 2 of");
    }

    const clampedHtml = renderToStaticMarkup(
      PaginationBar({
        page: 5,
        itemCount: 10,
        pageSize: 10,
        onPageSizeChange: () => {},
        canPrevious: true,
        canNext: false,
        onPrevious: () => {},
        onNext: () => {},
        totalCount: 10,
      }),
    );

    expect(clampedHtml).toContain("Page 1 of 1");
    expect(clampedHtml).not.toContain("Page 5 of 1");
  });

  it("wires First button disabled state and click handler", () => {
    const onFirstDisabled = vi.fn();
    const disabledTree = PaginationBar({
      page: 1,
      itemCount: 10,
      pageSize: 10,
      onPageSizeChange: () => {},
      canPrevious: false,
      canNext: true,
      onPrevious: () => {},
      onNext: () => {},
      onFirst: onFirstDisabled,
      totalCount: 25,
    });
    const disabledFirst = findElements(
      disabledTree,
      (el) => el.props["aria-label"] === "First page",
    );
    expect(disabledFirst).toHaveLength(1);
    expect(disabledFirst[0]?.props.disabled).toBe(true);

    const onFirstLoading = vi.fn();
    const loadingTree = PaginationBar({
      page: 2,
      itemCount: 10,
      pageSize: 10,
      onPageSizeChange: () => {},
      canPrevious: true,
      canNext: true,
      onPrevious: () => {},
      onNext: () => {},
      onFirst: onFirstLoading,
      loading: true,
      totalCount: 25,
    });
    const loadingFirst = findElements(
      loadingTree,
      (el) => el.props["aria-label"] === "First page",
    );
    expect(loadingFirst[0]?.props.disabled).toBe(true);

    const onFirstEnabled = vi.fn();
    const enabledTree = PaginationBar({
      page: 3,
      itemCount: 5,
      pageSize: 10,
      onPageSizeChange: () => {},
      canPrevious: true,
      canNext: false,
      onPrevious: () => {},
      onNext: () => {},
      onFirst: onFirstEnabled,
      totalCount: 25,
    });
    const enabledFirst = findElements(
      enabledTree,
      (el) => el.props["aria-label"] === "First page",
    );
    expect(enabledFirst[0]?.props.disabled).toBe(false);
    const onClick = enabledFirst[0]?.props.onClick as (() => void) | undefined;
    onClick?.();
    expect(onFirstEnabled).toHaveBeenCalledTimes(1);
  });
});

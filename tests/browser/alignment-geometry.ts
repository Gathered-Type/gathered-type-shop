import type { Page } from "@playwright/test";

export const alignmentWidths = [390, 768, 1024, 1280, 1440, 1920];

export async function measureAlignment(
  page: Page,
  surface: "staff" | "storefront" | "till" = "staff",
) {
  return page.evaluate(async (surface) => {
    await document.fonts.ready;
    // Let font metrics and focus/scroll after the last interaction settle.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const violations = new Set<string>();
    const tolerance = 1;
    const selector = (el: Element) =>
      el.hasAttribute("aria-label")
        ? `${el.localName}[aria-label=${JSON.stringify(el.getAttribute("aria-label"))}]`
        : el.id && !el.id.includes("_r_")
          ? `#${CSS.escape(el.id)}`
          : `${el.localName}${[...el.classList]
              .filter((s) => /^[\w-]+$/.test(s))
              .slice(0, 3)
              .map((s) => `.${s}`)
              .join("")}`;
    const report = (rule: string, el: Element, ...values: number[]) =>
      violations.add(
        `${rule} ${selector(el)} (${values.map((v) => v.toFixed(2)).join(", ")})`,
      );
    const box = (el: Element) => el.getBoundingClientRect();
    const center = (rect: DOMRect) => rect.top + rect.height / 2;
    const same = (a: number, b: number) => Math.abs(a - b) <= tolerance;
    const visible = (el: Element) => {
      const rect = box(el);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        getComputedStyle(el).visibility === "visible" &&
        !el.closest(
          "[hidden], .sr-only, [aria-hidden=true]:not(svg):not([data-slot=input-group-addon])",
        )
      );
    };
    const all = (query: string, root: ParentNode = document) =>
      [...root.querySelectorAll<HTMLElement>(query)].filter(visible);
    const contains = (outer: DOMRect, inner: DOMRect) =>
      outer.left <= inner.left + tolerance &&
      outer.right >= inner.right - tolerance &&
      outer.top <= inner.top + tolerance &&
      outer.bottom >= inner.bottom - tolerance;
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;

    const documentWidth = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > documentWidth + tolerance) {
      report(
        "page scroll width > viewport",
        document.documentElement,
        document.documentElement.scrollWidth,
        documentWidth,
      );
      for (const el of all(
        "main :is(p, strong, a, label, button, input, section)",
      )) {
        const rect = box(el);
        if (
          rect.right > documentWidth + tolerance &&
          !el.closest(".table-wrap, .book-steps ol, .book-section-nav")
        )
          report(
            "element right outside viewport",
            el,
            rect.right,
            documentWidth,
          );
      }
    }
    if (surface !== "staff") {
      const edge = (
        rule: string,
        element: Element,
        actual: number,
        expected: number,
      ) => {
        if (!same(actual, expected)) report(rule, element, actual, expected);
      };
      const horizontalBounds = (query: string, container?: string) => {
        for (const element of all(query)) {
          const outer = container ? element.closest(container) : null;
          const left = outer ? box(outer).left : 0;
          const right = outer ? box(outer).right : documentWidth;
          const rect = box(element);
          if (rect.left < left - tolerance || rect.right > right + tolerance)
            report(
              "horizontal bounds (left, right, min, max)",
              element,
              rect.left,
              rect.right,
              left,
              right,
            );
        }
      };
      const columns = (
        rowSelector: string,
        contentSelector: string,
        side: "left" | "right",
      ) => {
        for (const row of all(rowSelector)) {
          for (const element of all(contentSelector, row)) {
            const style = getComputedStyle(row);
            const inset =
              side === "left"
                ? parseFloat(style.paddingLeft) +
                  parseFloat(style.borderLeftWidth)
                : parseFloat(style.paddingRight) +
                  parseFloat(style.borderRightWidth);
            const expected =
              box(row)[side] + (side === "left" ? inset : -inset);
            edge(`row ${side} inset`, element, box(element)[side], expected);
          }
        }
      };

      horizontalBounds(
        ":is([role=dialog], [role=alertdialog], [role=listbox], [role=menu]):not([aria-hidden=true])",
      );
      if (surface === "storefront") {
        horizontalBounds(
          ".header :is(.wordmark, .header-search, nav), .site-footer :is(.footer-identity, .footer-links, .footer-bottom), main :is(.book, .cart-item, .order-summary, .checkout-submit, .order-receipt-preview)",
        );
        horizontalBounds(".human-check iframe", ".human-check");
        // Phones place search in its own row below the wordmark and navigation.
        const mark = all(".header > .wordmark")[0];
        for (const element of all(
          ".header > nav, .header nav > a, .header .browse-trigger, .header .header-search button",
        )) {
          const reference = element.closest(".header-search") || mark;
          if (reference)
            edge(
              "header control center",
              element,
              center(box(element)),
              center(box(reference)),
            );
        }
        for (const shelf of all(".books")) {
          const cards = all(":scope > .book", shelf);
          for (const [index, card] of cards.entries()) {
            const meta = card.querySelector(".book-meta");
            const title = meta?.querySelector("h3");
            const price = meta?.querySelector(".book-price");
            const action = meta?.querySelector(".catalog-buy");
            if (meta && title && price && action) {
              const gap = parseFloat(getComputedStyle(meta).rowGap);
              edge(
                "book price or action follows its title",
                card,
                Math.min(box(price).top, box(action).top),
                box(title).bottom + gap,
              );
            }
            const first = cards
              .slice(0, index)
              .find((other) => same(box(card).top, box(other).top));
            if (!first) continue;
            edge("book card height", card, box(card).height, box(first).height);
            for (const [selector, coordinate] of [
              [".book-cover", "height"],
              [".book-meta h3", "top"],
            ] as const) {
              const left = first.querySelector(selector);
              const next = card.querySelector(selector);
              if (left && next)
                edge(
                  `book row ${selector} ${coordinate}`,
                  next,
                  box(next)[coordinate],
                  box(left)[coordinate],
                );
            }
          }
        }
        const [identity, links] = all(
          ".footer-top > :is(.footer-identity, .footer-links)",
        );
        if (identity && links) {
          // The existing phone footer stacks its columns on the same left edge.
          const axis = documentWidth <= 760 ? "left" : "top";
          edge(
            `footer column ${axis}`,
            links,
            box(links)[axis],
            box(identity)[axis],
          );
        }
        if (documentWidth <= 500) {
          const [buy, save] = all(".product-actions > .ui-button");
          if (buy && save) {
            edge("purchase action top", save, box(save).top, box(buy).top);
            edge(
              "purchase action height",
              save,
              box(save).height,
              box(buy).height,
            );
          }
        }
        for (const control of all(":is(.cart-item, .cart-row) .text-button")) {
          const text = document.createRange();
          text.selectNodeContents(control);
          edge(
            "remove caption / book details inset",
            control,
            text.getBoundingClientRect().left,
            box(control.parentElement!).left,
          );
        }
        for (const [row, label, amount] of [
          [".totals > div", "dt", "dd"],
          [".receipt-lines > div", ":scope > span", ":scope > strong"],
          [".cart-item", "", ":scope > strong"],
        ]) {
          if (label) columns(row, label, "left");
          columns(row, amount, "right");
        }
        for (const field of all(
          "#checkout-form label:not(.radio), #checkout-form .ui-field",
        )) {
          const control = all(
            ":scope > :is(input:not([type=checkbox]), textarea, .ui-select-field)",
            field,
          )[0];
          if (!control) continue;
          const bounds = box(control);
          edge(
            "checkout field left / caption left",
            control,
            bounds.left,
            box(field).left,
          );
          for (const help of all(
            ":scope > :is(.ui-field-error, .ui-field-hint)",
            field,
          )) {
            edge(
              "checkout guidance left / field left",
              help,
              box(help).left,
              bounds.left,
            );
            if (overlap(box(help), bounds))
              report(
                "checkout guidance overlaps field",
                help,
                box(help).top,
                bounds.bottom,
              );
          }
        }
        const form = all("#checkout-form")[0];
        const summary = all(".order-summary")[0];
        if (
          form &&
          summary &&
          getComputedStyle(summary).position === "sticky" &&
          overlap(box(form), box(summary))
        ) {
          report(
            "sticky summary covers form",
            summary,
            box(summary).left,
            box(form).right,
          );
        }
      } else {
        horizontalBounds(
          ".scan, .sale-panel, .selection, .pos-header, .receipt-overlay, .pos-mobile-tabs",
        );
        for (const scan of all(".scan")) {
          const input = scan.querySelector("input")!;
          const icons = [...scan.querySelectorAll("svg")].filter(
            (icon) => box(icon).width > 0,
          );
          for (const icon of icons) {
            edge(
              "scan icon center / field center",
              icon,
              center(box(icon)),
              center(box(input)),
            );
            if (overlap(box(icon), box(input)))
              report(
                "scan icon overlaps editable field",
                icon,
                box(icon).right,
                box(input).left,
              );
          }
          if (icons.length !== 2)
            report(
              "expected search and barcode adornments",
              scan,
              icons.length,
              2,
            );
          else if (
            box(icons[0]).right > box(input).left + tolerance ||
            box(icons[1]).left < box(input).right - tolerance
          )
            report(
              "scan adornments should flank field",
              scan,
              box(icons[0]).right,
              box(input).left,
              box(input).right,
              box(icons[1]).left,
            );
        }
        for (const row of all(".sale-line-controls, .cash-fields")) {
          // Remove has its own 44px row underneath quantity and price.
          const cells = all(":scope > :not(.pos-remove-line)", row);
          for (const cell of cells.slice(1))
            edge(
              "sale/tender control center",
              cell,
              center(box(cell)),
              center(box(cells[0])),
            );
        }
        columns(".sale-line", ":scope > strong", "left");
        columns(".sale-line", ":scope > .sale-line-controls", "left");
        columns(
          ".sale-line-controls",
          ":scope > :is(span, .ui-select-field)",
          "right",
        );
        for (const control of all(
          ".rail button, .scan input, .sale-line :is(button, input, [role=combobox]), .cash-fields input",
        )) {
          const { width, height } = box(control);
          if (width < 44 - tolerance || height < 44 - tolerance)
            report("till touch target below 44px", control, width, height);
        }
        // Internal pane scrolling is intentional. Check the fixed phone rail's
        // reserved bottom space against its real rendered height.
        const rail = all(".rail")[0];
        const workspace = all(".pos")[0];
        if (rail && workspace && getComputedStyle(rail).position === "fixed") {
          const padding = parseFloat(getComputedStyle(workspace).paddingBottom);
          if (padding < box(rail).height - tolerance)
            report(
              "fixed rail height / reserved bottom space",
              rail,
              box(rail).height,
              padding,
            );
        }
      }
      return [...violations].sort();
    }

    const main = document.querySelector(".staff > main");
    const heading = main?.querySelector(".workspace-head h1");
    if (main && heading) {
      for (const content of all(
        ":scope > :not(header, .staff-modal, .staff-feedback)",
        main,
      )) {
        if (
          box(content).height <= 20 ||
          getComputedStyle(content).position === "fixed"
        )
          continue;
        const frame = box(main);
        const rect = box(content);
        if (!same(box(heading).left, rect.left))
          report(
            "title left / content left",
            content,
            box(heading).left,
            rect.left,
          );
        if (!same(rect.left - frame.left, frame.right - rect.right))
          report(
            "page left / right gutter",
            content,
            rect.left - frame.left,
            frame.right - rect.right,
          );
      }
    }

    const interactive =
      "button, a[href], input:not([type=hidden]), textarea, select, summary, [role=combobox]";
    for (const control of all(interactive)) {
      // Tables and step rails are keyboard-reachable horizontal scrolling regions.
      // Popup and dialog fit is measured against their own boundary below.
      if (
        control.closest(
          ".table-wrap, .book-steps ol, .book-section-nav, [role=dialog], [role=alertdialog], [role=listbox]",
        )
      )
        continue;
      const rect = box(control);
      if (rect.left < -tolerance || rect.right > documentWidth + tolerance)
        report(
          "control left / right outside viewport",
          control,
          rect.left,
          rect.right,
          documentWidth,
        );
    }

    const siblings = new Map<Element, Element[]>();
    for (const control of all(interactive)) {
      const parent = control.parentElement!;
      const group = siblings.get(parent) ?? [];
      for (const previous of group) {
        if (overlap(box(control), box(previous))) {
          const [input, toggle] = [control, previous].sort(
            (a, b) =>
              Number(b.matches("input[role=combobox]")) -
              Number(a.matches("input[role=combobox]")),
          );
          // A suggestion toggle may sit in the input's reserved end padding.
          if (
            input.matches("input[role=combobox]") &&
            toggle.matches("[data-slot=combobox-trigger]") &&
            getComputedStyle(toggle).position === "absolute" &&
            box(toggle).left >=
              box(input).right -
                Number.parseFloat(getComputedStyle(input).paddingRight) -
                tolerance
          )
            continue;
          report(
            `overlaps ${selector(previous)}`,
            control,
            box(control).left,
            box(control).top,
            box(previous).right,
            box(previous).bottom,
          );
        }
      }
      group.push(control);
      siblings.set(parent, group);
    }

    for (const icon of all(
      ".ui-button > svg, .ui-select-trigger > svg, .ui-date-trigger > svg, [data-slot=input-group-addon] > svg, .customer-toolbar > label svg, .catalog-search > svg",
    )) {
      const owner = icon.closest(
        ".ui-button, .ui-select-trigger, .ui-date-trigger, [data-slot=input-group], label, .catalog-search",
      )!;
      const bounds = box(icon);
      const field = owner.querySelector("input");
      const reference =
        field && !owner.matches("[data-slot=input-group]")
          ? box(field)
          : box(owner);
      if (!contains(reference, bounds))
        report(
          "icon left/top/right/bottom outside control",
          icon,
          bounds.left,
          bounds.top,
          bounds.right,
          bounds.bottom,
          reference.left,
          reference.top,
          reference.right,
          reference.bottom,
        );
      // Attachment actions have an icon beside the title, with help on its own row.
      const caption = owner.closest(".book-files-add")
        ? owner.querySelector("strong")
        : null;
      const iconCenter = center(caption ? box(caption) : reference);
      if (!same(center(bounds), iconCenter))
        report(
          "icon center / label or control center",
          owner,
          center(bounds),
          iconCenter,
        );
      // Addons and controls occupy separate flex slots inside the same border.
      const input = owner.querySelector("[data-slot=input-group-control]");
      if (input && overlap(box(input), bounds))
        report(
          "addon overlaps editable field",
          icon,
          bounds.right,
          box(input).left,
        );
    }

    for (const group of all("[data-slot=input-group]")) {
      const input = group.querySelector("[data-slot=input-group-control]");
      if (!input) continue;
      for (const part of all(":scope > [data-slot=input-group-addon]", group)) {
        if (!contains(box(group), box(part)) || overlap(box(part), box(input)))
          report(
            "input group addon left / right vs input left / right",
            part,
            box(part).left,
            box(part).right,
            box(input).left,
            box(input).right,
          );
      }
    }

    for (const option of all(".tax-mode")) {
      const title = option.querySelector("strong");
      const helpId = option
        .querySelector("input")
        ?.getAttribute("aria-describedby");
      const help = helpId && document.getElementById(helpId);
      if (title && help) {
        const gap = box(help).top - box(title).bottom;
        if (!same(gap, 4))
          report("tax caption / help gap vs 4px", option, gap, 4);
      }
    }

    for (const field of all(".receipt-settings-form label")) {
      const caption = field.querySelector(".ui-field-heading");
      const input = field.querySelector("input");
      const help = field.querySelector(".muted");
      if (
        caption &&
        input &&
        help &&
        box(help).top < box(input).bottom - tolerance
      )
        report(
          "receipt help top / field bottom",
          field,
          box(help).top,
          box(input).bottom,
        );
    }

    const rows =
      ".customer-toolbar, .catalog-toolbar, .staff-filters, .staff-date-presets, .staff-filter-controls, .analytics-filters, .staff-add, .inline-fields";
    const rowControls =
      ".ui-input:not([type=checkbox], [type=radio]), .ui-select-trigger, .ui-date-trigger, .ui-button, [data-slot=input-group]";
    for (const row of all(rows)) {
      const controls = all(rowControls, row).filter(
        (el) =>
          el.closest(rows) === row &&
          !el.parentElement?.closest("[data-slot=input-group]") &&
          !el.closest(".calendar, [role=listbox]"),
      );
      const lines: HTMLElement[][] = [];
      for (const control of controls) {
        const rect = box(control);
        if (rect.height < 44 - tolerance || rect.width < 44 - tolerance)
          report(
            "44px target width / height",
            control,
            rect.width,
            rect.height,
          );
        const line = lines.find((line) =>
          line.some((other) => {
            const candidate = box(other);
            return (
              Math.min(candidate.bottom, rect.bottom) -
                Math.max(candidate.top, rect.top) >
              Math.min(candidate.height, rect.height) / 2
            );
          }),
        );
        if (line) line.push(control);
        else lines.push([control]);
      }
      for (const line of lines) {
        const first = box(line[0]);
        for (const control of line.slice(1)) {
          const rect = box(control);
          if (
            !same(first.top, rect.top) ||
            !same(first.height, rect.height) ||
            !same(center(first), center(rect))
          )
            report(
              `row top / height / center vs ${selector(line[0])} in ${selector(row)}`,
              control,
              rect.top,
              rect.height,
              center(rect),
              first.top,
              first.height,
              center(first),
            );
        }
      }
    }

    function textBounds(cell: Element) {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let firstLine: DOMRect | undefined;
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const words = node.textContent?.trim();
        if (!words || !node.parentElement || !visible(node.parentElement))
          continue;
        const range = new Range();
        const start = node.textContent!.indexOf(words);
        range.setStart(node, start);
        range.setEnd(node, start + words.length);
        for (const rect of range.getClientRects()) {
          if (!rect.width || !rect.height) continue;
          if (!firstLine) firstLine = rect;
          else if (!same(center(firstLine), center(rect))) return firstLine;
          else {
            const left = Math.min(firstLine.left, rect.left);
            const right = Math.max(firstLine.right, rect.right);
            firstLine = new DOMRect(
              left,
              firstLine.top,
              right - left,
              firstLine.height,
            );
          }
        }
      }
      return firstLine;
    }

    function cellContent(cell: HTMLTableCellElement) {
      const first = cell.firstElementChild;
      const button = first?.matches(".ui-button")
        ? first
        : first?.firstElementChild;
      if (button?.matches(".ui-button")) {
        const style = getComputedStyle(button);
        // A filled or outlined action aligns its visible border box.
        if (
          Number.parseFloat(style.borderLeftWidth) > 0 ||
          style.backgroundColor !== "rgba(0, 0, 0, 0)"
        )
          return box(button);
      }
      return textBounds(cell);
    }

    for (const table of all(".table-wrap table")) {
      if (
        !(table instanceof HTMLTableElement) ||
        table.tHead?.rows.length !== 1
      )
        continue;
      const headers = [...table.tHead.rows[0].cells];
      if (!headers.every((header) => visible(header) && header.colSpan === 1))
        continue;
      for (const body of table.tBodies)
        for (const row of body.rows) {
          if (
            row.cells.length !== headers.length ||
            [...row.cells].some((cell) => cell.colSpan !== 1)
          )
            continue;
          for (const [index, cell] of [...row.cells].entries()) {
            const header = headers[index];
            const headerStyle = getComputedStyle(header);
            const cellStyle = getComputedStyle(cell);
            const right = ["right", "end"].includes(headerStyle.textAlign);
            const headerText = textBounds(header);
            const text = cellContent(cell);
            if (!headerText || !text) continue;
            const expected = right ? headerText.right : headerText.left;
            const actual = right ? text.right : text.left;
            if (!same(expected, actual))
              report(
                `column ${header.textContent?.trim()} ${right ? "right" : "left"} header / body in ${selector(table)}`,
                cell,
                expected,
                actual,
              );
            if (
              /^[\s$៛€£+−-]*\d[\d,.\s]*%?$/.test(cell.textContent ?? "") &&
              !cellStyle.fontVariantNumeric.includes("tabular-nums") &&
              !cellStyle.fontFeatureSettings.includes("tnum")
            )
              report(
                `numeric column ${header.textContent?.trim()} lacks tabular figures in ${selector(table)}`,
                cell,
                index + 1,
              );
          }
        }
    }

    for (const group of all(
      ".staff-summary, .analytics-metrics, .sales-report-totals, .support-totals, .resellers-metrics",
    )) {
      const tiles = [...group.children].filter(visible);
      for (const [index, tile] of tiles.entries()) {
        const first = tiles
          .slice(0, index)
          .find((other) => same(box(other).top, box(tile).top));
        if (!first) continue;
        const a = box(first),
          b = box(tile);
        if (!same(a.height, b.height))
          report("tile height / first height", tile, b.height, a.height);
        // Analytics pads the internal separators and leaves its outer edges flush.
        const padding = (el: Element) => {
          const style = getComputedStyle(el);
          return group.matches(".analytics-metrics")
            ? `${style.paddingTop} ${style.paddingBottom}`
            : style.padding;
        };
        if (padding(tile) !== padding(first))
          report(
            `tile padding ${padding(tile)} differs from ${padding(first)}`,
            tile,
          );
        const firstValue = first.querySelector("dd, strong");
        const value = tile.querySelector("dd, strong");
        if (value && firstValue && !same(box(value).top, box(firstValue).top))
          report(
            "tile value top / first value top",
            value,
            box(value).top,
            box(firstValue).top,
          );
      }
      const horizontalGap = Number.parseFloat(
        getComputedStyle(group).columnGap,
      );
      if (horizontalGap % 4)
        report("repeated tile gap is off the 4px scale", group, horizontalGap);
      for (const [index, tile] of tiles.entries()) {
        const previous = tiles[index - 1];
        if (!previous || !same(box(previous).top, box(tile).top)) continue;
        const gap = box(tile).left - box(previous).right;
        if (!same(gap, horizontalGap))
          report("tile gap / declared gap", group, gap, horizontalGap);
      }
    }

    for (const element of all(
      ".ui-button, .staff-card, .customer-heading, .workspace-head h1, .workspace-head p, .resellers-wizard, .staff-dialog-header h2",
    )) {
      const style = getComputedStyle(element);
      // A select's single-line value is intentionally ellipsized, with the full
      // value available in the popup. Do not treat the input's native scroll as clipping.
      if (
        element.matches(".ui-select-trigger") ||
        style.textOverflow === "ellipsis"
      )
        continue;
      if (element.scrollWidth > element.clientWidth + tolerance)
        report(
          "content scroll width / available width",
          element,
          element.scrollWidth,
          element.clientWidth,
        );
    }
    for (const popup of all(
      "[role=dialog], [role=alertdialog], .ui-select-content, .ui-date-popover, .ui-combobox-content",
    )) {
      const rect = box(popup);
      if (rect.left < -tolerance || rect.right > documentWidth + tolerance)
        report(
          "popup left / right outside viewport",
          popup,
          rect.left,
          rect.right,
          documentWidth,
        );
    }
    return [...violations].sort();
  }, surface);
}

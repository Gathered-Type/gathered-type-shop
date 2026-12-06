/*!
 * ISC License
 *
 * Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026.
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * ---
 *
 * The MIT License (MIT) (for portions derived from Feather)
 *
 * Copyright (c) 2013-2026 Cole Bemis
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { createLucideIcon } from "lucide-react";

// Keep the approved shop artwork for the six glyphs redrawn in Lucide 1.
export const BookOpen = /* @__PURE__ */ createLucideIcon("BookOpen", [
  ["path", { key: "1", d: "M12 7v14" }],
  [
    "path",
    {
      key: "2",
      d: "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
    },
  ],
]);

export const BookOpenCheck = /* @__PURE__ */ createLucideIcon("BookOpenCheck", [
  ["path", { key: "1", d: "M12 21V7" }],
  ["path", { key: "2", d: "m16 12 2 2 4-4" }],
  [
    "path",
    {
      key: "3",
      d: "M22 6V4a1 1 0 0 0-1-1h-5a4 4 0 0 0-4 4 4 4 0 0 0-4-4H3a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h6a3 3 0 0 1 3 3 3 3 0 0 1 3-3h6a1 1 0 0 0 1-1v-1.3",
    },
  ],
]);

export const CalendarDays = /* @__PURE__ */ createLucideIcon("CalendarDays", [
  ["path", { key: "1", d: "M8 2v4" }],
  ["path", { key: "2", d: "M16 2v4" }],
  ["rect", { key: "3", width: "18", height: "18", x: "3", y: "4", rx: "2" }],
  ["path", { key: "4", d: "M3 10h18" }],
  ["path", { key: "5", d: "M8 14h.01" }],
  ["path", { key: "6", d: "M12 14h.01" }],
  ["path", { key: "7", d: "M16 14h.01" }],
  ["path", { key: "8", d: "M8 18h.01" }],
  ["path", { key: "9", d: "M12 18h.01" }],
  ["path", { key: "10", d: "M16 18h.01" }],
]);

export const ChartNoAxesCombined = /* @__PURE__ */ createLucideIcon(
  "ChartNoAxesCombined",
  [
    ["path", { key: "1", d: "M12 16v5" }],
    ["path", { key: "2", d: "M16 14v7" }],
    ["path", { key: "3", d: "M20 10v11" }],
    [
      "path",
      {
        key: "4",
        d: "m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15",
      },
    ],
    ["path", { key: "5", d: "M4 18v3" }],
    ["path", { key: "6", d: "M8 14v7" }],
  ],
);

export const CircleCheck = /* @__PURE__ */ createLucideIcon("CircleCheck", [
  ["circle", { key: "1", cx: "12", cy: "12", r: "10" }],
  ["path", { key: "2", d: "m9 12 2 2 4-4" }],
]);

export const WalletCards = /* @__PURE__ */ createLucideIcon("WalletCards", [
  ["rect", { key: "1", width: "18", height: "18", x: "3", y: "3", rx: "2" }],
  ["path", { key: "2", d: "M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2" }],
  [
    "path",
    {
      key: "3",
      d: "M3 11h3c.8 0 1.6.3 2.1.9l1.1.9c1.6 1.6 4.1 1.6 5.7 0l1.1-.9c.5-.5 1.3-.9 2.1-.9H21",
    },
  ],
]);

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Button } from "../../src/components/ui/button";
import { Combobox, ComboboxInput } from "../../src/components/ui/combobox";
import { SelectField } from "../../src/components/ui/select-field";

test("the shop Combobox renders a named, collapsed input on the server", () => {
  const search = renderToStaticMarkup(
    createElement(Combobox<string>, {
      inputValue: "សៀវភៅ",
      open: false,
      items: [],
      itemToStringLabel: String,
      isItemEqualToValue: Object.is,
      onInputValueChange: () => {},
      onOpenChange: () => {},
      onValueChange: () => {},
      children: createElement(ComboboxInput, { "aria-label": "Find a book" }),
    }),
  );
  expect(search).toContain('role="combobox"');
  expect(search).toContain('aria-expanded="false"');
  expect(search).toContain('aria-label="Find a book"');
  expect(search).toContain('value="សៀវភៅ"');
});

test("adapters retain native form and link markup on the server", () => {
  const form = renderToStaticMarkup(
    createElement(
      "form",
      {},
      createElement(SelectField, {
        "aria-label": "Pick a book",
        name: "book",
        defaultValue: "",
        required: true,
        children: createElement("option", { value: "" }, "Choose a book"),
      }),
      createElement(Button, { name: "submit", value: "save" }, "Save"),
    ),
  );
  expect(form).toContain('role="combobox"');
  expect(form).toContain('name="book"');
  expect(form).toContain('required=""');
  expect(form.match(/name="book"/g)).toHaveLength(1);
  expect(form).toMatch(/<button(?![^>]*type="button")[^>]*name="submit"/);
  const link = renderToStaticMarkup(
    createElement(Button, {
      asChild: true,
      className: "fixture-link",
      children: createElement(
        "a",
        { href: "/staff", className: "child-class" },
        "Staff",
      ),
    }),
  );
  expect(link).toMatch(/^<a /);
  expect(link).toContain('href="/staff"');
  expect(link).toContain("fixture-link child-class");
});

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { expect, test } from "vitest";

const loadingText = /^(?:loading\b|កំពុងផ្ទុក)/iu;
const pendingButtons = new Set(["button", "Button", "PendingButton"]);

function directText(node: ts.Node): string[] {
  if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text];
  if (ts.isParenthesizedExpression(node)) return directText(node.expression);
  if (ts.isConditionalExpression(node))
    return [...directText(node.whenTrue), ...directText(node.whenFalse)];
  if (
    ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(node.operatorToken.kind)
  )
    return [...directText(node.left), ...directText(node.right)];
  return [];
}

function violations(source: string, file: string) {
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const matches: string[] = [];
  function visit(node: ts.Node) {
    const text = ts.isJsxText(node)
      ? directText(node)
      : ts.isJsxExpression(node) &&
          !ts.isJsxAttribute(node.parent) &&
          node.expression
        ? directText(node.expression)
        : [];
    if (
      text.some((part) => loadingText.test(part.trim())) &&
      !(
        ts.isJsxElement(node.parent) &&
        pendingButtons.has(node.parent.openingElement.tagName.getText(parsed))
      )
    ) {
      const { line } = parsed.getLineAndCharacterOfPosition(
        node.getStart(parsed),
      );
      matches.push(`${file}:${line + 1}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return matches;
}

function scan(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return scan(file);
    if (!file.endsWith(".tsx") || file === "src/components/ui/loading.tsx")
      return [];
    return violations(readFileSync(file, "utf8"), file);
  });
}

test("application loading announcements use the shared loading region", () => {
  expect(scan("src")).toEqual([]);
});

test("recognizes direct and localized loading text while permitting labels and pending buttons", () => {
  expect(
    violations('<p role="status">Loading {label}…</p>', "example.tsx"),
  ).toHaveLength(1);
  expect(
    violations('<p>{km ? "កំពុងផ្ទុក…" : "Wait"}</p>', "example.tsx"),
  ).toHaveLength(1);
  expect(
    violations('<LoadingRegion label="Loading…" />', "example.tsx"),
  ).toEqual([]);
  expect(
    violations(
      '<Button>{busy ? "Loading…" : "Load more"}</Button>',
      "example.tsx",
    ),
  ).toEqual([]);
});

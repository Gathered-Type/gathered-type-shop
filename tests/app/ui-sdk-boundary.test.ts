import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "@typescript/typescript6";
import { expect, test } from "vitest";

const retiredPackage = /^(?:@radix-ui\/|@base-ui\/|react-day-picker(?:\/|$))/;
const sdkPackage = /^@ui-sdk\//;
const excludedEntry =
  /^@ui-sdk\/[^/]+\/(?:agent|agents|observe|webmcp|web-mcp|history|internal)(?:[./-]|$)/i;
const testEntry = /^@ui-sdk\/[^/]+\/testing$/;
const excludedNames = new Set(["registerTools", "createAgent"]);
const cssImports = /@(?:import|use|forward)\s+(?:url\(\s*)?["']([^"']+)["']/g;

function repositorySources() {
  return execFileSync(
    "git",
    [
      "-C",
      process.cwd(),
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z", "--", "src", "tools", "tests",
    ],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter((path) => /\.(?:[cm]?[jt]sx?|css|scss|sass|less)$/.test(path));
}

test("only shop wrappers import UI SDK and retired UI libraries stay out of the repository", () => {
  const violations: string[] = [];
  for (const path of repositorySources()) {
    const wrapper =
      path.startsWith("src/components/ui/") ||
      path === "src/components/staff-dialog.tsx";
    const source = readFileSync(path, "utf8");
    const app = path.startsWith("src/");
    function disallowed(specifier: string) {
      if (retiredPackage.test(specifier)) return true;
      if (!sdkPackage.test(specifier)) return false;
      if (testEntry.test(specifier)) return !path.startsWith("tests/");
      return !wrapper || excludedEntry.test(specifier);
    }
    if (/\.(?:css|scss|sass|less)$/.test(path)) {
      for (const entry of source.matchAll(cssImports)) {
        if (disallowed(entry[1])) violations.push(`${path} ${entry[1]}`);
      }
      continue;
    }
    const file = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    function report(node: ts.Node, detail: string) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
      violations.push(`${path}:${line + 1} ${detail}`);
    }
    function checkImport(node: ts.Node | undefined) {
      if (node && ts.isStringLiteralLike(node) && disallowed(node.text)) {
        report(node, node.text);
      }
    }
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        checkImport(node.moduleSpecifier);
      } else if (
        app &&
        (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) &&
        excludedNames.has((node.propertyName ?? node.name).text)
      ) {
        report(node, (node.propertyName ?? node.name).text);
      } else if (ts.isExternalModuleReference(node)) {
        checkImport(node.expression);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument)
      ) {
        checkImport(node.argument.literal);
      } else if (ts.isCallExpression(node)) {
        const target = node.expression;
        const name = ts.isIdentifier(target)
          ? target.text
          : ts.isPropertyAccessExpression(target)
            ? target.name.text
            : ts.isElementAccessExpression(target) &&
                ts.isStringLiteralLike(target.argumentExpression)
              ? target.argumentExpression.text
              : "";
        if (app && excludedNames.has(name)) report(node, name);
        if (target.kind === ts.SyntaxKind.ImportKeyword || name === "require") {
          checkImport(node.arguments[0]);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(violations).toEqual([]);
});

test("the offline POS only reaches local, bundled SDK control entries", () => {
  const bundledSdkEntries = new Set([
    "@ui-sdk/react/combobox",
    "@ui-sdk/react/primitive",
    "@ui-sdk/react/select",
  ]);
  const all = new Set(
    repositorySources().filter((path) => path.startsWith("src/")),
  );
  const roots = [...all].filter((path) => path.startsWith("src/pos/"));
  const paths = new Map(roots.map((root) => [root, root]));
  const violations: string[] = [];
  for (const [path, chain] of paths) {
    const source = readFileSync(path, "utf8");
    const imports = path.endsWith(".css")
      ? [...source.matchAll(cssImports)].map((entry) => entry[1])
      : ts
          .preProcessFile(source, true, true)
          .importedFiles.map((entry) => entry.fileName);

    for (const specifier of imports) {
      if (
        /^(?:https?:)?\/\//i.test(specifier) ||
        (specifier.startsWith("@ui-sdk/") && !bundledSdkEntries.has(specifier))
      ) {
        violations.push(`${chain} → ${specifier}`);
        continue;
      }
      const base = specifier.startsWith("@/")
        ? join("src", specifier.slice(2))
        : specifier.startsWith(".")
          ? join(dirname(path), specifier)
          : null;
      if (!base) continue;
      const dependency = [
        base,
        ...[".ts", ".tsx", ".js", ".jsx", ".mjs"].flatMap((extension) => [
          base + extension,
          join(base, `index${extension}`),
        ]),
      ].find((candidate) => all.has(candidate));
      if (dependency && !paths.has(dependency))
        paths.set(dependency, `${chain} → ${dependency}`);
    }
  }
  expect(violations).toEqual([]);
});

test("UI SDK React and Core use matching exact dependency pins", () => {
  const { dependencies } = JSON.parse(readFileSync("package.json", "utf8"));
  expect(dependencies["@ui-sdk/core"]).toMatch(
    /^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?$/,
  );
  expect(dependencies["@ui-sdk/react"]).toBe(dependencies["@ui-sdk/core"]);
});

// TEST-ONLY. Lets `node --test` import this project's .jsx files without
// a bundler, so pages can be rendered with react-dom/server.
//
// Why this exists: the Vite/Rolldown build is the real toolchain, but its
// native binary can't always be installed (e.g. offline sandboxes), and no
// JSX transformer is a dependency. @babel/parser/traverse/generator/types
// are already installed (ESLint depends on them), so JSX is rewritten to
// createElement calls with those. Nothing here ships in the app.
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;
const generate = require("@babel/generator").default;
const t = require("@babel/types");

const jsxName = (name) => {
  if (t.isJSXIdentifier(name)) {
    return t.react.isCompatTag(name.name) ? t.stringLiteral(name.name) : t.identifier(name.name);
  }
  if (t.isJSXMemberExpression(name)) {
    const toMember = (n) =>
      t.isJSXIdentifier(n)
        ? t.identifier(n.name)
        : t.memberExpression(toMember(n.object), t.identifier(n.property.name));
    return toMember(name);
  }
  throw new Error("Unsupported JSX name: " + name.type);
};

const buildProps = (attributes) =>
  attributes.map((attr) => {
    if (t.isJSXSpreadAttribute(attr)) return t.spreadElement(attr.argument);
    const key = attr.name.name;
    let value = attr.value;
    if (value === null) value = t.booleanLiteral(true);
    else if (t.isJSXExpressionContainer(value)) value = value.expression;
    return t.objectProperty(t.isValidIdentifier(key, false) ? t.identifier(key) : t.stringLiteral(key), value);
  });

const call = (type, props, children) =>
  t.callExpression(t.identifier("__h"), [
    type,
    props.length ? t.objectExpression(props) : t.nullLiteral(),
    ...children,
  ]);

export const transformJsx = (code, filename) => {
  const ast = parser.parse(code, { sourceType: "module", plugins: ["jsx"], sourceFilename: filename });

  traverse(ast, {
    JSXElement: {
      exit(p) {
        const { openingElement } = p.node;
        p.replaceWith(
          call(jsxName(openingElement.name), buildProps(openingElement.attributes), t.react.buildChildren(p.node))
        );
      },
    },
    JSXFragment: {
      exit(p) {
        p.replaceWith(call(t.identifier("__F"), [], t.react.buildChildren(p.node)));
      },
    },
  });

  const out = generate(ast, {}, code).code;
  return `import __React from "react";\nconst __h = __React.createElement, __F = __React.Fragment;\n${out}`;
};

export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    const candidates = [base, `${base}.jsx`, `${base}.js`, path.join(base, "index.jsx"), path.join(base, "index.js")];
    for (const candidate of candidates) {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith(".jsx")) {
    const file = fileURLToPath(url);
    return { format: "module", source: transformJsx(readFileSync(file, "utf8"), file), shortCircuit: true };
  }
  return nextLoad(url, context);
}

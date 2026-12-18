import ts from "typescript";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
const manifest = JSON.parse(await readFile("src/design/source.json"));
for (const [file, source, digest] of manifest.assets) {
  for (const path of [
    "src/design/" + file,
    ...(process.argv[2] ? [process.argv[2] + "/" + source] : []),
  ]) {
    if (
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex") !== digest
    )
      throw Error("设计文件变更 " + path);
  }
}
const upstream = process.argv[2];
const snapshots = new Set(
  manifest.assets
    .map(([file]) => file)
    .filter((file) => file.startsWith("components/ui/")),
);
const imported = new Set();
if (upstream) {
  const css = async (path) =>
    (await readFile(path, "utf8"))
      .replaceAll("\r\n", "\n")
      .match(/@custom-variant dark [\s\S]*?@theme inline \{[\s\S]*?\n\}/)?.[0];
  const theme = await css("src/design/theme.css");
  if (!theme || theme !== (await css(upstream + "/preview/shadcn.css")))
    throw Error("本地主题映射与设计系统不一致");
  for (const name of await readdir(
    upstream + "/preview/shadcn/components/ui",
  )) {
    if (name.endsWith(".tsx") && !snapshots.has("components/ui/" + name))
      throw Error("设计系统新增组件待核对 " + name);
  }
}
const native = new Set(
  "button input label select option optgroup textarea datalist meter progress dialog details summary table caption col colgroup thead tbody tfoot tr th td fieldset legend hr".split(
    " ",
  ),
);
const violations = [];
for (const file of await readdir("src", { recursive: true })) {
  const name = file.replaceAll("\\", "/");
  if (!/\.[jt]sx?$/.test(name) || snapshots.has(name.replace(/^design\//, "")))
    continue;
  const path = "src/" + name;
  const tree = ts.createSourceFile(
    path,
    await readFile(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  function fail(node, msg) {
    violations.push(
      path +
        ":" +
        (tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1) +
        " " +
        msg,
    );
  }
  function check(node) {
    if (ts.isImportDeclaration(node)) {
      const id = node.moduleSpecifier.text;
      if (id.startsWith("@/components/ui/")) {
        const snapshot = id.slice(2) + ".tsx";
        if (!snapshots.has(snapshot)) fail(node, "组件没有登记上游哈希 " + id);
        if (!node.importClause?.isTypeOnly) imported.add(snapshot);
      }
      if (id === "radix-ui" || id.startsWith("@radix-ui/"))
        fail(node, "必须经逐科组件使用 Radix");
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      if (native.has(tag) || (tag === "form" && name !== "ui.tsx"))
        fail(node, "应使用逐科组件 <" + tag + ">");
      if (/^[a-z]/.test(tag))
        for (const attr of node.attributes.properties) {
          if (
            ts.isJsxAttribute(attr) &&
            ["onClick", "title"].includes(attr.name.getText(tree))
          )
            fail(attr, "点击操作与提示应采用 Button 或 Tooltip");
        }
    }
    if (ts.isCallExpression(node)) {
      const fn = node.expression.getText(tree);
      if (/^(?:(?:globalThis|window)\.)?(?:alert|confirm|prompt)$/.test(fn))
        fail(node, "请使用逐科对话框");
      if (
        /^(?:(?:document|React)\.)?createElement$/.test(fn) &&
        node.arguments[0] &&
        native.has(node.arguments[0].text)
      )
        fail(node, "禁止动态创建原生控件");
    }
    ts.forEachChild(node, check);
  }
  check(tree);
}
if (violations.length) throw Error(violations.join("\n"));
console.log(
  "whzhuke " +
    manifest.version +
    " SHA-256 OK, " +
    imported.size +
    "/" +
    snapshots.size +
    " UI modules, native control audit OK",
);

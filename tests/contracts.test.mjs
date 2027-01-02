import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const flags = (text) => new Set(text.match(/--[a-z][a-z-]*/g));

function checkDocs(load) {
  const pkg = JSON.parse(load('package.json'));
  const router = load('src/cli/cliRouter.ts');
  const readme = load('README.md');
  const map = load('docs/boss-url-map.md');
  const verify = load('.claude/skills/verify/SKILL.md');
  const help = router.slice(
    router.indexOf('用法与说明:'),
    router.indexOf('!!鉴于'),
  );
  const commands = new Set(
    [...help.matchAll(/^  boss ([a-z-]+)/gm)].map((m) => m[1]),
  );
  assert.ok(commands.has('search') && commands.has('greet'));
  for (const command of commands)
    assert.match(readme, new RegExp('boss ' + command + '(?![a-z-])'));
  for (const [, command] of readme.matchAll(/\bboss ([a-z][a-z-]*)/g))
    assert.ok(commands.has(command), command);
  assert.ok(readme.includes('npm install -g ' + pkg.name + '@latest'));
  assert.doesNotMatch(readme, /当前源码版本为|NPM_TOKEN/);
  assert.match(readme, /OIDC Trusted Publishing/);
  assert.match(
    load('.github/workflows/tag-publish.yml'),
    /^  id-token: write$/m,
  );
  const ci = load('.github/workflows/ci.yml');
  assert.match(
    ci,
    /^          npm test$[\s\S]*git diff --exit-code HEAD -- dist\s+changes="\$\(git ls-files --others --exclude-standard -- dist\)"[\s\S]*if \[\[ -n "\$changes" \]\]; then[\s\S]*exit 1/m,
  );
  assert.equal(
    pkg.scripts.test,
    'npm run build && node scripts/check-comments.mjs && node --test tests/*.test.mjs',
  );
  assert.match(load('AGENTS.md'), /tests\/breakaway_fallback\.test\.mjs/);
  assert.match(
    verify,
    /verify\.cjs doctor \$deps[\s\S]*verify\.cjs run \$deps/,
  );
  assert.match(verify, /试跑会点沟通入口/);
  assert.match(verify, /BOSS_DOCS_PASS.*BOSS_COMMENTS_PASS/);
  assert.match(
    load('src/toolset/greet.ts'),
    /在搜索池用 --index <序号> --snapshot-ref <引用>/,
  );
  assert.match(
    load('docs/resume-command-verification.md'),
    /search <关键词>.*preview .*--index N --snapshot-ref REF/,
  );
  const search = router
    .split("if (cmd === 'search') {")
    .at(-1)
    .split('const extraOpts')[0];
  const supported = new Set(
    [...search.matchAll(/new Set\(\[([^\]]+)\]\)/g)].flatMap((m) =>
      [...m[1].matchAll(/'([a-z-]+)'/g)].map((v) => '--' + v[1]),
    ),
  );
  assert.ok(supported.has('--exclude-viewed'));
  const searchRow = map
    .split('\n')
    .find((line) => line.includes('| 常规搜索 |'));
  assert.deepEqual(flags(searchRow.split('boss preview')[0]), supported);
  assert.deepEqual(
    flags(help.split('  boss search ')[1].split('点击侧栏')[0]),
    supported,
  );
  const filters = readme.split('## 搜索筛选条件')[1].split('## ')[0];
  assert.deepEqual(
    new Set([...filters.matchAll(/^\| .(--[a-z-]+)/gm)].map((m) => m[1])),
    supported,
  );
  for (const doc of [readme, map, help]) {
    assert.match(doc, /boss list .*--all .*--limit .*--tab/);
    assert.match(doc, /--dry-run.*直发风险.*点击沟通入口/);
    assert.match(doc, /15 *分钟/);
    assert.match(doc, /深度搜索暂不可用|deep-search（暂不可用）/);
  }
  for (const doc of [readme, searchRow, help]) {
    for (const cmd of ['preview', 'greet']) {
      assert.match(
        doc,
        new RegExp(
          'boss ' + cmd + ' [^\\n\\x60]*--index <序号> --snapshot-ref <引用>',
        ),
      );
    }
  }
  for (const [, cmd, args] of readme.matchAll(
    /^boss (preview|greet) (.*)$/gm,
  )) {
    if (cmd === 'greet' || args.includes('--snapshot-ref'))
      assert.match(args, /--index N --snapshot-ref REF/);
  }
  for (const file of [
    'src/common/boss_greet_card_dialog.ts',
    'src/toolset/recommend.ts',
  ]) {
    assert.match(load(file), /SNAPSHOT_MAX_AGE_MS = 15 \* 60 \* 1000;/);
  }
}

function checkScripts(program) {
  const checker = program.getTypeChecker();
  function resolveScript(expr, source) {
    const seen = new Set();
    while (
      ts.isIdentifier(expr) ||
      ts.isParenthesizedExpression(expr) ||
      ts.isAsExpression(expr) ||
      ts.isSatisfiesExpression(expr)
    ) {
      if (!ts.isIdentifier(expr)) {
        expr = expr.expression;
        continue;
      }
      const decl = checker.getSymbolAtLocation(expr)?.valueDeclaration;
      if (
        !decl ||
        seen.has(decl) ||
        decl.getSourceFile() !== source ||
        !ts.isVariableDeclaration(decl) ||
        !ts.isIdentifier(decl.name) ||
        !ts.isVariableDeclarationList(decl.parent) ||
        !(decl.parent.flags & ts.NodeFlags.Const) ||
        !decl.initializer
      )
        break;
      seen.add(decl);
      expr = decl.initializer;
    }
    return expr;
  }

  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile) continue;
    function visit(node) {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const method = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isElementAccessExpression(callee)
            ? callee.argumentExpression.text
            : undefined;
        if (method === 'evaluate' || method === 'waitForFunction') {
          const label =
            source.fileName +
            ':' +
            (source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
          const [input] = node.arguments;
          assert.ok(
            input &&
              checker.getTypeAtLocation(input).flags & ts.TypeFlags.StringLike,
            label + ' requires string',
          );
          const arg = resolveScript(input, source);
          assert.ok(
            node.arguments.length <= (method === 'evaluate' ? 1 : 2),
            label + ' dropped argument',
          );
          if (ts.isStringLiteralLike(arg) || ts.isTemplateExpression(arg)) {
            const script = ts.isTemplateExpression(arg)
              ? arg.head.text +
                arg.templateSpans
                  .map((span) => '0' + span.literal.text)
                  .join('')
              : arg.text;
            const parsed = ts.createSourceFile(
              'expression.js',
              '(' + script + ')',
              ts.ScriptTarget.Latest,
            );
            let expr = parsed.statements[0]?.expression;
            while (expr && ts.isParenthesizedExpression(expr))
              expr = expr.expression;
            assert.ok(
              expr &&
                !ts.isArrowFunction(expr) &&
                !ts.isFunctionExpression(expr),
              label + ' uncalled script',
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}

test('README、页面位置、离线验证与 CLI 契约一致', () => {
  checkDocs(read);
  const config = ts.parseJsonConfigFileContent(
    JSON.parse(read('tsconfig.json')),
    ts.sys,
    process.cwd(),
  );
  checkScripts(ts.createProgram(config.fileNames, config.options));
  console.log('BOSS_DOCS_PASS');
});

for (const [file, target] of [
  ['README.md', 'boss greet --index N --snapshot-ref REF --dry-run'],
  ['README.md', '--exclude-colleague-exchange'],
  ['README.md', 'OIDC Trusted Publishing'],
  ['docs/boss-url-map.md', '--snapshot-ref <引用>'],
  ['docs/resume-command-verification.md', '--snapshot-ref REF'],
  ['src/common/boss_greet_card_dialog.ts', '15 * 60 * 1000'],
  ['.claude/skills/verify/SKILL.md', '试跑会点沟通入口'],
  ['.github/workflows/ci.yml', 'npm test'],
  ['.github/workflows/ci.yml', 'git diff --exit-code HEAD -- dist'],
  [
    '.github/workflows/ci.yml',
    'git ls-files --others --exclude-standard -- dist',
  ],
  ['.claude/skills/verify/SKILL.md', 'BOSS_COMMENTS_PASS'],
  ['src/toolset/greet.ts', '--snapshot-ref <引用>'],
]) {
  test('拒绝文档漂移 ' + file + ' ' + target, () => {
    const changed = read(file).replaceAll(
      target,
      target.startsWith('boss greet')
        ? 'boss greet --index N --dry-run'
        : 'BROKEN',
    );
    assert.notEqual(changed, read(file));
    assert.throws(
      () => checkDocs((path) => (path === file ? changed : read(path))),
      assert.AssertionError,
    );
  });
}

function checkFixture(code) {
  const host = ts.createCompilerHost({});
  host.getSourceFile = (file) =>
    ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  checkScripts(
    ts.createProgram(['probe.ts'], { noLib: true, types: [] }, host),
  );
}

for (const code of [
  "page.evaluate('1', 2)",
  "page.waitForFunction('true', {}, 1)",
  'page.evaluate(() => 1)',
  "page.evaluate('() => true')",
  "const s = '() => true'; page.evaluate(s);",
  "const s = '((el) => { el.scrollIntoView(); })'; iframe.evaluate(s);",
  "const s = 'function () {return true}'; const alias = s; page.waitForFunction(alias, {});",
  "const s = 'true'; {const s = '() => 1' as const; page.evaluate(s);}",
]) {
  test('拒绝无效 Puppeteer 调用 ' + code, () => {
    assert.throws(
      () => checkFixture(code),
      /requires string|dropped argument|uncalled script/,
    );
  });
}

test('局部同名常量按各自作用域检查', () => {
  checkFixture(
    "const s = '() => true'; {const s = '(() => true)()'; page.waitForFunction(s);}",
  );
});

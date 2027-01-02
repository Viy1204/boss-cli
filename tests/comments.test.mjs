import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSource, scan } from '../scripts/check-comments.mjs';

const cases = [
  [
    'JSX tag block',
    'tsx',
    'export const C = () => <div /* hidden */ id="x">hi</div>;',
    ['/* hidden */'],
  ],
  [
    'JSX tag line',
    'tsx',
    'export const C = () => <div // hidden\n id="x">hi</div>;',
    ['// hidden'],
  ],
  [
    'JSX tag directive',
    'tsx',
    'const C = () => <input /* @ts-ignore */ type="text" />;',
    ['/* @ts-ignore */'],
  ],
  [
    'function expression division',
    'ts',
    'const y = function() {} / 1 + 1 /* hidden */ / 2;',
    ['/* hidden */'],
  ],
  ['shell substitution', 'sh', 'echo "$(\n# hidden\necho hi\n)"', ['# hidden']],
  [
    'nested substitution',
    'bash',
    'echo "# outer $(echo "# inner $(\n# hidden\necho hi)")"',
    ['# hidden'],
  ],
  [
    'quoted URL',
    'ts',
    "const u = 'https://test.invalid/*x*/'; // yes",
    ['// yes'],
  ],
  ['escape', 'js', 'const x = "a\\"//"; /*ok*/', ['/*ok*/']],
  [
    'nested template',
    'mjs',
    '`// ${ `/* ${1 /*x*/} */` }` //y',
    ['/*x*/', '//y'],
  ],
  [
    'escaped interpolation',
    'ts',
    '`\\${ //inside }` /*outside*/',
    ['/*outside*/'],
  ],
  ['regex class', 'mts', 'const r = /[/*][//]/gi; //outside', ['//outside']],
  ['escaped slash', 'js', 'return /https?:\\/\\/[^/]+/; /*why*/', ['/*why*/']],
  ['conditional regex', 'cjs', 'if (ok(x)) /[//]/.test(x); //x', ['//x']],
  ['division', 'cts', 'a / b / c /*a*/ / d //b', ['/*a*/', '//b']],
  ['postfix division', 'ts', 'a++ / b /*real*/', ['/*real*/']],
  ['member keyword', 'js', 'obj.return / n /*a*/ / 2', ['/*a*/']],
  ['template braces', 'js', '`${ { x: /[}]/, y: 2 /*z*/ } }`', ['/*z*/']],
  ['unicode newline', 'js', '//a\u2028//b\u2029/*c*/', ['//a', '//b', '/*c*/']],
  [
    'JSX text',
    'tsx',
    "const c = <p>don't // {1 /*a*/}<b>{/*b*/}</b></p>; //c",
    ['/*a*/', '/*b*/', '//c'],
  ],
  [
    'JSX props',
    'jsx',
    '<a href="/*x*/" data-x={`//`}>{ /[//]/.source /*y*/ }</a>',
    ['/*y*/'],
  ],
  ['shell', 'sh', 'echo "#no" \'#no\' $# ${v#x} hi#ok #yes', ['#yes']],
  ['heredoc', 'bash', "cat <<-'END'\n\t#raw\n\tEND\n#real", ['#real']],
  ['YAML block', 'yml', 'x: | # head\n  #raw\n#done', ['# head', '#done']],
  ['YAML quotes', 'yaml', 'a: [\'#x\', "#y", x#z] #end', ['#end']],
  ['YAML multiline', 'yml', "x: 'a\n #literal''s' #yes", ['#yes']],
  ['HTML', 'html', '<p title="<!--not-->"><!--ok--></p>', ['<!--ok-->']],
  [
    'inline languages',
    'html',
    '<style>/*a*/</style><script>"//"; //b\n</script>',
    ['/*a*/', '//b'],
  ],
  [
    'CSS URL',
    'css',
    'a{content:"/*x*/";background:url(http://a/*b)}/*yes*/',
    ['/*yes*/'],
  ],
  ['Docker', 'Dockerfile', '#yes\nRUN echo "#x"', ['#yes']],
];

for (const [name, ext, source, expected] of cases) {
  test('lex ' + name, () => {
    const file = ext === 'Dockerfile' ? ext : 'probe.' + ext;
    assert.deepEqual(
      scan(file, source).map(({ start, end }) => source.slice(start, end)),
      expected,
    );
    assert.throws(() => checkSource(file, source), /unapproved/);
  });
}

for (const [ext, code] of [
  ['tsx', 'export const f = <T extends string>(x: T) => <span>{x}</span>;'],
  ['tsx', 'const f = <T,>(x: T) => <span>{x}</span>;'],
  ['ts', 'interface I { a: number; }\n/[/*]/.test("x");'],
  ['ts', 'function f(): void {}\n/[/*]/.test("x");'],
  ['js', 'try {} catch {}\n/[/*]/.test("x");'],
]) {
  test('legal ' + code, () => {
    assert.deepEqual(checkSource('probe.' + ext, code), { count: 0, lines: 0 });
  });
}

const workflow = '.github/workflows/ci.yml';
for (const input of [
  '- run: |\n  # hidden\n  echo hi',
  '- run: |\n    # hidden\n    echo hi',
  'run: |2\n  # hidden\n  echo hi',
  'run: |-2\n  # hidden\n  echo hi',
  '  - run: |2-\n      # hidden\n      echo hi',
  'run: "echo hi # hidden"',
  "run: 'echo hi # hidden'",
  'run: "echo \\"# literal\\" # hidden"',
  "run: 'echo ''# literal'' # hidden'",
]) {
  test('workflow ' + input, () => {
    assert.deepEqual(
      scan(workflow, input).map((c) => input.slice(c.start, c.end)),
      ['# hidden'],
    );
    assert.throws(() => checkSource(workflow, input), /unapproved/);
  });
}

test('workflow shell comments keep physical offsets after blank lines', () => {
  const source =
    '    run: |\n      echo "#literal"\n\n      #actual\n    env: {}';
  assert.deepEqual(
    scan('.github/workflows/test.yml', source).map((c) =>
      source.slice(c.start, c.end),
    ),
    ['#actual'],
  );
});

test('approved hashbang is exact and path bound', () => {
  assert.deepEqual(checkSource('src/cli/index.ts', '#!/usr/bin/env node\r\n'), {
    count: 1,
    lines: 1,
  });
  assert.deepEqual(checkSource('a.ts', 'const value = "/* text */"'), {
    count: 0,
    lines: 0,
  });
});

for (const text of [
  '#!/usr/bin/env node extra',
  '// @ts-ignore',
  '/* eslint-disable */',
  '/** @type {string} */',
  '/*#__PURE__*/',
  '// @ts-expect-error reason',
  '/*\n * license\n */',
  '// TODO',
  '//\u200b',
]) {
  test('reject directive ' + JSON.stringify(text), () => {
    assert.throws(() => checkSource('src/cli/index.ts', text), /unapproved/);
  });
}

test('decision cannot move, multiply, or grow', () => {
  const file = 'src/toolset/normal-search.ts';
  const text = '// dry-run 只预览当前模式，不能修改全局持久选择。';
  assert.equal(checkSource(file, text).count, 1);
  assert.throws(() => checkSource(file, text + '\n' + text), /:2 unapproved/);
  assert.throws(() => checkSource('other.ts', text), /unapproved/);
  assert.throws(() => checkSource(file, text + 'x'), /unapproved/);
  assert.throws(
    () => checkSource('another.ts', '#!/usr/bin/env node'),
    /unapproved/,
  );
});

for (const raw of ['/* never closed', '"unterminated', '`template ${1']) {
  test('fail closed ' + raw, () =>
    assert.throws(() => scan('a.ts', raw), /Invalid syntax|Unterminated/),
  );
}

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const lineBreak = /[\r\n\u2028\u2029]/;
const require = createRequire(import.meta.url);

function lineEnd(source, start) {
  let end = start;
  while (end < source.length && !lineBreak.test(source[end])) end++;
  return end;
}

function blockEnd(source, start, delimiter) {
  const end = source.indexOf(delimiter, start);
  if (end < 0) throw new Error('Missing ' + delimiter + ' at offset ' + start);
  return end + delimiter.length;
}

function quotedEnd(source, start) {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === '\\') i++;
    else if (source[i] === source[start]) return i + 1;
  }
  throw new Error('Unterminated string at offset ' + start);
}

export function scanJsComments(source, jsx = false) {
  const ts = require('typescript');
  const file = jsx ? 'source.tsx' : 'source.ts';
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const options = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === file ? tree : undefined;
  const program = ts.createProgram([file], options, host);
  const [error] = program.getSyntacticDiagnostics(tree);
  if (error) throw Error('Invalid syntax at ' + error.start + ': ' + error.messageText);

  const comments = [];
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);
  const kinds = new Set([ts.SyntaxKind.SingleLineCommentTrivia, ts.SyntaxKind.MultiLineCommentTrivia, ts.SyntaxKind.ShebangTrivia]);
  function visit(node) {
    if (ts.isJSDoc(node) || ts.isJsxText(node)) return;
    if (!ts.isToken(node)) {
      node.getChildren(tree).forEach(visit);
      return;
    }
    const start = node.getStart(tree);
    if (start === node.pos) return;
    scanner.setText(source, node.pos, start - node.pos);
    for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
      if (kinds.has(kind)) comments.push({ start: scanner.getTokenPos(), end: scanner.getTextPos() });
    }
  }
  visit(tree);
  return comments;
}

function scanShellComments(source) {
  const comments = [];
  const heredocs = [];
  let arithmetic = 0;
  let quoted = false;
  const substitutions = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (source.startsWith('$(', i) && source[i + 2] !== '(') {
      substitutions.push({ quoted, depth: 1 });
      quoted = false;
      i++;
    } else if (quoted) {
      continue;
    } else if (ch === '\n' && heredocs.length) {
      for (const { delimiter, tabs } of heredocs) {
        for (;;) {
          const start = i + 1;
          if (start >= source.length) throw new Error('Unterminated heredoc ' + delimiter);
          i = lineEnd(source, start);
          const line = source.slice(start, i);
          if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) break;
        }
      }
      heredocs.length = 0;
    } else if (ch === "'") {
      i = blockEnd(source, i + 1, "'") - 1;
    } else if (ch === '#' && (!i || /[\s;()|&<>]/.test(source[i - 1]))) {
      const end = lineEnd(source, i);
      comments.push({ start: i, end });
      i = end - 1;
    } else if (source.startsWith('((', i) && !arithmetic) {
      arithmetic = 2;
      i++;
    } else if (arithmetic) {
      if (ch === '(') arithmetic++;
      if (ch === ')') arithmetic--;
    } else if (substitutions.length && ch === '(') {
      substitutions.at(-1).depth++;
    } else if (substitutions.length && ch === ')') {
      if (--substitutions.at(-1).depth === 0) quoted = substitutions.pop().quoted;
    } else if (source.startsWith('<<<', i)) {
      i += 2;
    } else if (source.startsWith('<<', i)) {
      const match = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/.exec(source.slice(i));
      if (!match) continue;
      const [, indent, single, double, bare] = match;
      if (/^\d+$/.test(bare) && /(?:^|\n)[ \t]*\d+[ \t]*$/.test(source.slice(0, i))) continue;
      heredocs.push({ delimiter: single ?? double ?? bare, tabs: indent === '-' });
      i += match[0].length - 1;
    }
  }
  if (quoted || substitutions.length) throw Error('Unterminated shell quote or command substitution');
  return comments;
}

function workflowComments(source, base, comments) {
  const offsets = [];
  const quote = source[0];
  let shell = '';
  for (let i = 1; i < source.length; i++) {
    offsets.push(base + i);
    if (quote === "'" && source.startsWith("''", i)) i++;
    else if (source[i] === quote) break;
    else if (quote === '"' && source[i] === '\\') {
      const escape = source.slice(i).match(/^\\(?:x[\da-f]{2}|u[\da-f]{4}|U[\da-f]{8}|.)/i)?.[0];
      if (!escape) throw Error('Incomplete workflow escape');
      i += escape.length - 1;
      const value = escape.length > 2 ? String.fromCodePoint(parseInt(escape.slice(2), 16)) :
        ({ n: '\n', r: '\r', t: '\t' })[escape[1]] ?? escape[1];
      if (value.length === 2) offsets.push(offsets.at(-1));
      shell += value;
      continue;
    }
    shell += source[i];
  }
  for (const { start, end } of scanShellComments(shell)) comments.push({ start: offsets[start], end: offsets[end] });
}

function scanYamlComments(source, workflow) {
  const comments = [];
  let quote = '';
  let block = null;
  let offset = 0;
  function finishBlock() {
    if (!block?.lines.length) return;
    const shell = block.lines.map(({ text }) => text).join('\n');
    for (const { start, end } of scanShellComments(shell)) {
      const row = shell.slice(0, start).split('\n').length - 1;
      const shift = block.lines[row].offset - shell.lastIndexOf('\n', start - 1) - 1;
      comments.push({ start: start + shift, end: end + shift });
    }
  }
  for (const line of source.split('\n')) {
    const base = offset;
    offset += line.length + 1;
    const indent = line.search(/\S/);
    if (block) {
      if (indent >= 0) block.contentIndent ??= indent;
      if (indent < 0 || (indent > block.parentIndent && indent >= block.contentIndent)) {
        const cut = Math.min(line.length, block.contentIndent ?? line.length);
        if (block.run) block.lines.push({ text: line.slice(cut), offset: base + cut });
        continue;
      }
      finishBlock();
      block = null;
    }
    if (indent < 0) continue;
    const run = workflow && !quote && /^\s*(?:-\s+)?(?:run|"run"|'run'):\s*/.exec(line);
    let atStart = true;
    let parentIndent = indent;
    for (let i = indent; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (quote === '"' && ch === '\\') i++;
        else if (quote === "'" && line.startsWith("''", i)) i++;
        else if (ch === quote) {
          quote = '';
          atStart = false;
        }
      } else if (ch === '#' && (!i || /\s/.test(line[i - 1]))) {
        comments.push({ start: base + i, end: base + line.length });
        break;
      } else if (atStart && (ch === "'" || ch === '"')) {
        if (run && i === run[0].length) workflowComments(line.slice(i), base + i, comments);
        quote = ch;
      } else if (atStart && /^[|>](?:[+-]?[1-9]?|[1-9][+-])(?:\s+#.*|\s*)$/.test(line.slice(i))) {
        const width = line.slice(i).split(/\s/, 1)[0].match(/[1-9]/);
        block = {
          parentIndent: indent, contentIndent: width ? parentIndent + Number(width[0]) : null,
          run: run && i === run[0].length, lines: [],
        };
        atStart = false;
      } else if (!/\s/.test(ch)) {
        if (atStart && ch === '-' && /^-\s+[^|>\s]/.test(line.slice(i))) {
          parentIndent = i + 1 + line.slice(i + 1).search(/\S/);
        }
        atStart = '[{,'.includes(ch) || ((ch === ':' || (atStart && ch === '-')) && /\s/.test(line[i + 1] ?? ''));
      }
    }
  }
  finishBlock();
  if (quote) throw Error('Unterminated YAML string');
  return comments;
}

function scanCssComments(source) {
  const comments = [];
  for (let i = 0; i < source.length; i++) {
    if (source.startsWith('/*', i)) {
      const end = blockEnd(source, i + 2, '*/');
      comments.push({ start: i, end });
      i = end - 1;
    } else if (source[i] === '\\') {
      i++;
    } else if (source[i] === '"' || source[i] === "'") {
      i = quotedEnd(source, i) - 1;
    } else if (source.slice(i, i + 4).toLowerCase() === 'url(' && !/[\w-]/.test(source[i - 1] ?? '')) {
      i += 4;
      while (/\s/.test(source[i] ?? '')) i++;
      if (source[i] === '"' || source[i] === "'") i = quotedEnd(source, i) - 1;
      else while (i < source.length && source[i] !== ')') i += source[i] === '\\' ? 2 : 1;
    }
  }
  return comments;
}

function scanHtmlComments(source) {
  const comments = [];
  let i = 0;
  while ((i = source.indexOf('<', i)) !== -1) {
    if (source.startsWith('<!--', i)) {
      const end = blockEnd(source, i + 4, '-->');
      comments.push({ start: i, end });
      i = end;
      continue;
    }
    const tag = /^<(\/?)([a-z][\w:-]*)\b/i.exec(source.slice(i));
    if (!tag) {
      i++;
      continue;
    }
    i += tag[0].length;
    while (i < source.length && source[i] !== '>') {
      const ch = source[i++];
      if (ch === '"' || ch === "'") i = blockEnd(source, i, ch);
    }
    i++;
    const name = tag[2].toLowerCase();
    if (tag[1] || (name !== 'script' && name !== 'style')) continue;
    const close = new RegExp('</' + name + '\\s*>', 'ig');
    close.lastIndex = i;
    const end = close.exec(source)?.index ?? source.length;
    const scan = name === 'script' ? scanJsComments : scanCssComments;
    for (const comment of scan(source.slice(i, end))) {
      comments.push({ start: i + comment.start, end: i + comment.end });
    }
    i = close.lastIndex || source.length;
  }
  return comments;
}


export function scan(file, source) {
  const ext = path.extname(file).toLowerCase();
  if (/^\.[cm]?[jt]sx?$/.test(ext)) return scanJsComments(source, ext.endsWith('x'));
  if (ext === '.css') return scanCssComments(source);
  if (['.html', '.htm', '.svg'].includes(ext)) return scanHtmlComments(source);
  if (['.sh', '.bash'].includes(ext)) return scanShellComments(source);
  if (['.yaml', '.yml'].includes(ext)) {
    const comments = scanYamlComments(source, file.startsWith('.github/workflows/'));
    return comments.sort((a, b) => a.start - b.start);
  }
  if (path.basename(file) === 'Dockerfile') return [...source.matchAll(/^[ \t]*(#.*)$/gm)].map(m => ({
    start: m.index + m[0].indexOf('#'), end: m.index + m[0].length
  }));
  throw Error('Unsupported file: ' + file);
}

export function* sources(root, dir = '') {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name;
    if (['.git', 'node_modules', '.next'].includes(entry.name) ||
        ['dist', 'scripts/guard-out.js'].includes(file) ||
        /^docs\/research\/boss-online-js\/\d{4}-\d{2}-\d{2}\/raw$/.test(file)) continue;
    if (entry.isSymbolicLink()) throw Error('Linked input: ' + file);
    if (entry.isDirectory()) yield* sources(root, file);
    else if (/\.(?:[cm]?[jt]sx?|css|html?|svg|sh|bash|ya?ml)$/i.test(file) || entry.name === 'Dockerfile') yield file;
  }
}

const decisions = new Map(Object.entries({
  '.claude/skills/verify/verify.cjs': [
    '// 输入法可能随无头浏览器启动并持有沙箱日志。只关闭本次浏览器直接创建且日志时间吻合的实例。'
  ],
  'scripts/deploy.mjs': [
    '#!/usr/bin/env node'
  ],
  'scripts/session-delivery/normalize.mjs': [
    '#!/usr/bin/env node'
  ],
  'skills/boss-frontend-analysis/scripts/capture_boss_frontend.mjs': [
    '#!/usr/bin/env node'
  ],
  'src/browser/cdp_browser.ts': [
    '// WMI 已创建进程，端口超时再启动会争用同一 profile。',
    '// proc.unref() 不释放 stdio，管道还必须排空并单独 unref。'
  ],
  'src/cli/index.ts': [
    '#!/usr/bin/env node'
  ],
  'src/common/boss_page_guards.ts': [
    '// evaluateOnNewDocument 不覆盖已经加载的文档。'
  ],
  'src/common/c_resume_capture.ts': [
    '// 残留旧面板排在前面，新打开的 iframe 排在最后。',
    '// 拉高视口后 canvas 正文需要时间重绘；这段等待缺失时容易截到白图。'
  ],
  'src/toolset/action.ts': [
    '// 最小化时 canvas 可能停止绘制，截图前需恢复渲染。'
  ],
  'src/toolset/normal-search.ts': [
    '// 手柄重叠后 DOM 下标不能再区分上下限。',
    '// 搜索详情的身份在 .resume-simple-box 上，外层 right-side 和内层 item-detail 不是独立人选。',
    '/** 标题不是耗尽证据；只接受当前弹层明确不足且确认不可用。 */',
    '// dry-run 只预览当前模式，不能修改全局持久选择。'
  ]
}));

export function checkSource(file, source) {
  const allowed = new Set(decisions.get(file));
  const text = source.replaceAll('\r\n', '\n');
  let lines = 0;
  const comments = scan(file, text);
  for (const { start, end } of comments) {
    const raw = text.slice(start, end);
    const line = text.slice(0, start).split(lineBreak).length;
    if (!allowed.delete(raw)) throw Error(file + ':' + line + ' unapproved comment');
    lines += raw.split(lineBreak).length;
  }
  return { count: comments.length, lines };
}

export function check(root) {
  let count = 0;
  let lines = 0;
  let files = 0;
  for (const file of sources(root)) {
    try {
      const result = checkSource(file, readFileSync(path.join(root, file), 'utf8'));
      count += result.count;
      lines += result.lines;
      files++;
    } catch (error) {
      throw Error(file + ': ' + error.message, { cause: error });
    }
  }
  if (!files || count > 15 || lines > 15) throw Error('Comment budget exceeded or empty scope: ' + count + ' comments, ' + lines + ' lines');
  return { count, lines, files };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { count, lines, files } = check(process.cwd());
  console.log('BOSS_COMMENTS_PASS ' + count + '/15 comments ' + lines + '/15 lines ' + files + ' files');
}

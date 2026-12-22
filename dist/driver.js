// @bun
// ts/bytes.ts
function fromBuffer(buf) {
  return Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString("latin1");
}
function utf8Bytes(s) {
  return Buffer.from(s, "utf8").toString("latin1");
}
function toBuffer(s) {
  return Buffer.from(s, "latin1");
}
function pathOf(s) {
  return Buffer.from(s, "latin1");
}
function cstr(s) {
  const nul = s.indexOf("\x00");
  return nul < 0 ? s : s.slice(0, nul);
}
function fit(s, size) {
  return s.length < size ? s : s.slice(0, Math.max(0, size - 1));
}
function isDigit(c) {
  return c !== undefined && c >= "0" && c <= "9";
}
function isAlpha(c) {
  return c !== undefined && (c >= "a" && c <= "z" || c >= "A" && c <= "Z");
}
function isSpace(c) {
  return c === " " || c === "\t" || c === `
` || c === "\v" || c === "\f" || c === "\r";
}
function validUtf8(s) {
  const n = s.length;
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    let k, cp, min;
    if (c === 0)
      return false;
    if (c < 128) {
      i++;
      continue;
    }
    if ((c & 224) === 192) {
      k = 1;
      cp = c & 31;
      min = 128;
    } else if ((c & 240) === 224) {
      k = 2;
      cp = c & 15;
      min = 2048;
    } else if ((c & 248) === 240) {
      k = 3;
      cp = c & 7;
      min = 65536;
    } else {
      return false;
    }
    if (n - i <= k)
      return false;
    for (let j = 1;j <= k; j++) {
      const d = s.charCodeAt(i + j);
      if ((d & 192) !== 128)
        return false;
      cp = cp << 6 | d & 63;
    }
    if (cp < min || cp > 1114111 || cp >= 55296 && cp <= 57343)
      return false;
    i += k + 1;
  }
  return true;
}
var U64 = (1n << 64n) - 1n;
function number(s, i = 0) {
  while (s[i] === " " || s[i] === "\t")
    i++;
  if (!isDigit(s[i]))
    return null;
  let j = i;
  while (isDigit(s[j]))
    j++;
  const v = BigInt(s.slice(i, j));
  return v > U64 ? null : v;
}
function u64(v) {
  return BigInt.asUintN(64, v);
}
function int32(v) {
  return Number(BigInt.asIntN(32, v));
}
function strtod(s, i) {
  let p = i;
  while (isSpace(s[p]))
    p++;
  let sign = 1;
  if (s[p] === "+" || s[p] === "-") {
    if (s[p] === "-")
      sign = -1;
    p++;
  }
  const rest = s.slice(p);
  let m = /^inf(inity)?/i.exec(rest);
  if (m)
    return [sign * Infinity, p + m[0].length];
  m = /^nan(\([0-9A-Za-z_]*\))?/i.exec(rest);
  if (m)
    return [NaN, p + m[0].length];
  m = /^0[xX]([0-9a-fA-F]+\.?[0-9a-fA-F]*|\.[0-9a-fA-F]+)([pP][+-]?[0-9]+)?/.exec(rest);
  if (m) {
    const [whole = "", frac = ""] = (m[1] ?? "").split(".");
    const mant = BigInt("0x0" + whole + frac);
    const exp = (m[2] ? Number(m[2].slice(1)) : 0) - 4 * frac.length;
    return [sign * Number(mant) * Math.pow(2, exp), p + m[0].length];
  }
  m = /^([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?/.exec(rest);
  if (m)
    return [sign * Number(m[0]), p + m[0].length];
  return [0, i];
}
function exact(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0), lo = view.getUint32(4);
  const e = hi >>> 20 & 2047;
  let mant = BigInt(hi & 1048575) << 32n | BigInt(lo);
  let exp;
  if (e === 0) {
    exp = -1074;
  } else {
    mant |= 1n << 52n;
    exp = e - 1075;
  }
  if (exp >= 0)
    return { digits: mant << BigInt(exp), scale: 0 };
  return { digits: mant * 5n ** BigInt(-exp), scale: -exp };
}
function roundDiv(digits, k) {
  const d = 10n ** BigInt(k);
  let q = digits / d;
  const r = digits % d, half = d / 2n;
  if (r > half || r === half && q % 2n === 1n)
    q++;
  return q;
}
function negative(x) {
  return x < 0 || Object.is(x, -0);
}
function special(x) {
  if (Number.isNaN(x))
    return "nan";
  if (!Number.isFinite(x))
    return x < 0 ? "-inf" : "inf";
  return null;
}
function fixed(x, prec) {
  const sp = special(x);
  if (sp !== null)
    return sp;
  const { digits, scale } = exact(Math.abs(x));
  const q = scale <= prec ? digits * 10n ** BigInt(prec - scale) : roundDiv(digits, scale - prec);
  let s = q.toString().padStart(prec + 1, "0");
  if (prec > 0)
    s = s.slice(0, s.length - prec) + "." + s.slice(s.length - prec);
  return (negative(x) ? "-" : "") + s;
}
function general(x, precision) {
  const sp = special(x);
  if (sp !== null)
    return sp;
  const P = precision === 0 ? 1 : precision;
  let m, X;
  if (x === 0) {
    m = "0".repeat(P);
    X = 0;
  } else {
    const { digits, scale } = exact(Math.abs(x));
    const D = digits.toString();
    X = D.length - 1 - scale;
    if (D.length <= P) {
      m = D.padEnd(P, "0");
    } else {
      let q = roundDiv(digits, D.length - P);
      if (q === 10n ** BigInt(P)) {
        q = 10n ** BigInt(P - 1);
        X++;
      }
      m = q.toString();
    }
  }
  const strip = (int, frac) => {
    frac = frac.replace(/0+$/, "");
    return frac === "" ? int : int + "." + frac;
  };
  let body;
  if (X < -4 || X >= P) {
    const e = Math.abs(X).toString().padStart(2, "0");
    body = strip(m[0] ?? "0", m.slice(1)) + "e" + (X < 0 ? "-" : "+") + e;
  } else if (X >= 0) {
    body = strip(m.slice(0, X + 1), m.slice(X + 1));
  } else {
    body = strip("0", "0".repeat(-X - 1) + m);
  }
  return (negative(x) ? "-" : "") + body;
}

// ts/classify.ts
var LABEL_SIZE = 64;
var INTERPRETERS = ["perl", "python", "python3", "node", "sh", "bash", "dash"];
var CLAUDE_HEADLESS = ["-p", "--print", "--bg"];
var CODEX_HEADLESS = ["exec", "e", "review"];
function base(s) {
  const slash = s.lastIndexOf("/");
  return slash < 0 ? s : s.slice(slash + 1);
}
function subcommand(av) {
  for (let i = 1;i < av.length; i++) {
    const a = av[i];
    if (a[0] !== "-" && a[0] !== "+")
      return a;
  }
  return "";
}
function classify(argv) {
  let at = 0;
  if (argv.length < 1)
    return null;
  if (INTERPRETERS.includes(base(argv[0]))) {
    for (at = 1;at < argv.length && argv[at][0] === "-"; at++) {
      const a = argv[at];
      if (a === "-c" || a === "-e" || a === "-E")
        return null;
    }
    if (at === argv.length)
      return null;
  }
  const av = argv.slice(at);
  const name = base(av[0]);
  let sub = subcommand(av);
  let kind = 0 /* NONE */;
  if (name === "prove") {
    kind = 1 /* PROVE */;
    sub = "";
  } else if (name === "cpanm" || name === "perlbench") {
    kind = 3 /* BUILD */;
    sub = "";
  } else if (name === "dzil") {
    if (sub === "build")
      kind = 3 /* BUILD */;
    else if (sub === "test" || sub === "release")
      kind = 2 /* SUITE */;
  } else if (name === "make") {
    if (av.slice(1).includes("test")) {
      kind = 2 /* SUITE */;
      sub = "test";
    }
  } else if (name === "docker" || name === "podman") {
    if (sub === "build" || sub === "run")
      kind = 3 /* BUILD */;
  } else if (name === "cargo") {
    if (sub === "build")
      kind = 3 /* BUILD */;
    else if (sub === "test")
      kind = 2 /* SUITE */;
  } else if (name === "npm") {
    if (sub === "test")
      kind = 2 /* SUITE */;
  } else if (name === "claude" || name === "codex") {
    const headless = name === "claude" ? CLAUDE_HEADLESS : CODEX_HEADLESS;
    const word = av.slice(1).find((a) => headless.includes(a));
    if (word !== undefined) {
      kind = 4 /* AGENT */;
      sub = word;
    }
  }
  if (kind === 0 /* NONE */)
    return null;
  return { kind, at, label: fit(name + (sub !== "" ? " " + sub : ""), LABEL_SIZE) };
}
var MAX_WORDS = 32;
var WORD_MAX = 256;
var MAX_HEREDOCS = 8;
var DELIM_MAX = 64;
var PREFIXES = [
  "!",
  "{",
  "}",
  "if",
  "then",
  "else",
  "elif",
  "while",
  "until",
  "do",
  "time",
  "exec",
  "nice",
  "ionice",
  "nohup",
  "timeout",
  "env",
  "stdbuf",
  "setsid",
  "xargs"
];
function assignment(w) {
  let i = 0;
  if (!isAlpha(w[0]) && w[0] !== "_")
    return false;
  while (isAlpha(w[i]) || isDigit(w[i]) || w[i] === "_")
    i++;
  return w[i] === "=" || w[i] === "+" && w[i + 1] === "=";
}

class Words {
  w = [];
  cur = "";
  open = false;
  skip = false;
  begin() {
    if (!this.open) {
      this.open = true;
      this.cur = "";
    }
  }
  put(c) {
    this.begin();
    if (this.w.length < MAX_WORDS && this.cur.length < WORD_MAX - 1)
      this.cur += c;
  }
  endWord() {
    if (!this.open)
      return;
    this.open = false;
    if (this.skip)
      this.skip = false;
    else if (this.w.length < MAX_WORDS)
      this.w.push(this.cur);
  }
  endCommand() {
    this.endWord();
    this.skip = false;
    let i = 0, prefixed = false;
    for (;i < this.w.length; i++) {
      const w = this.w[i];
      if (assignment(w))
        continue;
      if (prefixed && (w[0] === "-" || isDigit(w[0])))
        continue;
      if (PREFIXES.includes(w)) {
        prefixed = true;
        continue;
      }
      break;
    }
    const m = classify(this.w.slice(i));
    this.w = [];
    return m;
  }
}
function at(s, i) {
  return i < s.length ? s[i] : "\x00";
}
function heredocStart(s, p) {
  let delim = "", quote = "", strip = false;
  p += 2;
  if (at(s, p) === "-") {
    strip = true;
    p++;
  }
  while (at(s, p) === " " || at(s, p) === "\t")
    p++;
  for (;at(s, p) !== "\x00"; p++) {
    const c = at(s, p);
    if (quote !== "") {
      if (c === quote)
        quote = "";
      else if (delim.length < DELIM_MAX - 1)
        delim += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "\\" && at(s, p + 1) !== "\x00")
      p++;
    else if (" \t\n;&|()<>`".includes(c))
      break;
    if (delim.length < DELIM_MAX - 1)
      delim += at(s, p);
  }
  return { delim, strip, last: p - 1 };
}
function skipHeredocs(s, p, docs) {
  for (const doc of docs) {
    for (;; ) {
      if (at(s, p) !== `
`)
        return -1;
      let line = p + 1;
      let end = s.indexOf(`
`, line);
      if (end < 0)
        end = s.length;
      p = end;
      if (doc.strip)
        while (at(s, line) === "\t")
          line++;
      if (end - line === doc.delim.length && s.startsWith(doc.delim, line))
        break;
    }
  }
  return p;
}
function heavyCommand(cmd) {
  const s = new Words;
  const docs = [];
  let q = "plain";
  for (let p = 0;p < cmd.length; p++) {
    const c = cmd[p];
    if (q === "single") {
      if (c === "'")
        q = "plain";
      else
        s.put(c);
      continue;
    }
    if (q === "double") {
      if (c === '"') {
        q = "plain";
      } else if (c === "\\" && at(cmd, p + 1) !== "\x00" && '"\\$`\n'.includes(at(cmd, p + 1))) {
        if (at(cmd, p + 1) !== `
`)
          s.put(at(cmd, p + 1));
        p++;
      } else {
        s.put(c);
      }
      continue;
    }
    let separator = false;
    switch (c) {
      case "'":
        q = "single";
        s.begin();
        break;
      case '"':
        q = "double";
        s.begin();
        break;
      case "\\":
        if (at(cmd, p + 1) === `
`)
          p++;
        else if (at(cmd, p + 1) !== "\x00")
          s.put(at(cmd, ++p));
        break;
      case " ":
      case "\t":
      case "\r":
        s.endWord();
        break;
      case "#":
        if (s.open) {
          s.put(c);
          break;
        }
        while (at(cmd, p + 1) !== "\x00" && at(cmd, p + 1) !== `
`)
          p++;
        break;
      case "<":
      case ">":
        if (c === "<" && at(cmd, p + 1) === "<" && at(cmd, p + 2) !== "<") {
          s.endWord();
          const doc = heredocStart(cmd, p);
          if (docs.length < MAX_HEREDOCS && doc.delim !== "")
            docs.push(doc);
          p = doc.last;
          break;
        }
        s.endWord();
        while ("<>&|".includes(at(cmd, p + 1)) && at(cmd, p + 1) !== "\x00")
          p++;
        s.skip = true;
        break;
      case "&":
        if (at(cmd, p + 1) === ">") {
          s.endWord();
          while (at(cmd, p + 1) === ">")
            p++;
          s.skip = true;
          break;
        }
        separator = true;
        break;
      case `
`:
      case ";":
      case "|":
      case "(":
      case ")":
      case "`":
        separator = true;
        break;
      default:
        s.put(c);
    }
    if (separator) {
      const m = s.endCommand();
      if (m !== null)
        return m;
      if (c === `
` && docs.length > 0) {
        p = skipHeredocs(cmd, p, docs);
        docs.length = 0;
        if (p < 0 || p >= cmd.length)
          return null;
      }
    }
  }
  return s.endCommand();
}
var SHELLS = ["bash", "sh", "dash", "zsh"];
function claudeEval(s) {
  let p = s.indexOf("eval ");
  while (p > 0 && s[p - 1] !== " ")
    p = s.indexOf("eval ", p + 1);
  if (p < 0)
    return null;
  let out = "";
  for (p += 5;at(s, p) !== "\x00" && at(s, p) !== " "; ) {
    const c = at(s, p);
    if (c === "'") {
      const q = s.indexOf("'", p + 1);
      if (q < 0)
        return null;
      out += s.slice(p + 1, q);
      p = q + 1;
    } else if (c === '"') {
      for (p++;at(s, p) !== '"'; p++) {
        const d = at(s, p);
        if (d === "\x00" || d === "$" || d === "`")
          return null;
        if (d === "\\" && at(s, p + 1) !== "\x00" && '"\\$`\n'.includes(at(s, p + 1))) {
          p++;
          if (at(s, p) === `
`)
            continue;
        }
        out += at(s, p);
      }
      p++;
    } else if (c === "\\" && at(s, p + 1) !== "\x00") {
      if (at(s, p + 1) !== `
`)
        out += at(s, p + 1);
      p += 2;
    } else {
      return null;
    }
  }
  if (s.startsWith(" < /dev/null", p))
    p += 12;
  if (!s.startsWith(" && pwd -P >| ", p))
    return null;
  p += 14;
  let q = p;
  while (q < s.length && !` 	
'"\\$\`;&|<>()`.includes(s[q]))
    q++;
  return q === s.length && q - p > 4 && s.endsWith("-cwd") ? out : null;
}
function shellCommand(av, h) {
  if (av.length < 3 || !SHELLS.includes(base(av[0])) || av[1] !== "-c" && av[1] !== "-lc")
    return null;
  let cmd = null;
  if (h !== 2 /* CODEX */)
    cmd = claudeEval(av[2]);
  if (cmd === null && h !== 1 /* CLAUDE */)
    cmd = av[2];
  return cmd;
}
function splitArgv(buf, max) {
  const av = [];
  for (let p = 0;p < buf.length && av.length < max; ) {
    let end = buf.indexOf("\x00", p);
    if (end < 0)
      end = buf.length;
    av.push(buf.slice(p, end));
    p = end + 1;
  }
  while (av.length > 1 && av[av.length - 1] === "")
    av.pop();
  return av;
}

// ts/cjson.ts
var NESTING_LIMIT = 1000;

class Buf {
  content;
  length;
  offset = 0;
  depth = 0;
  constructor(content, length) {
    this.content = content;
    this.length = length;
  }
  canRead(size) {
    return this.offset + size <= this.length;
  }
  canAccess(index) {
    return this.offset + index < this.length;
  }
  at(index = 0) {
    return this.content.charCodeAt(this.offset + index);
  }
  startsWith(word) {
    return this.content.startsWith(word, this.offset);
  }
}
function skipWhitespace(b) {
  if (!b.canAccess(0))
    return;
  while (b.canAccess(0) && b.at() <= 32)
    b.offset++;
  if (b.offset === b.length)
    b.offset--;
}
function hex4(s, i) {
  let h = 0;
  for (let k = 0;k < 4; k++) {
    const c = s.charCodeAt(i + k);
    if (c >= 48 && c <= 57)
      h += c - 48;
    else if (c >= 65 && c <= 70)
      h += 10 + c - 65;
    else if (c >= 97 && c <= 102)
      h += 10 + c - 97;
    else
      return 0;
    if (k < 3)
      h <<= 4;
  }
  return h;
}
function utf8Of(cp) {
  if (cp < 128)
    return String.fromCharCode(cp);
  if (cp < 2048)
    return String.fromCharCode(192 | cp >> 6, 128 | cp & 63);
  if (cp < 65536)
    return String.fromCharCode(224 | cp >> 12, 128 | cp >> 6 & 63, 128 | cp & 63);
  return String.fromCharCode(240 | cp >> 18, 128 | cp >> 12 & 63, 128 | cp >> 6 & 63, 128 | cp & 63);
}
function parseString(b) {
  const s = b.content;
  if (!b.canAccess(0) || b.at() !== 34)
    return null;
  let end = b.offset + 1;
  while (end < b.length && s[end] !== '"') {
    if (s[end] === "\\") {
      if (end + 1 >= b.length)
        return null;
      end++;
    }
    end++;
  }
  if (end >= b.length || s[end] !== '"')
    return null;
  let out = "";
  let p = b.offset + 1;
  while (p < end) {
    if (s[p] !== "\\") {
      out += s[p++];
      continue;
    }
    let len = 2;
    switch (s[p + 1]) {
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "n":
        out += `
`;
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case '"':
      case "\\":
      case "/":
        out += s[p + 1];
        break;
      case "u": {
        if (end - p < 6)
          return null;
        const first = hex4(s, p + 2);
        let cp;
        if (first >= 56320 && first <= 57343)
          return null;
        if (first >= 55296 && first <= 56319) {
          const second = p + 6;
          if (end - second < 6 || s[second] !== "\\" || s[second + 1] !== "u")
            return null;
          const low = hex4(s, second + 2);
          if (low < 56320 || low > 57343)
            return null;
          cp = 65536 + ((first & 1023) << 10 | low & 1023);
          len = 12;
        } else {
          cp = first;
          len = 6;
        }
        out += utf8Of(cp);
        break;
      }
      default:
        return null;
    }
    p += len;
  }
  b.offset = end + 1;
  const nul = out.indexOf("\x00");
  return nul < 0 ? out : out.slice(0, nul);
}
function parseNumber(b) {
  let n = 0;
  while (b.canAccess(n) && "0123456789+-eE.".includes(b.content[b.offset + n] ?? "x"))
    n++;
  const text = b.content.slice(b.offset, b.offset + n);
  const [v, end] = strtod(text, 0);
  if (end === 0)
    return null;
  b.offset += end;
  return { t: "num", v };
}
function parseValue(b) {
  if (b.canRead(4) && b.startsWith("null")) {
    b.offset += 4;
    return { t: "null" };
  }
  if (b.canRead(5) && b.startsWith("false")) {
    b.offset += 5;
    return { t: "bool", v: false };
  }
  if (b.canRead(4) && b.startsWith("true")) {
    b.offset += 4;
    return { t: "bool", v: true };
  }
  if (!b.canAccess(0))
    return null;
  const c = b.at();
  if (c === 34) {
    const v = parseString(b);
    return v === null ? null : { t: "str", v };
  }
  if (c === 45 || c >= 48 && c <= 57)
    return parseNumber(b);
  if (c === 91 || c === 123)
    return parseContainer(b, c === 123);
  return null;
}
function parseContainer(b, object) {
  const close = object ? 125 : 93;
  const arr = [];
  const obj = [];
  if (b.depth >= NESTING_LIMIT)
    return null;
  b.depth++;
  b.offset++;
  skipWhitespace(b);
  if (!(b.canAccess(0) && b.at() === close)) {
    if (!b.canAccess(0))
      return null;
    b.offset--;
    do {
      if (object && !b.canAccess(1))
        return null;
      b.offset++;
      skipWhitespace(b);
      let key = null;
      if (object) {
        key = parseString(b);
        if (key === null)
          return null;
        skipWhitespace(b);
        if (!b.canAccess(0) || b.at() !== 58)
          return null;
        b.offset++;
        skipWhitespace(b);
      }
      const v = parseValue(b);
      if (v === null)
        return null;
      if (key !== null)
        obj.push([key, v]);
      else
        arr.push(v);
      skipWhitespace(b);
    } while (b.canAccess(0) && b.at() === 44);
    if (!b.canAccess(0) || b.at() !== close)
      return null;
  }
  b.depth--;
  b.offset++;
  return object ? { t: "obj", items: obj } : { t: "arr", items: arr };
}
function parse(text, length, nullTerminated) {
  if (length === 0)
    return null;
  const b = new Buf(text, length);
  if (b.canAccess(4) && text.startsWith("\xEF\xBB\xBF"))
    b.offset += 3;
  skipWhitespace(b);
  const value = parseValue(b);
  if (value === null)
    return null;
  if (nullTerminated) {
    skipWhitespace(b);
    if (b.offset >= b.length || b.at() !== 0)
      return null;
  }
  return { value, end: b.offset };
}
function get(o, name) {
  if (o === null || o.t !== "obj")
    return null;
  for (const [k, v] of o.items)
    if (k === name)
      return v;
  return null;
}
function str(v) {
  return v !== null && v.t === "str" ? v.v : null;
}
function children(v) {
  if (v === null)
    return [];
  if (v.t === "arr")
    return v.items;
  if (v.t === "obj")
    return v.items.map(([, x]) => x);
  return [];
}
var INT_MAX = 2147483647;
var INT_MIN = -2147483648;
function compareDouble(a, b) {
  const max = Math.max(Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= max * Number.EPSILON;
}
function printNumber(d) {
  if (!Number.isFinite(d))
    return "null";
  const vi = d >= INT_MAX ? INT_MAX : d <= INT_MIN ? INT_MIN : Math.trunc(d);
  if (d === vi)
    return String(vi);
  const s = general(d, 15);
  const [back] = strtod(s, 0);
  return compareDouble(back, d) ? s : general(d, 17);
}
function printString(s) {
  let out = '"';
  for (let i = 0;i < s.length; i++) {
    const c = s[i], code = s.charCodeAt(i);
    if (code === 0)
      break;
    if (code > 31 && c !== '"' && c !== "\\")
      out += c;
    else if (c === "\\" || c === '"')
      out += "\\" + c;
    else if (c === "\b")
      out += "\\b";
    else if (c === "\f")
      out += "\\f";
    else if (c === `
`)
      out += "\\n";
    else if (c === "\r")
      out += "\\r";
    else if (c === "\t")
      out += "\\t";
    else
      out += "\\u" + code.toString(16).padStart(4, "0");
  }
  return out + '"';
}
function print(v) {
  switch (v.t) {
    case "null":
      return "null";
    case "bool":
      return v.v ? "true" : "false";
    case "num":
      return printNumber(v.v);
    case "str":
      return printString(v.v);
    case "arr":
      return "[" + v.items.map(print).join(",") + "]";
    case "obj":
      return "{" + v.items.map(([k, x]) => printString(k) + ":" + print(x)).join(",") + "}";
  }
}
var jnull = { t: "null" };
var jbool = (v) => ({ t: "bool", v });
var jnum = (v) => ({ t: "num", v });
var jstr = (v) => ({ t: "str", v });
var jarr = (items) => ({ t: "arr", items });
var jobj = (items) => ({ t: "obj", items });

// ts/decide.ts
import { availableParallelism } from "os";

// ts/env.ts
function getenv(name) {
  const v = process.env[name];
  return v === undefined ? null : utf8Bytes(v);
}

// ts/learned.ts
import { closeSync as closeSync2, constants as constants2, fstatSync, openSync as openSync2, readSync as readSync2 } from "fs";

// ts/measure.ts
import { closeSync, constants, openSync, readdirSync, readSync } from "fs";
var PATH_MAX = 4096;
function slurp(root, path, size) {
  const full = root + path;
  if (full.length >= PATH_MAX)
    return null;
  let fd;
  try {
    fd = openSync(pathOf(full), constants.O_RDONLY);
  } catch {
    return null;
  }
  try {
    const buf = Buffer.alloc(size - 1);
    let total = 0;
    while (total < size - 1) {
      const r = readSync(fd, buf, total, size - 1 - total, null);
      if (r === 0)
        break;
      total += r;
    }
    return fromBuffer(buf.subarray(0, total));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
function listDir(root, path) {
  const full = root + path;
  if (full.length >= PATH_MAX)
    return null;
  try {
    return readdirSync(pathOf(full), { encoding: "buffer" }).map((name) => fromBuffer(name));
  } catch {
    return null;
  }
}
function meminfo(buf, key) {
  for (let p = buf.indexOf(key);p >= 0; p = buf.indexOf(key, p + key.length))
    if (p === 0 || buf[p - 1] === `
`)
      return number(buf, p + key.length);
  return null;
}
function avg10(buf, key) {
  const p = buf.indexOf(key);
  if (p < 0)
    return -1;
  const [v, end] = strtod(buf, p + key.length);
  return end !== p + key.length && v >= 0 && v <= 100 ? v : -1;
}
function readPressure(root) {
  const pr = { full: -1, swap: -1 };
  let buf = slurp(root, "/proc/pressure/memory", 8192);
  if (buf !== null && buf.length > 0)
    pr.full = avg10(cstr(buf), "full avg10=");
  buf = slurp(root, "/proc/meminfo", 8192);
  if (buf !== null && buf.length > 0) {
    const text = cstr(buf);
    const total = meminfo(text, "SwapTotal:");
    const avail = total === null ? null : meminfo(text, "SwapFree:");
    if (total !== null && avail !== null && total > 0n && avail <= total)
      pr.swap = int32(u64((total - avail) * 100n) / total);
  }
  return pr;
}
function psiSome(root) {
  const buf = slurp(root, "/proc/pressure/memory", 8192);
  return buf !== null && buf.length > 0 ? avg10(cstr(buf), "some avg10=") : -1;
}
function zramFill(root) {
  if ((root + "/sys/block").length >= PATH_MAX)
    return -1;
  const names = listDir(root, "/sys/block");
  if (names === null)
    return -1;
  let size = 0n, data = 0n;
  for (const name of names) {
    if (!name.startsWith("zram"))
      continue;
    let buf = slurp(root, "/sys/block/" + name + "/disksize", 256);
    const s = buf !== null && buf.length > 0 ? number(cstr(buf)) : null;
    if (s === null || s === 0n)
      continue;
    buf = slurp(root, "/sys/block/" + name + "/mm_stat", 256);
    const d = buf !== null && buf.length > 0 ? number(cstr(buf)) : null;
    if (d === null)
      continue;
    size = u64(size + s);
    data = u64(data + d);
  }
  return size !== 0n ? int32(u64(data * 100n) / size) : -1;
}

// ts/learned.ts
var LEARNED_FILE = "learned.jsonl";
var LEARNED_BYTES = 1 << 20;
var LEARNED_LINES = 256;
function learnOff() {
  return getenv("LOADGUARD_LEARN") === "0";
}
function stateFile(name) {
  const xdg = getenv("XDG_STATE_HOME"), home = getenv("HOME");
  let path;
  if (xdg !== null && xdg[0] === "/")
    path = xdg + "/loadguard/" + name;
  else if (home !== null && home[0] === "/")
    path = home + "/.local/state/loadguard/" + name;
  else
    return null;
  return path.length < PATH_MAX ? path : null;
}
function readRegular(path, max) {
  let fd;
  try {
    fd = openSync2(pathOf(path), constants2.O_RDONLY | constants2.O_NONBLOCK | constants2.O_NOCTTY);
  } catch (e) {
    return { buf: null, state: e.code === "ENOENT" ? "none" : "unreadable" };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile())
      return { buf: null, state: "unreadable" };
    if (st.size > max)
      return { buf: null, state: "too-large" };
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < st.size) {
      const r = readSync2(fd, buf, n, st.size - n, null);
      if (r === 0)
        break;
      n += r;
    }
    return { buf: fromBuffer(buf.subarray(0, n)), state: "ok" };
  } catch {
    return { buf: null, state: "unreadable" };
  } finally {
    closeSync2(fd);
  }
}
function parseLessonObject(line) {
  const r = parse(line, line.length, false);
  if (r === null)
    return null;
  let end = r.end;
  while (end < line.length && isSpace(line[end]))
    end++;
  if (end !== line.length || r.value.t !== "obj" || str(get(r.value, "command")) === null)
    return null;
  return r.value;
}
function lessonObjects(buf) {
  const out = [];
  let lines = 0;
  for (let line = 0;line < buf.length && lines < LEARNED_LINES; lines++) {
    let end = buf.indexOf(`
`, line);
    if (end < 0)
      end = buf.length;
    const o = parseLessonObject(buf.slice(line, end));
    if (o !== null)
      out.push(o);
    line = end + 1;
  }
  return out;
}
function parseLesson(o) {
  const command = str(get(o, "command"));
  const peak = get(o, "peak_rss"), last = str(get(o, "last_seen"));
  let date = "";
  if (last !== null && last.length >= 10) {
    let i = 0;
    for (;i < 10; i++)
      if (i === 4 || i === 7 ? last[i] !== "-" : !isDigit(last[i]))
        break;
    if (i === 10)
      date = last.slice(0, 10);
  }
  return { command, peak: peak !== null && peak.t === "num" && peak.v > 0 ? peak.v : -1, last: date };
}
var loaded = null;
function loadLessons() {
  if (loaded !== null)
    return loaded;
  loaded = { state: "off", lessons: [] };
  if (learnOff())
    return loaded;
  loaded.state = "none";
  const path = stateFile(LEARNED_FILE);
  if (path === null)
    return loaded;
  const { buf, state } = readRegular(path, LEARNED_BYTES);
  loaded.state = state;
  if (buf === null)
    return loaded;
  for (const o of lessonObjects(buf))
    loaded.lessons.push(parseLesson(o));
  return loaded;
}
function learnedFile() {
  return stateFile(LEARNED_FILE);
}
function lessonFor(command) {
  return loadLessons().lessons.find((l) => l.command === command) ?? null;
}
function humanSize(bytes) {
  return bytes >= 1073741824 ? fixed(bytes / 1073741824, 1) + " GiB" : fixed(bytes / 1048576, 0) + " MiB";
}
function lessonLabel(ls, size) {
  let label = fit("learned", size);
  if (ls.peak > 0)
    label += fit(": peaked at " + fit(humanSize(ls.peak), 32) + " RSS", size - label.length);
  if (ls.last !== "")
    label += fit(" on " + ls.last, size - label.length);
  return label;
}
function cut(s, size) {
  if (s.length < size)
    return s;
  let n = size - 4;
  while (n > 0 && (s.charCodeAt(n) & 192) === 128)
    n--;
  return s.slice(0, n) + "...";
}

// ts/payload.ts
var MAX_PAYLOAD = 8 << 20;
async function readAll(stream) {
  const parts = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size <= MAX_PAYLOAD)
      parts.push(chunk);
  }
  if (size > MAX_PAYLOAD)
    return null;
  const buf = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    buf.set(part, at);
    at += part.length;
  }
  return buf;
}
function parsePayload(buf) {
  const text = fromBuffer(buf);
  if (!validUtf8(text))
    return null;
  return parse(text + "\x00", text.length + 1, true)?.value ?? null;
}
function bashToolInput(payload) {
  if (payload === null || payload.t !== "obj")
    return null;
  if (str(get(payload, "tool_name")) !== "Bash")
    return null;
  const input = get(payload, "tool_input");
  if (input === null || input.t !== "obj" || str(get(input, "command")) === null)
    return null;
  return input;
}
function bashCommand(payload) {
  return str(get(bashToolInput(payload), "command"));
}

// ts/slots.ts
import { readlinkSync } from "fs";
var SLICE = "app-loadguard.slice";
var SHOWN = 3;
var MAX_DEPTH = 64;
var LABEL_SIZE2 = 48;
var HOLDER_SIZE = 160;
var CMDLINE_SIZE = 1 << 16;
var INT_MAX2 = 2147483647;
function sanitize(s) {
  const utf8 = validUtf8(s);
  let out = "";
  for (let i = 0;i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c < 32 || c === 127 || c >= 128 && !utf8 ? "?" : s[i];
  }
  return out;
}
function readPpid(root, pid) {
  const raw = slurp(root, "/proc/" + pid + "/stat", 1024);
  if (raw === null || raw.length === 0)
    return null;
  const buf = cstr(raw);
  let p = buf.lastIndexOf(")");
  if (p < 0)
    return null;
  p++;
  while (isSpace(buf[p]))
    p++;
  if (p >= buf.length)
    return null;
  p++;
  while (isSpace(buf[p]))
    p++;
  const m = /^[+-]?[0-9]+/.exec(buf.slice(p));
  if (m === null)
    return null;
  let v = BigInt(m[0]);
  const LONG = 1n << 63n;
  if (v >= LONG)
    v = LONG - 1n;
  if (v < -LONG)
    v = -LONG;
  return Number(BigInt.asIntN(32, v));
}
function learnedShell(av) {
  if (loadLessons().lessons.length === 0)
    return null;
  const cmd = shellCommand(av, 0 /* ANY */);
  if (cmd === null || lessonFor(cmd) === null)
    return null;
  return cut(cmd, LABEL_SIZE2);
}
function processKind(root, pid) {
  const none = { kind: 0 /* NONE */, label: "" };
  const buf = slurp(root, "/proc/" + pid + "/cmdline", CMDLINE_SIZE);
  if (buf === null || buf.length === 0)
    return none;
  let av = splitArgv(buf, MAX_WORDS);
  if (av.length === 1 && av[0].includes(" "))
    av = av[0].split(" ").filter((w) => w !== "").slice(0, MAX_WORDS);
  const m = classify(av);
  if (m === null) {
    if (buf.length >= CMDLINE_SIZE - 1)
      return none;
    const label = learnedShell(av);
    return label === null ? none : { kind: 5 /* LEARNED */, label };
  }
  let label = fit(base(av[m.at]), LABEL_SIZE2);
  for (let i = m.at + 1;i < av.length; i++) {
    const arg = av[i];
    if (label.length + 1 + arg.length >= LABEL_SIZE2) {
      if (label.length + 4 < LABEL_SIZE2)
        label += " ...";
      break;
    }
    label += " " + arg;
  }
  return { kind: m.kind, label };
}
function holdsSlot(k) {
  return k !== 0 /* NONE */ && k !== 4 /* AGENT */;
}
function describe(root, p) {
  const path = root + "/proc/" + p.pid + "/cwd";
  let cwd = null;
  if (path.length < PATH_MAX) {
    try {
      cwd = fromBuffer(readlinkSync(pathOf(path), { encoding: "buffer" })).slice(0, PATH_MAX - 1);
    } catch {
      cwd = null;
    }
  }
  let out;
  if (cwd === null || cwd.length === 0) {
    out = fit(p.label, HOLDER_SIZE);
  } else {
    cwd = cstr(cwd);
    const home = getenv("HOME");
    const hl = home !== null ? cstr(home).length : 0;
    let where = cwd;
    if (home !== null && hl > 1 && cwd.startsWith(cstr(home)) && (cwd.length === hl || cwd[hl] === "/"))
      where = "~" + cwd.slice(hl);
    out = p.label + " in " + where;
    if (out.length >= HOLDER_SIZE)
      out = out.slice(0, HOLDER_SIZE - 4) + "...";
  }
  return sanitize(out);
}
function scanSlots(root) {
  const sl = { busy: 0, holders: [] };
  const names = listDir(root, "/proc");
  if (names === null)
    return sl;
  const ps = [];
  for (const name of names) {
    if (!/^[0-9]+$/.test(name))
      continue;
    const big = BigInt(name);
    if (big <= 0n || big > BigInt(INT_MAX2))
      continue;
    const pid = Number(big);
    const cgroup = slurp(root, "/proc/" + pid + "/cgroup", 4096);
    if (cgroup === null || cgroup.length === 0 || !cstr(cgroup).includes("/" + SLICE + "/"))
      continue;
    const ppid = readPpid(root, pid);
    if (ppid === null)
      continue;
    ps.push({ pid, ppid, ...processKind(root, pid) });
  }
  ps.sort((a, b) => a.pid - b.pid);
  const byPid = new Map;
  for (const p of ps)
    if (!byPid.has(p.pid))
      byPid.set(p.pid, p);
  const heavyAbove = (p) => {
    for (let depth = 0;depth < MAX_DEPTH; depth++) {
      const up = byPid.get(p.ppid);
      if (up === undefined)
        return false;
      if (holdsSlot(up.kind))
        return true;
      p = up;
    }
    return false;
  };
  for (const p of ps) {
    if (!holdsSlot(p.kind) || heavyAbove(p))
      continue;
    if (sl.holders.length < SHOWN)
      sl.holders.push(describe(root, p));
    sl.busy++;
  }
  return sl;
}

// ts/decide.ts
var PSI_FULL_DEFAULT = 10;
var SWAP_USED_DEFAULT = 90;
var LEARN_RSS_DEFAULT = 20;
var LIMITS = {
  psiFull: { env: "LOADGUARD_PSI_FULL", lo: 1, hi: 100 },
  swapUsed: { env: "LOADGUARD_SWAP_USED", lo: 1, hi: 100 },
  slots: { env: "LOADGUARD_HEAVY_SLOTS", lo: 1, hi: 4096 },
  learnRss: { env: "LOADGUARD_LEARN_RSS", lo: 1, hi: 100 }
};
function envInt(name, def, lo, hi) {
  const s = getenv(name);
  if (s === null || !isDigit(s[0]))
    return def;
  let v = 0, i = 0;
  for (;isDigit(s[i]); i++)
    if ((v = v * 10 + (s.charCodeAt(i) - 48)) > hi)
      return def;
  if (s[i] === "%")
    i++;
  return i === s.length && v >= lo ? v : def;
}
function limit(which, def) {
  const l = LIMITS[which];
  return envInt(l.env, def, l.lo, l.hi);
}
function throttleOff() {
  return getenv("LOADGUARD_THROTTLE") === "0";
}
var nprocOverride = null;
function setNproc(n) {
  nprocOverride = n;
}
function defaultSlots() {
  const n = nprocOverride ?? availableParallelism();
  return n >= 2 ? Math.floor(n / 2) : 1;
}

class Text {
  size;
  t = "";
  constructor(size) {
    this.size = size;
  }
  add(s) {
    if (this.t.length + 1 >= this.size)
      return;
    this.t = (this.t + s).slice(0, this.size - 1);
  }
}
function pressureFigures(r, pr, c) {
  if (pr.full >= 0)
    r.add("memory pressure full=" + fixed(pr.full, 1) + "% (limit " + c.psiFull + "%)");
  else
    r.add("memory pressure n/a");
  if (pr.swap >= 0)
    r.add(", swap " + pr.swap + "% used (limit " + c.swapUsed + "%)");
}
function measures(r, root, pr, c) {
  const zram = zramFill(root);
  pressureFigures(r, pr, c);
  if (zram >= 0)
    r.add(", zram " + zram + "% full");
  r.add(`.
`);
}
function advice(r, m, slots) {
  r.add((slots ? "Wait for one to finish, then retry" : "Wait and retry later") + "; light commands (git status, ls, cat) still run.");
  switch (m.kind) {
    case 1 /* PROVE */:
      if (slots)
        r.add(" When you retry, run fewer tests: `prove -l t/foo.t` instead of `-r`.");
      break;
    case 2 /* SUITE */:
      if (slots)
        r.add(" When you retry, run a single test file instead of the whole suite.");
      break;
    case 4 /* AGENT */:
      r.add(" Do not start new `claude -p`/`claude --bg` or `codex exec`/`codex review` sessions now; do the work in this one.");
      break;
    default:
      break;
  }
}
function newVerdict() {
  return {
    off: false,
    m: null,
    pressured: false,
    scanned: false,
    c: { psiFull: 0, swapUsed: 0, slots: 0 },
    pr: { full: -1, swap: -1 },
    sl: { busy: 0, holders: [] }
  };
}
function underPressure(root, v) {
  v.c.psiFull = limit("psiFull", PSI_FULL_DEFAULT);
  v.c.swapUsed = limit("swapUsed", SWAP_USED_DEFAULT);
  v.pr = readPressure(root);
  v.scanned = false;
  v.pressured = v.pr.full >= v.c.psiFull || v.pr.swap >= v.c.swapUsed;
  return v.pressured;
}
function noRoom(root, v) {
  if (underPressure(root, v))
    return true;
  v.c.slots = limit("slots", defaultSlots());
  v.sl = scanSlots(root);
  v.scanned = true;
  return v.sl.busy >= v.c.slots;
}
function learnedCommand(command) {
  const ls = lessonFor(command);
  return ls === null ? null : { kind: 5 /* LEARNED */, at: 0, label: lessonLabel(ls, 64) };
}
function fromCodex(payload, event) {
  if (event !== "SessionStart")
    return str(get(payload, "turn_id")) !== null;
  const root = getenv("PLUGIN_ROOT"), claudeRoot = getenv("CLAUDE_PLUGIN_ROOT");
  return root !== null && claudeRoot !== null && root === claudeRoot;
}
var REASON_MAX = 1024;
function objection(root, command, codex, v) {
  v.m = null;
  v.pressured = v.scanned = false;
  v.off = throttleOff();
  if (v.off)
    return null;
  v.m = heavyCommand(command) ?? learnedCommand(command);
  if (v.m === null)
    return null;
  if (!noRoom(root, v))
    return null;
  const r = new Text(REASON_MAX);
  r.add("loadguard: heavy command refused (" + v.m.label + "): ");
  if (v.scanned) {
    r.add(v.sl.busy + "/" + v.c.slots + " heavy slots busy (");
    v.sl.holders.forEach((h, i) => r.add((i ? "; " : "") + h));
    if (v.sl.busy > v.sl.holders.length)
      r.add("; +" + (v.sl.busy - v.sl.holders.length) + " more");
    r.add("), ");
  }
  measures(r, root, v.pr, v.c);
  advice(r, v.m, v.scanned);
  return codex && r.t.endsWith(".") ? r.t.slice(0, -1) : r.t;
}
var CONTEXT_EVENTS = ["UserPromptSubmit", "SessionStart"];
function contextEvent(payload) {
  if (payload === null || payload.t !== "obj")
    return null;
  const name = str(get(payload, "hook_event_name"));
  return name !== null && CONTEXT_EVENTS.includes(name) ? name : null;
}
function situation(root, codex, v) {
  v.pressured = v.scanned = false;
  v.off = throttleOff();
  if (v.off || !underPressure(root, v))
    return null;
  const line = new Text(REASON_MAX);
  line.add("loadguard: ");
  pressureFigures(line, v.pr, v.c);
  line.add(". Heavy commands refused until it eases: prove, make test, builds, new claude -p/--bg. " + "Light commands still run" + (codex ? "" : "; see `loadguard status`") + ".");
  return line.t;
}
function respond(kv) {
  return print(jobj([["hookSpecificOutput", jobj(kv.map(([k, x]) => [k, jstr(x)]))]]));
}
function hook(root, payload) {
  const event = contextEvent(payload);
  const v = newVerdict();
  if (event !== null) {
    const line = situation(root, fromCodex(payload, event), v);
    return line === null ? "" : respond([["hookEventName", event], ["additionalContext", line]]);
  }
  const command = bashCommand(payload);
  if (command === null)
    return "";
  const reason = objection(root, command, fromCodex(payload, null), v);
  return reason === null ? "" : respond([
    ["hookEventName", "PreToolUse"],
    ["permissionDecision", "deny"],
    ["permissionDecisionReason", reason]
  ]);
}

// node_modules/@getty/agent-bun-runtime/dist/context.js
function createInvocation(parts) {
  const location = { processCwd: parts.processCwd };
  if (parts.hostWorkingDirectory !== undefined)
    location.hostWorkingDirectory = parts.hostWorkingDirectory;
  const identity = {};
  if (parts.hostSessionId !== undefined)
    identity.hostSessionId = parts.hostSessionId;
  if (parts.hostTurnId !== undefined)
    identity.hostTurnId = parts.hostTurnId;
  const invocation = {
    envelopeVersion: 1,
    host: Object.freeze({ kind: parts.host.kind, surface: parts.host.surface }),
    event: Object.freeze({ nativeName: parts.nativeEvent }),
    location: Object.freeze(location),
    identity: Object.freeze(identity),
    native: Object.freeze({ input: deepFreeze(parts.nativeInput) })
  };
  if (parts.tool !== undefined) {
    invocation.tool = Object.freeze({ name: parts.tool.name, input: deepFreeze(parts.tool.input) });
  }
  return Object.freeze(invocation);
}
function deepFreeze(value) {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value))
      deepFreeze(child);
  }
  return value;
}

// node_modules/@getty/agent-bun-runtime/dist/codec.js
var create;
var implementationOf;

class HookCodec {
  host;
  #implementation;
  constructor(host, implementation) {
    this.host = host;
    this.#implementation = implementation;
    Object.freeze(this);
  }
  static {
    create = (host, implementation) => new HookCodec(host, implementation);
    implementationOf = (codec) => (#implementation in codec) ? codec.#implementation : undefined;
  }
}
function defineCodec(host, implementation) {
  return create(host, Object.freeze({ decode: implementation.decode, encode: implementation.encode }));
}
function codecImplementation(codec) {
  const implementation = typeof codec === "object" && codec !== null ? implementationOf(codec) : undefined;
  if (implementation === undefined) {
    throw new TypeError("the codec is not one of this package's codecs");
  }
  return implementation;
}
function decodeGenericEvent(host, event, input, { processCwd }) {
  return createInvocation({
    host,
    nativeEvent: event,
    processCwd,
    hostWorkingDirectory: typeof input.cwd === "string" ? input.cwd : undefined,
    hostSessionId: typeof input.session_id === "string" ? input.session_id : undefined,
    nativeInput: input
  });
}

// node_modules/@getty/agent-bun-runtime/dist/errors.js
class AgentRuntimeError extends Error {
  name = "AgentRuntimeError";
  code;
  stage;
  constructor(code, stage, message, options) {
    super(message, options);
    this.code = code;
    this.stage = stage;
  }
}

// node_modules/@getty/agent-bun-runtime/dist/effects.js
var PLACEMENTS = [
  "session-start-input",
  "subagent-input",
  "prompt-input",
  "tool-result",
  "tool-batch-result"
];
var DECISIONS = ["allow", "deny", "ask"];
var FIELDS = {
  "no-decision": ["kind"],
  "add-context": ["kind", "text", "audience", "placement"],
  "tool-permission": ["kind", "decision", "reason"],
  "tool-input": ["kind", "input"],
  "notify-user": ["kind", "text"],
  "compaction-instructions": ["kind", "text"]
};
function invalid(message) {
  return new AgentRuntimeError("HOOK_EFFECT_INVALID", "effect", message);
}
function unsupported(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "effect", message);
}
function validateEffect(value) {
  if (value === undefined)
    throw invalid("the handler returned no effect");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid("the effect is not an object");
  }
  const effect = value;
  const kind = effect.kind;
  if (typeof kind !== "string")
    throw invalid("the effect has no string kind");
  if (!Object.hasOwn(FIELDS, kind))
    throw unsupported(`effect kind ${JSON.stringify(kind)} is not supported`);
  const allowed = FIELDS[kind];
  for (const key of Object.keys(effect)) {
    if (!allowed.includes(key))
      throw invalid(`effect ${kind} has an unknown field ${JSON.stringify(key)}`);
  }
  if (kind === "add-context") {
    if (typeof effect.text !== "string" || effect.text === "") {
      throw invalid("add-context needs a non-empty string text");
    }
    if (typeof effect.audience !== "string")
      throw invalid("add-context needs an audience");
    if (effect.audience !== "model") {
      throw unsupported(`add-context audience ${JSON.stringify(effect.audience)} is not supported`);
    }
    if (typeof effect.placement !== "string")
      throw invalid("add-context needs a placement");
    if (!PLACEMENTS.includes(effect.placement)) {
      throw unsupported(`add-context placement ${JSON.stringify(effect.placement)} is not supported`);
    }
  }
  if (kind === "notify-user" && (typeof effect.text !== "string" || effect.text === "")) {
    throw invalid("notify-user needs a non-empty string text");
  }
  if (kind === "compaction-instructions" && (typeof effect.text !== "string" || effect.text === "")) {
    throw invalid("compaction-instructions needs a non-empty string text");
  }
  if (kind === "tool-permission") {
    if (typeof effect.decision !== "string")
      throw invalid("tool-permission needs a decision");
    if (!DECISIONS.includes(effect.decision)) {
      throw unsupported(`tool-permission decision ${JSON.stringify(effect.decision)} is not supported`);
    }
    if (effect.reason === undefined) {
      if (effect.decision === "deny")
        throw invalid("tool-permission deny needs a non-empty string reason");
    } else if (typeof effect.reason !== "string" || effect.reason === "") {
      throw invalid("tool-permission reason must be a non-empty string");
    }
  }
  if (kind === "tool-input" && !(isPlainObject(effect.input) && isJson(effect.input, new Set))) {
    throw invalid("tool-input needs an input that is a plain JSON object");
  }
  return effect;
}
function validateEffects(value) {
  if (!Array.isArray(value))
    return Object.freeze([validateEffect(value)]);
  if (value.length === 0)
    throw invalid("the handler returned an empty list of effects");
  const effects = Array.from(value, (element) => validateEffect(element));
  const kinds = new Set;
  for (const { kind } of effects) {
    if (kinds.has(kind))
      throw invalid(`the list of effects has more than one ${kind}`);
    kinds.add(kind);
  }
  if (effects.length > 1 && kinds.has("no-decision")) {
    throw invalid("no-decision cannot be combined with other effects");
  }
  return Object.freeze(effects);
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function isJson(value, open) {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return true;
  if (typeof value === "number")
    return Number.isFinite(value);
  if (!(Array.isArray(value) || isPlainObject(value)) || open.has(value))
    return false;
  open.add(value);
  const ok = Object.values(value).every((child) => isJson(child, open));
  open.delete(value);
  return ok;
}

// node_modules/@getty/agent-bun-runtime/dist/input.js
var DEFAULT_MAX_INPUT_BYTES = 1024 * 1024;
var OPEN_BRACE = 123;
var CLOSE_BRACE = 125;
var OPEN_BRACKET = 91;
var CLOSE_BRACKET = 93;
var QUOTE = 34;
var BACKSLASH = 92;
var BOM = [239, 187, 191];
function isWhitespace(byte) {
  return byte === 32 || byte === 9 || byte === 10 || byte === 13;
}
function inputError(message, cause) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "input", message, cause === undefined ? undefined : { cause });
}
async function readJsonObject(stream, options = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_INPUT_BYTES;
  if (maxBytes !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new RangeError(`maxBytes must be a positive integer or Infinity, got ${maxBytes}`);
  }
  const reader = stream.getReader();
  try {
    return parse2(await scan(reader, maxBytes));
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function scan(reader, maxBytes) {
  const parts = [];
  let consumed = 0;
  let bomBytes = 0;
  let started = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (;; ) {
    let result;
    try {
      result = await reader.read();
    } catch (cause) {
      throw inputError(`stdin could not be read: ${describe2(cause)}`, cause);
    }
    if (result.done || result.value === undefined) {
      throw inputError(started ? "stdin ended inside the JSON object (incomplete input)" : bomBytes > 0 && bomBytes < BOM.length ? "stdin is not a JSON object" : "stdin is empty: expected one JSON object");
    }
    const chunk = result.value;
    let from = 0;
    for (let i = 0;i < chunk.length; i++) {
      if (consumed + i >= maxBytes) {
        throw inputError(`stdin holds more than ${maxBytes} bytes before the end of the JSON object`);
      }
      const byte = chunk[i];
      if (!started) {
        const offset = consumed + i;
        if (offset === bomBytes && offset < BOM.length && byte === BOM[offset]) {
          bomBytes++;
          continue;
        }
        if (bomBytes > 0 && bomBytes < BOM.length)
          throw inputError("stdin is not a JSON object");
        if (isWhitespace(byte))
          continue;
        if (byte !== OPEN_BRACE)
          throw inputError("stdin is not a JSON object");
        started = true;
        depth = 1;
        from = i;
        continue;
      }
      if (inString) {
        if (escaped)
          escaped = false;
        else if (byte === BACKSLASH)
          escaped = true;
        else if (byte === QUOTE)
          inString = false;
      } else if (byte === QUOTE) {
        inString = true;
      } else if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
        depth++;
      } else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
        depth--;
        if (depth === 0) {
          parts.push(chunk.subarray(from, i + 1));
          return concat(parts);
        }
      }
    }
    if (started)
      parts.push(chunk.subarray(from));
    consumed += chunk.length;
  }
}
function parse2(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    throw inputError("stdin is not valid UTF-8", cause);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw inputError(`stdin is not valid JSON: ${describe2(cause)}`, cause);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw inputError("stdin is not a JSON object");
  }
  return value;
}
function concat(parts) {
  if (parts.length === 1)
    return parts[0];
  let length = 0;
  for (const part of parts)
    length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function describe2(cause) {
  return cause instanceof Error ? cause.message : String(cause);
}

// node_modules/@getty/agent-bun-runtime/dist/output.js
import { writeSync } from "fs";
async function writeFd(fd, bytes) {
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    } catch (error) {
      if (error.code !== "EAGAIN")
        throw error;
    }
    if (written > 0) {
      offset += written;
      wait = 1;
    } else {
      await Bun.sleep(wait);
      wait = Math.min(wait * 2, 50);
    }
  }
}
async function writeStdout(bytes) {
  await writeFd(1, bytes);
}
async function writeOutput(output, write = writeStdout) {
  if (output.byteLength === 0)
    return;
  await write(output);
}

// node_modules/@getty/agent-bun-runtime/dist/main.js
var encoder = new TextEncoder;
async function main(options) {
  const writeError = options.stderr ?? writeStderr;
  const policy = options.onFailure ?? "open";
  if (policy !== "open" && policy !== "closed" && policy !== "silent") {
    await report(writeError, new AgentRuntimeError("INTERNAL_ERROR", "input", `main(): onFailure must be "open", "closed" or "silent", got ${describeValue(policy)}`));
    return 1;
  }
  const failed = policy === "closed" ? 2 : policy === "silent" ? 0 : 1;
  let output;
  try {
    output = await respond2(options);
  } catch (error) {
    await report(writeError, error);
    return failed;
  }
  try {
    await writeOutput(output, options.stdout ?? writeStdout);
  } catch (cause) {
    await report(writeError, new AgentRuntimeError("OUTPUT_FAILED", "output", `stdout could not be written: ${describe3(cause)}`, { cause }));
    return failed;
  }
  return 0;
}
async function respond2(options) {
  const codec = codecImplementation(options.codec);
  const input = await step("input", () => readJsonObject(options.stdin ?? Bun.stdin.stream(), options.maxInputBytes === undefined ? {} : { maxBytes: options.maxInputBytes }));
  const invocation = await step("decode", () => codec.decode(input, { processCwd: options.cwd ?? process.cwd() }));
  const context = Object.freeze({ invocation, env: options.env ?? process.env });
  const effects = validateEffects(await step("handler", () => options.handler(context)));
  const text = await step("encode", () => {
    const encoded = codec.encode(effects, invocation);
    if (typeof encoded !== "string")
      throw new Error("the codec returned no string");
    if (encoded === "" && effects[0]?.kind !== "no-decision") {
      throw new Error(`the codec returned no output for ${effects.map(({ kind }) => kind).join(", ")}`);
    }
    return encoded;
  });
  return encoder.encode(text);
}
async function step(stage, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AgentRuntimeError)
      throw error;
    const code = stage === "handler" ? "HANDLER_FAILED" : "INTERNAL_ERROR";
    const message = stage === "handler" ? describe3(error) : `${stage} failed: ${describe3(error)}`;
    throw new AgentRuntimeError(code, stage, message, { cause: error });
  }
}
async function report(writeError, error) {
  const typed = error instanceof AgentRuntimeError ? error : new AgentRuntimeError("INTERNAL_ERROR", "input", describe3(error), { cause: error });
  const line = `agent-bun-runtime: ${typed.code}: ${typed.message.replace(/[\r\n]+/g, " ")}
`;
  try {
    await writeError(line);
  } catch {}
}
async function writeStderr(text) {
  await writeFd(2, new TextEncoder().encode(text));
}
function describeValue(value) {
  if (typeof value === "string")
    return JSON.stringify(value);
  if (value === null)
    return "null";
  return typeof value === "object" ? "an object" : String(value);
}
function describe3(value) {
  if (value instanceof Error)
    return value.message || value.name;
  return String(value);
}
// node_modules/@getty/agent-bun-runtime/dist/claude-code.js
var LIFTED_COMMON = ["session_id", "cwd"];
var EVENTS = {
  SessionStart: {
    placement: "session-start-input"
  },
  UserPromptSubmit: {
    placement: "prompt-input"
  },
  PreToolUse: {
    placement: "tool-result",
    tool: true
  },
  PostToolUse: {
    placement: "tool-result",
    tool: true
  },
  CwdChanged: {},
  PreCompact: {
    instructions: true
  },
  PostToolBatch: {
    placement: "tool-batch-result"
  }
};
var HOST = { kind: "claude-code", surface: "command-hook" };
function isClaudeCodeEvent(name) {
  return Object.hasOwn(EVENTS, name);
}
function typeName(value) {
  if (value === null)
    return "null";
  if (Array.isArray(value))
    return "an array";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}
function inputInvalid(message) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "decode", message);
}
function unsupported2(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "encode", message);
}
function checkString(input, key, event) {
  const value = input[key];
  if (value === undefined || typeof value === "string")
    return;
  throw inputInvalid(`Claude Code ${event} input: ${key} is ${typeName(value)}, expected a string`);
}
function stringField(input, key) {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}
var claudeCode = defineCodec("claude-code", {
  decode(input, { processCwd }) {
    const event = input.hook_event_name;
    if (typeof event !== "string") {
      throw inputInvalid(`Claude Code input: hook_event_name is ${typeName(event)}, expected a string`);
    }
    if (!isClaudeCodeEvent(event))
      return decodeGenericEvent(HOST, event, input, { processCwd });
    const rule = EVENTS[event];
    for (const key of LIFTED_COMMON)
      checkString(input, key, event);
    if (rule.tool === true)
      checkString(input, "tool_name", event);
    const toolName = stringField(input, "tool_name");
    const tool = rule.tool === true && toolName !== undefined && input.tool_input !== undefined ? { name: toolName, input: input.tool_input } : undefined;
    return createInvocation({
      host: HOST,
      nativeEvent: event,
      processCwd,
      hostWorkingDirectory: stringField(input, "cwd"),
      hostSessionId: stringField(input, "session_id"),
      tool,
      nativeInput: input
    });
  },
  encode(effects, invocation) {
    if (effects.length === 1 && effects[0]?.kind === "no-decision")
      return "";
    const event = invocation.event.nativeName;
    if (!isClaudeCodeEvent(event)) {
      throw unsupported2(`the Claude Code codec has no rules for event ${JSON.stringify(event)}: only no-decision`);
    }
    if (EVENTS[event].instructions === true)
      return encodeInstructions(event, effects);
    let systemMessage;
    let additionalContext;
    let permission;
    let updatedInput;
    for (const effect of effects) {
      switch (effect.kind) {
        case "notify-user":
          systemMessage = effect.text;
          break;
        case "add-context": {
          const placement = EVENTS[event].placement;
          if (placement === undefined) {
            throw unsupported2(`Claude Code ${event} cannot deliver add-context`);
          }
          if (effect.placement !== placement) {
            throw unsupported2(`Claude Code ${event} cannot deliver add-context at placement ${JSON.stringify(effect.placement)}, only ${placement}`);
          }
          additionalContext = effect.text;
          break;
        }
        case "tool-permission":
          if (event !== "PreToolUse")
            throw unsupported2(`Claude Code ${event} cannot deliver tool-permission`);
          permission = effect;
          break;
        case "tool-input":
          if (event !== "PreToolUse")
            throw unsupported2(`Claude Code ${event} cannot deliver tool-input`);
          updatedInput = effect.input;
          break;
        case "compaction-instructions":
          throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions, only PreCompact`);
        default: {
          const kind = effect.kind;
          throw unsupported2(`Claude Code ${event} cannot deliver effect ${JSON.stringify(kind)} in this list`);
        }
      }
    }
    if (permission?.decision === "deny" && updatedInput !== undefined) {
      throw unsupported2(`Claude Code ${event} cannot deliver tool-input with a tool-permission deny`);
    }
    const specific = {};
    if (permission !== undefined) {
      specific.permissionDecision = permission.decision;
      if (permission.reason !== undefined)
        specific.permissionDecisionReason = permission.reason;
    }
    if (updatedInput !== undefined)
      specific.updatedInput = updatedInput;
    if (additionalContext !== undefined)
      specific.additionalContext = additionalContext;
    const output = {};
    if (systemMessage !== undefined)
      output.systemMessage = systemMessage;
    if (Object.keys(specific).length > 0)
      output.hookSpecificOutput = { hookEventName: event, ...specific };
    if (Object.keys(output).length === 0)
      throw unsupported2("the Claude Code codec received no effect to deliver");
    return `${JSON.stringify(output)}
`;
  }
});
function encodeInstructions(event, effects) {
  for (const effect of effects) {
    if (effect.kind === "compaction-instructions")
      continue;
    throw unsupported2(`Claude Code ${event} cannot deliver effect ${JSON.stringify(effect.kind)}: its stdout is plain text for the compaction summary, where hook JSON lands verbatim, and only compaction-instructions, alone, encodes`);
  }
  const effect = effects[0];
  if (effects.length !== 1 || effect?.kind !== "compaction-instructions") {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions beside another effect`);
  }
  const trimmed = effect.text.trim();
  if (trimmed === "") {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions that are only white space: Claude Code drops them`);
  }
  if (trimmed.startsWith("{")) {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions that start with "{": Claude Code may read such stdout as hook JSON`);
  }
  return `${effect.text}
`;
}

// node_modules/@getty/agent-bun-runtime/dist/codex.js
var EVENTS2 = {
  SessionStart: {
    lifts: [],
    placement: "session-start-input"
  },
  SubagentStart: {
    lifts: ["turn_id"],
    placement: "subagent-input"
  },
  UserPromptSubmit: {
    lifts: ["turn_id"],
    placement: "prompt-input"
  },
  PreToolUse: {
    lifts: ["turn_id", "tool_name"],
    placement: "tool-result"
  },
  PostToolUse: {
    lifts: ["turn_id", "tool_name"],
    placement: "tool-result"
  }
};
var COMMAND_TOOLS = ["Bash", "apply_patch"];
var HOST2 = { kind: "codex", surface: "command-hook" };
var LONE_SURROGATE = /\p{Cs}/u;
var RUST_BLANK = /^\p{White_Space}*$/u;
function isCodexEvent(name) {
  return Object.hasOwn(EVENTS2, name);
}
function typeName2(value) {
  if (value === null)
    return "null";
  if (Array.isArray(value))
    return "an array";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}
function inputInvalid2(message) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "decode", message);
}
function unsupported3(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "encode", message);
}
function stringField2(input, key) {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}
function hasLoneSurrogate(value) {
  if (typeof value === "string")
    return LONE_SURROGATE.test(value);
  if (typeof value !== "object" || value === null)
    return false;
  if (Array.isArray(value))
    return value.some(hasLoneSurrogate);
  return Object.entries(value).some(([key, child]) => LONE_SURROGATE.test(key) || hasLoneSurrogate(child));
}
var codex = defineCodec("codex", {
  decode(input, { processCwd }) {
    const event = input.hook_event_name;
    if (typeof event !== "string") {
      throw inputInvalid2(`Codex input: hook_event_name is ${typeName2(event)}, expected a string`);
    }
    if (!isCodexEvent(event))
      return decodeGenericEvent(HOST2, event, input, { processCwd });
    const lifts = EVENTS2[event].lifts;
    for (const key of ["session_id", "cwd", ...lifts]) {
      const value = input[key];
      if (value === undefined || typeof value === "string")
        continue;
      throw inputInvalid2(`Codex ${event} input: ${key} is ${typeName2(value)}, expected a string`);
    }
    const toolName = stringField2(input, "tool_name");
    const hasTool = lifts.includes("tool_name") && toolName !== undefined && input.tool_input !== undefined;
    return createInvocation({
      host: HOST2,
      nativeEvent: event,
      processCwd,
      hostWorkingDirectory: stringField2(input, "cwd"),
      hostSessionId: stringField2(input, "session_id"),
      hostTurnId: lifts.includes("turn_id") ? stringField2(input, "turn_id") : undefined,
      tool: hasTool ? { name: toolName, input: input.tool_input } : undefined,
      nativeInput: input
    });
  },
  encode(effects, invocation) {
    const event = invocation.event.nativeName;
    if (effects.every((effect) => effect.kind === "no-decision"))
      return "";
    if (!isCodexEvent(event)) {
      throw unsupported3(`the Codex codec has no rules for event ${JSON.stringify(event)}: only no-decision`);
    }
    const kinds = effects.map((effect) => effect.kind);
    if (event === "PreToolUse" && kinds.includes("tool-permission") && kinds.includes("tool-input")) {
      throw unsupported3("Codex PreToolUse cannot deliver tool-permission and tool-input together: Codex fails the hook on updatedInput beside deny, and its allow beside updatedInput grants nothing");
    }
    let specific;
    let context;
    let systemMessage;
    for (const effect of effects) {
      switch (effect.kind) {
        case "no-decision":
          break;
        case "notify-user":
          if (LONE_SURROGATE.test(effect.text)) {
            throw unsupported3(`Codex ${event} cannot deliver notify-user text with an unpaired UTF-16 surrogate`);
          }
          systemMessage = effect.text;
          break;
        case "add-context":
          context = encodeContext(event, effect);
          break;
        case "tool-permission":
          if (event !== "PreToolUse")
            throw unsupported3(`Codex ${event} cannot deliver tool-permission, only PreToolUse`);
          specific = encodePermission(effect);
          break;
        case "tool-input":
          if (event !== "PreToolUse")
            throw unsupported3(`Codex ${event} cannot deliver tool-input, only PreToolUse`);
          specific = encodeToolInput(effect, invocation);
          break;
        default: {
          const kind = effect.kind;
          throw unsupported3(`Codex ${event} cannot deliver effect ${JSON.stringify(kind)}`);
        }
      }
    }
    const output = {};
    if (specific !== undefined || context !== undefined) {
      output.hookSpecificOutput = { hookEventName: event, ...specific, ...context };
    }
    if (systemMessage !== undefined)
      output.systemMessage = systemMessage;
    return `${JSON.stringify(output)}
`;
  }
});
function encodeContext(event, effect) {
  const placement = EVENTS2[event].placement;
  if (effect.placement !== placement) {
    const only = placement === undefined ? "it has no placement" : `only ${placement}`;
    throw unsupported3(`Codex ${event} cannot deliver add-context at placement ${JSON.stringify(effect.placement)}, ${only}`);
  }
  if (LONE_SURROGATE.test(effect.text)) {
    throw unsupported3(`Codex ${event} cannot deliver add-context text with an unpaired UTF-16 surrogate`);
  }
  return { additionalContext: effect.text };
}
function encodePermission(effect) {
  if (effect.decision !== "deny") {
    throw unsupported3(`Codex PreToolUse cannot deliver tool-permission ${JSON.stringify(effect.decision)}: Codex rejects allow and ask, only deny`);
  }
  const reason = effect.reason ?? "";
  if (RUST_BLANK.test(reason)) {
    throw unsupported3("Codex PreToolUse cannot deliver a deny whose reason is only white space");
  }
  if (LONE_SURROGATE.test(reason)) {
    throw unsupported3("Codex PreToolUse cannot deliver a deny reason with an unpaired UTF-16 surrogate");
  }
  return { permissionDecision: "deny", permissionDecisionReason: reason };
}
function encodeToolInput(effect, invocation) {
  const tool = invocation.tool;
  if (tool === undefined) {
    throw unsupported3("Codex PreToolUse cannot deliver tool-input without tool_name and tool_input in the input");
  }
  const input = effect.input;
  if (COMMAND_TOOLS.includes(tool.name)) {
    const keys = Object.keys(input);
    if (keys.length !== 1 || keys[0] !== "command" || typeof input.command !== "string") {
      throw unsupported3(`Codex PreToolUse cannot deliver tool-input for ${tool.name} other than exactly { command: string }: Codex reads nothing else`);
    }
  }
  if (hasLoneSurrogate(input)) {
    throw unsupported3("Codex PreToolUse cannot deliver tool-input with an unpaired UTF-16 surrogate in a key or string");
  }
  return { permissionDecision: "allow", updatedInput: input };
}

// ts/host.ts
var CODECS = { "claude-code": claudeCode, codex };
function codecFor(host) {
  return host !== undefined && Object.hasOwn(CODECS, host) ? CODECS[host] : undefined;
}
function unknownHost(host) {
  return `loadguard: pass-through (unknown host ${JSON.stringify(host ?? null)})
`;
}

// ts/output.ts
import { writeSync as writeSync2 } from "fs";
async function writeFd2(fd, data) {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync2(fd, bytes, offset, bytes.byteLength - offset);
    } catch (e) {
      if (e.code !== "EAGAIN")
        throw e;
    }
    if (written > 0) {
      offset += written;
      wait = 1;
    } else {
      await Bun.sleep(wait);
      wait = Math.min(wait * 2, 50);
    }
  }
}

// ts/handler.ts
var PLACEMENTS2 = { UserPromptSubmit: "prompt-input", SessionStart: "session-start-input" };
var NOTHING = { kind: "no-decision" };
var LONE_SURROGATE2 = /\p{Cs}/u;
function text(s) {
  return toBuffer(s).toString("utf8");
}
function commandOf(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const command = input["command"];
  return typeof command === "string" && !LONE_SURROGATE2.test(command) ? cstr(utf8Bytes(command)) : null;
}
function handlerFor(root) {
  return ({ invocation }) => {
    const forCodex = invocation.host.kind === "codex";
    const event = invocation.event.nativeName;
    const v = newVerdict();
    if (event === "UserPromptSubmit" || event === "SessionStart") {
      const line = situation(root, forCodex, v);
      return line === null ? NOTHING : { kind: "add-context", text: text(line), audience: "model", placement: PLACEMENTS2[event] };
    }
    if (event !== "PreToolUse" || invocation.tool?.name !== "Bash")
      return NOTHING;
    const command = commandOf(invocation.tool.input);
    const reason = command === null ? null : objection(root, command, forCodex, v);
    return reason === null ? NOTHING : { kind: "tool-permission", decision: "deny", reason: text(reason) };
  };
}
function hookOptions(argv, root) {
  const codec = codecFor(argv[0]);
  return codec === undefined ? null : { codec, handler: handlerFor(root), onFailure: "silent", maxInputBytes: MAX_PAYLOAD };
}
async function runHook(host, root, io = {}) {
  const options = hookOptions(host === undefined ? [] : [host], root);
  if (options === null) {
    await (io.stderr ?? ((line) => writeFd2(2, line)))(unknownHost(host));
    return 0;
  }
  return main({ ...io, ...options });
}

// ts/learnlist.ts
import { closeSync as closeSync3, constants as constants4, existsSync as existsSync2, fsyncSync, mkdirSync as mkdirSync2, openSync as openSync3, readFileSync as readFileSync2, readSync as readSync3, renameSync as renameSync2, statSync as statSync2, unlinkSync, writeSync as writeSync3 } from "fs";

// ts/libc.ts
import { CString, dlopen, FFIType, read } from "bun:ffi";
var libc;
function loadLibc() {
  if (libc !== undefined)
    return libc;
  try {
    const lib = dlopen("libc.so.6", {
      flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
      getpwuid: { args: [FFIType.u32], returns: FFIType.ptr },
      strerror: { args: [FFIType.i32], returns: FFIType.cstring }
    });
    libc = {
      flock: (fd, op) => lib.symbols.flock(fd, op),
      userName: (uid) => {
        const pw = lib.symbols.getpwuid(uid);
        if (pw === null)
          return null;
        const name = read.ptr(pw, 0);
        return name === 0 ? null : new CString(name).toString();
      },
      strerror: (errno) => String(lib.symbols.strerror(errno))
    };
  } catch {
    libc = null;
  }
  return libc;
}

// ts/lock.ts
import { spawnSync } from "child_process";
var LOCK_EX = 2;
var LOCK_NB = 4;
var forced = null;
function flock1(fd, nonBlocking) {
  try {
    const r = spawnSync("flock", nonBlocking ? ["-x", "-n", "3"] : ["-x", "3"], {
      stdio: ["ignore", "ignore", "ignore", fd]
    });
    return r.status === 0;
  } catch {
    return false;
  }
}
function lockFile(fd, nonBlocking) {
  const libc = forced === "flock1" ? null : loadLibc();
  if (libc !== null)
    return libc.flock(fd, LOCK_EX | (nonBlocking ? LOCK_NB : 0)) === 0;
  return forced === "ffi" ? false : flock1(fd, nonBlocking);
}

// ts/scope.ts
import { spawn } from "child_process";
import { accessSync, constants as constants3, existsSync, mkdirSync, readdirSync as readdirSync2, readFileSync, renameSync, statSync, writeFileSync } from "fs";
import { setPriority } from "os";
var SLICE2 = "app-loadguard.slice";
var PREFIX = "loadguard-";
var DEFAULTS = [
  ["MemoryHigh", "LOADGUARD_MEMORY_HIGH", 30, 1, 100],
  ["MemoryMax", "LOADGUARD_MEMORY_MAX", 40, 1, 100],
  ["MemorySwapMax", "LOADGUARD_MEMORY_SWAP_MAX", 10, 0, 100],
  ["CPUWeight", "LOADGUARD_CPU_WEIGHT", 50, 1, 1e4]
];
var SESSION_NAMES = ["claude", "codex"];
var MAX_DEPTH2 = 8;
var BUSCTL_TIMEOUT_S = 2;
var CONFIRM_S = 1;
var BUN_ENV_REMOVED = [
  "BUN_OPTIONS",
  "BUN_INSPECT_PRELOAD",
  "BUN_INSPECT",
  "BUN_INSPECT_CONNECT_TO",
  "NODE_PATH",
  "NODE_COMPILE_CACHE",
  "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
  "BUN_INTERNAL_WEBVIEW_HOST"
];

class PyError extends Error {
  kind;
  constructor(kind, message) {
    super(kind + ": " + message);
    this.kind = kind;
  }
}
var PY_WS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
var STRIP = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
var SPLIT = new RegExp(`[${PY_WS}]+`);
var LINES = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
var MEMTOTAL = new RegExp(`(?:^|(?<=\\n))MemTotal:[${PY_WS}]+([0-9]+) kB(?=\\n|$)`);
function pyStrip(s) {
  return s.replace(STRIP, "");
}
function pySplit(s) {
  return s.split(SPLIT).filter((w) => w !== "");
}
function pySplitlines(s) {
  const lines = s.split(LINES);
  if (lines[lines.length - 1] === "")
    lines.pop();
  return lines;
}
function pyInt(s) {
  const t = pyStrip(s);
  if (!/^[+-]?[0-9](?:_?[0-9])*$/.test(t))
    throw new PyError("ValueError", "invalid literal for int(): " + s);
  return Number(BigInt(t.replace(/_/g, "")));
}
function pyJoin(a, ...parts) {
  let out = a;
  for (const p of parts)
    out = p.startsWith("/") ? p : out === "" || out.endsWith("/") ? out + p : out + "/" + p;
  return out;
}
function wellFormed(s) {
  return !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
}
function basename(p) {
  return p.slice(p.lastIndexOf("/") + 1);
}
function dirname(p) {
  const i = p.lastIndexOf("/") + 1;
  const head = p.slice(0, i);
  return head !== "" && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}
function makedirs(path, mode) {
  const head = dirname(path);
  if (head !== "" && basename(path) !== "" && !existsSync(head))
    makedirs(head, 511);
  try {
    mkdirSync(path, { mode });
  } catch (e) {
    let dir = false;
    try {
      dir = statSync(path).isDirectory();
    } catch {
      dir = false;
    }
    if (!dir)
      throw new PyError("OSError", String(e));
  }
}
var DECODER = new TextDecoder("utf-8");
function read2(root, path) {
  let buf;
  try {
    buf = readFileSync(root + path);
  } catch (e) {
    throw new PyError("OSError", String(e));
  }
  return DECODER.decode(buf).replace(/\r\n?/g, `
`);
}
function memTotal(root) {
  const m = MEMTOTAL.exec(read2(root, "/proc/meminfo"));
  return m === null ? null : BigInt(m[1]) * 1024n;
}
function envInt2(environ, name, def, lo, hi) {
  const m = /^([0-9]+)%?$/.exec(environ[name] ?? "");
  if (m !== null) {
    const n = BigInt(m[1]);
    if (BigInt(lo) <= n && n <= BigInt(hi))
      return Number(n);
  }
  return def;
}
function limits(root, environ) {
  const total = memTotal(root);
  if (!total)
    return null;
  return DEFAULTS.map(([prop, name, def, lo, hi]) => {
    const n = BigInt(envInt2(environ, name, def, lo, hi));
    return [prop, prop === "CPUWeight" ? n : total * n / 100n];
  });
}
function controllersPath(uid) {
  return `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/cgroup.controllers`;
}
function delegated(root, runtimeDir, uid) {
  const boot = pyStrip(read2(root, "/proc/sys/kernel/random/boot_id"));
  const cache = pyJoin(runtimeDir, "loadguard", "delegation");
  try {
    const cached = pySplit(read2("", cache));
    if (cached.length === 2 && cached[0] === boot && (cached[1] === "yes" || cached[1] === "no"))
      return cached[1] === "yes";
  } catch (e) {
    if (!(e instanceof PyError))
      throw e;
  }
  let yes;
  try {
    yes = pySplit(read2(root, controllersPath(uid))).includes("memory");
  } catch (e) {
    if (!(e instanceof PyError))
      throw e;
    return false;
  }
  try {
    makedirs(dirname(cache), 448);
    const tmp = `${cache}.${process.pid}`;
    writeFileSync(tmp, `${boot} ${yes ? "yes" : "no"}
`);
    renameSync(tmp, cache);
  } catch {}
  return yes;
}
function userName(uid) {
  const libc = loadLibc();
  if (libc !== null)
    return libc.userName(uid);
  try {
    for (const line of readFileSync("/etc/passwd", "utf8").split(`
`)) {
      const f = line.split(":");
      if (f.length >= 3 && f[2] === String(uid))
        return f[0];
    }
  } catch {}
  return null;
}
function lingering(root, user) {
  return user !== null && existsSync(root + "/var/lib/systemd/linger/" + user);
}
function ppid(root, pid) {
  const stat = read2(root, `/proc/${pid}/stat`);
  const close = stat.lastIndexOf(")");
  if (close < 0)
    throw new PyError("ValueError", "substring not found");
  const fields = pySplit(stat.slice(close + 2));
  if (fields.length < 2)
    throw new PyError("IndexError", "list index out of range");
  return pyInt(fields[1]);
}
function sessionName(root, pid) {
  try {
    const comm = pyStrip(read2(root, `/proc/${pid}/comm`));
    if (SESSION_NAMES.includes(comm))
      return comm;
    const name = basename(read2(root, `/proc/${pid}/cmdline`).split("\x00")[0]);
    return SESSION_NAMES.includes(name) ? name : null;
  } catch (e) {
    if (e instanceof PyError && e.kind === "OSError")
      return null;
    throw e;
  }
}
function findSession(root, start) {
  const chain = [];
  let pid = start;
  for (let i = 0;i < MAX_DEPTH2; i++) {
    if (pid <= 1)
      break;
    if (sessionName(root, pid) !== null)
      return [pid, chain];
    chain.push(pid);
    pid = ppid(root, pid);
  }
  return [null, []];
}
function cgroup(root, pid) {
  for (const line of pySplitlines(read2(root, `/proc/${pid}/cgroup`)))
    if (line.startsWith("0::"))
      return line.slice(3);
  return null;
}
function inLoadguardScope(path) {
  return path.split("/").some((p) => p.startsWith(PREFIX) && p.endsWith(".scope"));
}
function descendants(root, pid) {
  let names;
  try {
    names = readdirSync2(root + "/proc");
  } catch (e) {
    throw new PyError("OSError", String(e));
  }
  names = names.filter((name) => /^[0-9]+$/.test(name)).sort((a, b) => Number(a) - Number(b) || (a < b ? -1 : 1));
  const children = new Map;
  for (const name of names) {
    try {
      const child = pyInt(name), parent = ppid(root, child);
      const list = children.get(parent);
      if (list === undefined)
        children.set(parent, [child]);
      else
        list.push(child);
    } catch (e) {
      if (!(e instanceof PyError) || e.kind === "IndexError")
        throw e;
    }
  }
  const out = [], todo = [pid];
  while (todo.length > 0) {
    for (const child of children.get(todo.pop()) ?? []) {
      out.push(child);
      todo.push(child);
    }
  }
  return out;
}
function scopeName(sessionId, pid) {
  const short = (sessionId ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
  return `${PREFIX}${short !== "" ? short + "-" : ""}${pid}.scope`;
}
function busctlArgv(busctl, name, pids, props, description) {
  const argv = [
    busctl,
    "--user",
    `--timeout=${BUSCTL_TIMEOUT_S}`,
    "call",
    "org.freedesktop.systemd1",
    "/org/freedesktop/systemd1",
    "org.freedesktop.systemd1.Manager",
    "StartTransientUnit",
    "ssa(sv)a(sa(sv))",
    name,
    "fail"
  ];
  const sv = [
    ["Description", "s", [description]],
    ["Slice", "s", [SLICE2]],
    ["PIDs", "au", [String(pids.length), ...pids.map(String)]],
    ...props.map(([k, v]) => [k, "t", [String(v)]]),
    ["OOMPolicy", "s", ["continue"]],
    ["CollectMode", "s", ["inactive-or-failed"]],
    ["Delegate", "b", ["true"]]
  ];
  argv.push(String(sv.length));
  for (const [key, sig, value] of sv)
    argv.push(key, sig, ...value);
  argv.push("0");
  return argv;
}
function run(argv) {
  for (const a of argv)
    if (a.includes("\x00") || !wellFormed(a))
      throw new PyError("ValueError", "argument not passable");
  const r = Bun.spawnSync({
    cmd: argv,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: (BUSCTL_TIMEOUT_S + 1) * 1000,
    killSignal: "SIGKILL"
  });
  if (r.exitedDueToTimeout)
    throw new PyError("OSError", "busctl timed out");
  return r.exitCode;
}
function startScope(busctl, name, pids, props, description) {
  return run(busctlArgv(busctl, name, pids, props, description)) === 0;
}
function attach(busctl, name, pids) {
  return run([
    busctl,
    "--user",
    `--timeout=${BUSCTL_TIMEOUT_S}`,
    "call",
    "org.freedesktop.systemd1",
    "/org/freedesktop/systemd1",
    "org.freedesktop.systemd1.Manager",
    "AttachProcessesToUnit",
    "ssau",
    name,
    "",
    String(pids.length),
    ...pids.map(String)
  ]) === 0;
}
function outside(root, pids, name) {
  const out = [];
  for (const pid of pids) {
    let path;
    try {
      path = cgroup(root, pid);
    } catch (e) {
      if (e instanceof PyError && e.kind === "OSError")
        continue;
      throw e;
    }
    if (path !== null && !path.endsWith("/" + name))
      out.push(pid);
  }
  return out;
}
function waitAttached(root, pid, name, confirmS = CONFIRM_S) {
  const deadline = performance.now() + confirmS * 1000;
  for (;; ) {
    const path = cgroup(root, pid);
    if (path !== null && path.endsWith("/" + name))
      return true;
    if (performance.now() >= deadline)
      return false;
    Bun.sleepSync(10);
  }
}
function userBus(environ) {
  const runtimeDir = environ["XDG_RUNTIME_DIR"] ?? "";
  return runtimeDir.startsWith("/") && existsSync(pyJoin(runtimeDir, "bus")) ? runtimeDir : null;
}
function findBusctl(environ) {
  const path = environ["PATH"] ?? "";
  if (path === "")
    return null;
  const seen = new Set;
  for (const dir of path.split(":")) {
    if (seen.has(dir))
      continue;
    seen.add(dir);
    const name = pyJoin(dir, "busctl");
    try {
      accessSync(name, constants3.X_OK);
      if (!statSync(name).isDirectory())
        return name;
    } catch {}
  }
  return null;
}
function confine(sessionId, host = {}) {
  const root = host.root ?? "", environ = host.environ ?? process.env;
  const uid = host.uid ?? process.getuid?.() ?? -1;
  const start = host.start ?? process.ppid, me = host.me ?? process.pid;
  if (environ["LOADGUARD_CONFINE"] === "0")
    return "disabled";
  const [pid, chain] = findSession(root, start);
  if (pid === null)
    return "no-session";
  const path = cgroup(root, pid);
  if (path === null)
    return "no-cgroup-v2";
  if (inLoadguardScope(path))
    return "already";
  if (!lingering(root, host.user !== undefined ? host.user : userName(uid)))
    return "no-linger";
  const runtimeDir = userBus(environ);
  if (runtimeDir === null)
    return "no-bus";
  const busctl = findBusctl(environ);
  if (busctl === null)
    return "no-busctl";
  if (!delegated(root, runtimeDir, uid))
    return "no-delegation";
  const props = limits(root, environ);
  if (props === null)
    return "no-meminfo";
  const name = scopeName(sessionId, pid);
  const description = `loadguard: ${sessionName(root, pid) ?? "None"} session ${sessionId || pid}`;
  if (!startScope(busctl, name, [pid], props, description))
    return "start-failed";
  if (!waitAttached(root, pid, name, host.confirmS ?? CONFIRM_S))
    return "unconfirmed";
  const others = outside(root, descendants(root, pid).filter((p) => !chain.includes(p) && p !== me), name);
  if (others.length > 0 && !attach(busctl, name, others))
    for (const other of others)
      attach(busctl, name, [other]);
  return "attached";
}
function scopeIn(path) {
  const name = (path ?? "").split("/").pop();
  return inLoadguardScope(name) ? name : null;
}
function owner(scope) {
  const m = /-([0-9]+)\.scope\n?$/.exec(scope);
  return m === null ? null : Number(m[1]);
}
function startWatcher(status, launch = {}) {
  const root = launch.root ?? "", environ = launch.environ ?? process.env;
  const start = launch.start ?? process.ppid;
  const entry = launch.entry ?? import.meta.dir + "/watch.js";
  if (environ["LOADGUARD_LEARN"] === "0")
    return "disabled";
  if (status !== "attached" && status !== "already")
    return "not-confined";
  try {
    accessSync(entry, constants3.R_OK);
    if (!statSync(entry).isFile())
      return "no-entry";
  } catch {
    return "no-entry";
  }
  const [pid] = findSession(root, start);
  const scope = pid !== null && pid !== 0 ? scopeIn(cgroup(root, pid)) : null;
  if (scope === null || pid === null)
    return "not-confined";
  const env = { ...environ };
  for (const name of BUN_ENV_REMOVED)
    delete env[name];
  const child = spawn(launch.execPath ?? process.execPath, ["--no-install", "--config=/dev/null", "--no-env-file", entry, String(owner(scope) || pid)], { detached: true, stdio: "ignore", cwd: "/", env });
  child.on("error", () => {});
  child.unref();
  if (child.pid === undefined)
    return "spawn-failed";
  try {
    setPriority(child.pid, 10);
  } catch {}
  const busctl = findBusctl(environ);
  if (status === "attached" && busctl !== null)
    attach(busctl, scope, [child.pid]);
  return "started";
}

// ts/learnlist.ts
var FILE = "learned.jsonl";
var LOCK = "learned.lock";
var MAX_BYTES = 1 << 20;
var MAX_LINES = 256;

class ForgetError extends Error {
}
function strerror(e) {
  const errno = e.errno;
  const libc = typeof errno === "number" ? loadLibc() : null;
  if (libc !== null)
    return libc.strerror(Math.abs(errno));
  return e instanceof Error ? e.message : String(e);
}
function disabled(environ) {
  return environ["LOADGUARD_LEARN"] === "0";
}
function join(a, ...parts) {
  let out = a;
  for (const p of parts)
    out = p.startsWith("/") ? p : out === "" || out.endsWith("/") ? out + p : out + "/" + p;
  return out;
}
function dirname2(p) {
  const i = p.lastIndexOf("/") + 1;
  const head = p.slice(0, i);
  return head !== "" && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}
function stateDir(environ) {
  const xdg = environ["XDG_STATE_HOME"] ?? "", home = environ["HOME"] ?? "";
  if (xdg.startsWith("/"))
    return join(xdg, "loadguard");
  if (home.startsWith("/"))
    return join(home, ".local", "state", "loadguard");
  return null;
}
function listPath(environ) {
  const d = stateDir(environ);
  return d !== null ? join(d, FILE) : null;
}
function isEntry(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) && typeof v["command"] === "string";
}
function parse3(text) {
  const out = [];
  for (const line of text.split(`
`).slice(0, MAX_LINES)) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (isEntry(entry))
      out.push(entry);
  }
  return out;
}
function read3(path) {
  let fd;
  try {
    fd = openSync3(path, constants4.O_RDONLY);
  } catch (e) {
    if (e.code === "ENOENT")
      return [[], null];
    return [[], strerror(e)];
  }
  const buf = Buffer.alloc(MAX_BYTES + 1);
  let n = 0;
  try {
    for (;; ) {
      const got = readSync3(fd, buf, n, buf.length - n, null);
      if (got === 0 || (n += got) === buf.length)
        break;
    }
  } catch (e) {
    return [[], strerror(e)];
  } finally {
    closeSync3(fd);
  }
  if (n > MAX_BYTES)
    return [[], "too-large"];
  return [parse3(new TextDecoder("utf-8").decode(buf.subarray(0, n))), null];
}
function makedirs2(path, mode) {
  const head = dirname2(path);
  if (head !== "" && !path.endsWith("/") && !existsSync2(head))
    makedirs2(head, 511);
  try {
    mkdirSync2(path, { mode });
  } catch (e) {
    let dir = false;
    try {
      dir = statSync2(path).isDirectory();
    } catch {
      dir = false;
    }
    if (!dir)
      throw e;
  }
}
function rewrite(path, entries) {
  if (entries.length === 0) {
    try {
      unlinkSync(path);
    } catch (e) {
      if (e.code !== "ENOENT")
        throw e;
    }
    return;
  }
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    const fd = openSync3(tmp, "w");
    try {
      const data = Buffer.from(entries.map((e) => JSON.stringify(e) + `
`).join(""), "utf8");
      for (let n = 0;n < data.length; )
        n += writeSync3(fd, data, n);
      fsyncSync(fd);
    } finally {
      closeSync3(fd);
    }
    renameSync2(tmp, path);
  } finally {
    if (existsSync2(tmp))
      unlinkSync(tmp);
  }
  const dir = openSync3(dirname2(path), constants4.O_RDONLY | constants4.O_DIRECTORY);
  try {
    fsyncSync(dir);
  } finally {
    closeSync3(dir);
  }
}
function forget(path, numbers) {
  makedirs2(dirname2(path), 448);
  const lock = openSync3(join(dirname2(path), LOCK), "a");
  try {
    lockFile(lock, false);
    const [entries, problem] = read3(path);
    let dropped, kept;
    if (numbers === null) {
      [dropped, kept] = [entries, []];
    } else if (problem !== null) {
      throw new ForgetError(`the list cannot be read (${problem})`);
    } else {
      const bad = numbers.filter((n) => !(1 <= n && n <= entries.length));
      if (bad.length > 0)
        throw new ForgetError(`no entry ${bad[0]}: the list has ${entries.length}`);
      dropped = entries.filter((_e, i) => numbers.includes(i + 1));
      kept = entries.filter((_e, i) => !numbers.includes(i + 1));
    }
    rewrite(path, kept);
    return dropped;
  } finally {
    closeSync3(lock);
  }
}
function watchFile(runtimeDir, scope) {
  return join(runtimeDir, "loadguard", scope + ".watch");
}
function isWatcher(argv) {
  if (argv.length > 2 && argv[1] === "--watch")
    return true;
  const i = argv.findIndex((a, n) => n > 0 && (a === "watch.js" || a.endsWith("/watch.js")));
  return i > 0 && /^[0-9]+$/.test(argv[i + 1] ?? "");
}
function watcher(environ, scope, procRoot = "") {
  const runtime = environ["XDG_RUNTIME_DIR"] ?? "";
  if (!runtime.startsWith("/") || scope === "")
    return null;
  let pid, argv;
  try {
    const raw = readFileSyncOrNull(watchFile(runtime, scope));
    if (raw === null || /[^\x00-\x7f]/.test(raw.toString("latin1")))
      return null;
    const first = pySplit(raw.toString("latin1").replace(/\r\n?/g, `
`))[0];
    if (first === undefined)
      return null;
    pid = pyInt(first);
    const cmdline = readFileSyncOrNull(`${procRoot}/proc/${pid}/cmdline`);
    if (cmdline === null)
      return null;
    argv = cmdline.toString("latin1").split("\x00");
  } catch {
    return null;
  }
  return isWatcher(argv) ? pid : null;
}
function readFileSyncOrNull(path) {
  try {
    return readFileSync2(path);
  } catch {
    return null;
  }
}

// ts/report.ts
var REPORT_FORMAT = 1;
function percent(v) {
  return v >= 0 ? jnum(v) : jnull;
}
function reportStart(mode, off) {
  const ignored = [];
  if (getenv("LOADGUARD_THROTTLE") !== null && !off)
    ignored.push(jstr("LOADGUARD_THROTTLE"));
  for (const which of Object.keys(LIMITS))
    if (getenv(LIMITS[which].env) !== null && limit(which, -1) < 0)
      ignored.push(jstr(LIMITS[which].env));
  if (getenv("LOADGUARD_LEARN") !== null && !learnOff())
    ignored.push(jstr("LOADGUARD_LEARN"));
  return [["report", jnum(REPORT_FORMAT)], ["mode", jstr(mode)], ["throttle", jbool(!off)], ["ignored", jarr(ignored)]];
}
function putLearn(out) {
  const { state, lessons } = loadLessons();
  const file = learnedFile();
  out.push(["learn", jobj([
    ["on", jbool(!learnOff())],
    ["file", file === null ? jnull : jstr(file)],
    ["state", jstr(state)],
    ["entries", jnum(lessons.length)],
    ["rss_limit", jnum(limit("learnRss", LEARN_RSS_DEFAULT))]
  ])]);
}
function putRoom(out, root, v, slotLimit) {
  const limits = [["psi_full", jnum(v.c.psiFull)], ["swap_used", jnum(v.c.swapUsed)]];
  if (slotLimit)
    limits.push(["slots", jnum(v.c.slots)]);
  out.push(["limits", jobj(limits)]);
  out.push(["pressure", jobj([
    ["full", percent(v.pr.full)],
    ["some", percent(psiSome(root))],
    ["swap", percent(v.pr.swap)],
    ["zram", percent(zramFill(root))]
  ])]);
  out.push(["pressured", jbool(v.pressured)]);
  out.push(["slots", v.scanned ? jobj([["busy", jnum(v.sl.busy)], ["holders", jarr(v.sl.holders.map(jstr))]]) : jnull]);
}
function line(out) {
  return print(jobj(out)) + `
`;
}
function reportStatus(root) {
  const v = newVerdict();
  v.off = throttleOff();
  const full = noRoom(root, v);
  if (!v.scanned)
    v.c.slots = limit("slots", defaultSlots());
  const out = reportStart("status", v.off);
  putRoom(out, root, v, true);
  out.push(["refuse_heavy", jbool(!v.off && full)]);
  putLearn(out);
  return line(out);
}
function reportExplain(root, payload) {
  const command = bashCommand(payload);
  let reason = null;
  let out;
  if (command === null) {
    out = reportStart("explain", throttleOff());
    out.push(["bash", jbool(false)]);
  } else {
    const v = newVerdict();
    reason = objection(root, command, fromCodex(payload, null), v);
    out = reportStart("explain", v.off);
    out.push(["bash", jbool(true)]);
    out.push(["heavy", v.m === null ? jnull : jstr(v.m.label)]);
    if (!v.off && v.m !== null)
      putRoom(out, root, v, v.scanned);
  }
  out.push(["decision", jstr(reason !== null ? "deny" : "allow")]);
  out.push(["reason", reason === null ? jnull : jstr(reason)]);
  return line(out);
}

// ts/slot.ts
import { accessSync as accessSync2, constants as constants5, existsSync as existsSync3, lstatSync, readdirSync as readdirSync3, readFileSync as readFileSync3, statSync as statSync3 } from "fs";
// package.json
var package_default = {
  name: "loadguard",
  private: true,
  type: "module",
  gettyBun: {
    contractVersion: 1,
    bunVersion: "1.4.5",
    platforms: ["linux"]
  },
  scripts: {
    build: "bun build --target=bun --outdir=dist ts/hook.ts ts/driver.ts ts/confine.ts ts/watch.ts ts/cli.ts ts/latency.ts",
    "check-dist": "sh ts/check-dist.sh",
    "check-scratch": "sh ts/check-scratch.sh",
    "check-starters": "sh ts/check-starters.sh",
    typecheck: "tsc -p tsconfig.json",
    test: "bun test ./ts/test/"
  },
  devDependencies: {
    "@getty/agent-bun-runtime": "0.3.4",
    "@types/bun": "1.4.5",
    typescript: "7.0.2"
  }
};

// ts/slot.ts
var PIN = package_default.gettyBun.bunVersion;
function store(environ) {
  let home;
  const getty = environ["GETTY_HOME"];
  if (getty !== undefined) {
    if (!getty.startsWith("/"))
      return { error: `GETTY_HOME must be an absolute path, got '${getty}'` };
    home = getty;
  } else {
    const h = environ["HOME"] ?? "";
    if (!h.startsWith("/"))
      return { error: "HOME is not an absolute path; set GETTY_HOME to an absolute path" };
    home = h + "/.getty";
  }
  if (/[\x00-\x1f\x7f]/.test(home))
    return { error: "GETTY_HOME contains control characters" };
  while (home !== "/" && home.endsWith("/"))
    home = home.slice(0, -1);
  return { home };
}
function hasAvx2(root) {
  let text;
  try {
    text = readFileSync3(root + "/proc/cpuinfo", "latin1");
  } catch {
    return false;
  }
  for (const line of text.split(`
`))
    if (line.startsWith("flags") && line.includes(":"))
      return (" " + line.slice(line.indexOf(":") + 1) + " ").includes(" avx2 ");
  return false;
}
function slotExists(slot) {
  try {
    lstatSync(slot);
    return true;
  } catch {
    return false;
  }
}
function target(slots, root, platform, arch) {
  const a = arch === "x64" ? "x64" : arch === "arm64" ? "aarch64" : arch;
  if (platform !== "linux")
    return { error: `unsupported target ${platform}-${a}` };
  const ld = a === "x64" ? "/lib64/ld-linux-x86-64.so.2" : a === "aarch64" ? "/lib/ld-linux-aarch64.so.1" : null;
  if (ld === null)
    return { error: `unsupported target linux-${a}` };
  if (!existsSync3(root + ld)) {
    let musl;
    try {
      musl = readdirSync3(root + "/lib").find((f) => /^ld-musl-.*\.so\.1$/.test(f));
    } catch {
      musl = undefined;
    }
    if (musl !== undefined)
      return { error: `unsupported target linux-${a}-musl (musl libc /lib/${musl}, no glibc ${ld})` };
  }
  if (a === "x64" && !slotExists(`${slots}/linux-x64`) && (slotExists(`${slots}/linux-x64-baseline`) || !hasAvx2(root)))
    return { target: "linux-x64-baseline" };
  return { target: `linux-${a}` };
}
function state(slot, pin, tgt) {
  if (!slotExists(slot))
    return "missing";
  try {
    const receipt = slot + "/receipt.json", bun = slot + "/bin/bun";
    if (!statSync3(receipt).isFile() || !statSync3(bun).isFile() || statSync3(bun).size === 0)
      return "mismatch";
    accessSync2(receipt, constants5.R_OK);
    accessSync2(bun, constants5.X_OK);
    const lines = readFileSync3(receipt, "utf8").split(`
`);
    return lines[0] === "{" && lines[1] === `  "version": "${pin}",` && lines[2] === `  "target": "${tgt}",` ? "ready" : "mismatch";
  } catch {
    return "mismatch";
  }
}
function findSlot(environ, root = "", platform = process.platform, arch = process.arch) {
  const s = store(environ);
  if ("error" in s)
    return s;
  const slots = `${s.home === "/" ? "" : s.home}/runtimes/bun/${PIN}`;
  const t = target(slots, root, platform, arch);
  if ("error" in t)
    return t;
  const slot = `${slots}/${t.target}`;
  return { slot, target: t.target, state: state(slot, PIN, t.target) };
}

// ts/commands.ts
var REPORT_FORMAT2 = 1;
var LABEL = 9;
function doc(bytes) {
  const d = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(toBuffer(bytes)));
  if (typeof d !== "object" || d === null || d.report !== REPORT_FORMAT2)
    throw new Error("no report: " + bytes);
  return d;
}
function payload(command) {
  return jobj([
    ["hook_event_name", jstr("PreToolUse")],
    ["tool_name", jstr("Bash")],
    ["tool_input", jobj([["command", jstr(command)]])]
  ]);
}
var NONPRINTABLE = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]$/u;
function hex(c, n) {
  return c.toString(16).padStart(n, "0");
}
function backslash(c) {
  return c <= 255 ? "\\x" + hex(c, 2) : c <= 65535 ? "\\u" + hex(c, 4) : "\\U" + hex(c, 8);
}
function pyRepr(s) {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = q;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === q || ch === "\\")
      out += "\\" + ch;
    else if (ch === "\t")
      out += "\\t";
    else if (ch === `
`)
      out += "\\n";
    else if (ch === "\r")
      out += "\\r";
    else if (c < 32 || c === 127)
      out += "\\x" + hex(c, 2);
    else if (c > 127 && NONPRINTABLE.test(ch))
      out += backslash(c);
    else
      out += ch;
  }
  return out + q;
}
function d(n) {
  return String(Math.trunc(n));
}
function plural(n) {
  return n === 1 ? "" : "s";
}
function session(root, start) {
  try {
    const [pid] = findSession(root, start);
    return [pid, pid ? cgroup(root, pid) : null];
  } catch (e) {
    if (e instanceof PyError)
      return [null, null];
    throw e;
  }
}
function scopeOf(path) {
  for (const part of (path ?? "").split("/"))
    if (inLoadguardScope(part))
      return part;
  return null;
}
function sessionText(pid, path) {
  if (pid === null)
    return "not run from a Claude Code or Codex session";
  const scope = scopeOf(path);
  if (scope !== null)
    return "confined in " + scope;
  return `not confined (cgroup ${path ?? "n/a"})`;
}
function rows(label, lines) {
  return lines.map((line, i) => (i === 0 ? (label + ":").padEnd(LABEL) : " ".repeat(LABEL)) + line);
}
function percent2(value, digits = 0) {
  return value === null ? "n/a" : fixed(value, digits) + "%";
}
function memory(doc) {
  const { pressure: p, limits: lim } = doc;
  let text = `PSI full ${percent2(p.full, 2)} (limit ${d(lim.psi_full)}%), some ${percent2(p.some, 2)}; ` + `swap ${percent2(p.swap)} used (limit ${d(lim.swap_used)}%)`;
  if (p.zram !== null)
    text += `; zram ${d(p.zram)}% full`;
  return text;
}
function slotLines(doc) {
  const slots = doc.slots;
  if (slots === null)
    return [
      "not scanned: under memory pressure the hook reads no other",
      "process (that can stall on swap); pressure alone refuses"
    ];
  const lines = [`${d(slots.busy)}/${d(doc.limits.slots)} heavy busy`, ...slots.holders];
  if (slots.busy > slots.holders.length)
    lines.push(`+${d(slots.busy - slots.holders.length)} more`);
  return lines;
}
function ignoredLines(names, environ) {
  return names.map((name) => {
    const value = pyRepr(environ[name] ?? "");
    return ["LOADGUARD_THROTTLE", "LOADGUARD_CONFINE", "LOADGUARD_LEARN"].includes(name) ? `${name}=${value} changes nothing: only 0 turns it off` : `${name}=${value} is not valid: the default applies`;
  });
}
function heavyNow(doc) {
  if (!doc.throttle)
    return "never refused: LOADGUARD_THROTTLE=0";
  if (!doc.refuse_heavy)
    return "a heavy command would run now";
  return `a heavy command would be refused now (${doc.pressured ? "memory pressure" : "all heavy slots busy"})`;
}
function formatStatus(doc, environ, sessionLine, hookLine) {
  return [
    ...rows("memory", [memory(doc)]),
    ...rows("slots", slotLines(doc)),
    ...rows("heavy", [heavyNow(doc)]),
    ...rows("ignored", ignoredLines(doc.ignored, environ)),
    ...rows("session", [sessionLine]),
    ...rows("hook", [hookLine])
  ];
}
function formatExplain(doc, environ) {
  const lines = rows("ignored", ignoredLines(doc.ignored, environ));
  if (!doc.bash)
    return [...lines, ...rows("verdict", ["allow: not a Bash payload the hook can read; it passes it through"])];
  if (!doc.throttle) {
    lines.push(...rows("heavy", ["not checked: LOADGUARD_THROTTLE=0"]));
  } else if (doc.heavy === null) {
    lines.push(...rows("heavy", ["no: no heavy pattern, not learned; a light command is never refused"]));
  } else {
    lines.push(...rows("heavy", [`yes (${doc.heavy})`]), ...rows("memory", [memory(doc)]), ...rows("slots", slotLines(doc)));
  }
  if (doc.decision === "deny")
    return [...lines, ...rows("verdict", ["deny; the model is told:", ...(doc.reason ?? "").split(`
`)])];
  return [...lines, ...rows("verdict", ["allow: the hook stays silent, the command runs"])];
}
function status(c) {
  const here = sessionText(...session(c.root, c.start));
  const lines = formatStatus(doc(reportStatus(c.root)), c.environ, here, `decided in-process by ${c.self}, the hook's own code`);
  return { rc: 0, stdout: lines.join(`
`) + `
`, stderr: "" };
}
function explain(c, command) {
  const lines = formatExplain(doc(reportExplain(c.root, payload(command))), c.environ);
  return { rc: 0, stdout: lines.join(`
`) + `
`, stderr: "" };
}
function shown(text) {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (ch === "\\")
      out += "\\\\";
    else if (ch === `
`)
      out += "\\n";
    else if (ch === "\t")
      out += "\\t";
    else if (c < 32 || c === 127)
      out += "\\x" + hex(c, 2);
    else if (c < 128)
      out += ch;
    else
      out += backslash(c);
  }
  return out;
}
function homeShort(path, environ) {
  const home = environ["HOME"] ?? "";
  if (home.length > 1 && (path === home || path.startsWith(home + "/")))
    return "~" + path.slice(home.length);
  return path;
}
function size(n) {
  return n >= 2 ** 30 ? fixed(n / 2 ** 30, 1) + " GiB" : d(Math.floor(n / 2 ** 20)) + " MiB";
}
function entryLines(n, entry, environ) {
  const raw = entry["peak_rss"], peak = typeof raw === "boolean" ? Number(raw) : raw;
  const last = entry["last_seen"], cwd = entry["cwd"];
  let head = `${String(n).padStart(3)}  ${typeof peak === "number" && peak > 0 ? size(peak) : "? MiB"}  last ` + (typeof last === "string" ? shown(Array.from(last).slice(0, 10).join("")) : "?");
  if (typeof cwd === "string" && cwd !== "")
    head += "  in " + shown(homeShort(cwd, environ));
  return [head, "     " + shown(entry["command"])];
}
function learned(environ) {
  const path = listPath(environ);
  if (path === null)
    return { rc: 1, stdout: `learned: no list: neither $XDG_STATE_HOME nor $HOME is an absolute path
`, stderr: "" };
  const [entries, problem] = read3(path);
  const lines = [];
  if (disabled(environ))
    lines.push("learning is off (LOADGUARD_LEARN=0): the hook ignores this list");
  if (problem === "too-large") {
    lines.push(`${path} is larger than ${MAX_BYTES} bytes: the hook ignores it; \`loadguard forget all\` clears it`);
  } else if (problem !== null) {
    lines.push(`${path} cannot be read: ${problem}`);
  } else if (entries.length === 0) {
    lines.push(`no learned commands (${path})`);
  } else {
    lines.push(`${entries.length} learned command${plural(entries.length)} in ${path}; each exact text is heavy:`);
    entries.forEach((entry, i) => lines.push(...entryLines(i + 1, entry, environ)));
  }
  return { rc: problem !== null ? 1 : 0, stdout: lines.join(`
`) + `
`, stderr: "" };
}
function forget2(environ, args) {
  const path = listPath(environ);
  if (path === null)
    return { rc: 1, stdout: `forget: no list: neither $XDG_STATE_HOME nor $HOME is an absolute path
`, stderr: "" };
  let numbers;
  if (args.length === 1 && args[0] === "all")
    numbers = null;
  else if (args.every((a) => /^[1-9][0-9]{0,5}$/.test(a)))
    numbers = [...new Set(args.map(Number))].sort((a, b) => a - b);
  else
    return usage(2);
  let dropped;
  try {
    dropped = forget(path, numbers);
  } catch (e) {
    const text = e instanceof ForgetError ? e.message : strerror(e);
    return { rc: 1, stdout: `forget: ${text}; nothing changed
`, stderr: "" };
  }
  const lines = dropped.length === 0 ? [`nothing to forget (${path})`] : [];
  for (const entry of dropped)
    lines.push("forgot: " + shown(entry["command"]));
  return { rc: 0, stdout: lines.join(`
`) + `
`, stderr: "" };
}
function asOSError(f, otherwise) {
  try {
    return f();
  } catch (e) {
    if (e instanceof PyError && e.kind === "OSError")
      return otherwise;
    throw e;
  }
}
function confineIgnored(environ) {
  const names = [];
  if ("LOADGUARD_CONFINE" in environ && environ["LOADGUARD_CONFINE"] !== "0")
    names.push("LOADGUARD_CONFINE");
  for (const [, name, , lo, hi] of DEFAULTS)
    if (name in environ && envInt2(environ, name, -1, lo, hi) === -1)
      names.push(name);
  return names;
}
function stage1(c) {
  const environ = c.environ, off = environ["LOADGUARD_CONFINE"] === "0";
  const bad = off ? "--" : "FAIL";
  const out = [];
  const v2 = asOSError(() => cgroup(c.root, c.me) !== null, false);
  out.push(v2 ? ["ok", "cgroup v2", null] : [bad, "no cgroup v2", "confinement needs the unified hierarchy"]);
  const runtimeDir = userBus(environ), busctl = findBusctl(environ);
  out.push(runtimeDir !== null && busctl !== null ? ["ok", `user bus in ${runtimeDir}, ${busctl}`, null] : [
    bad,
    runtimeDir === null ? "no user bus ($XDG_RUNTIME_DIR/bus)" : "no busctl on PATH",
    "confinement talks to systemd --user"
  ]);
  let isDelegated = false;
  if (runtimeDir !== null) {
    isDelegated = asOSError(() => delegated(c.root, runtimeDir, c.uid), false);
    out.push(isDelegated ? ["ok", `memory controller delegated to user@${c.uid}.service`, null] : [bad, `memory controller not delegated to user@${c.uid}.service`, "see " + controllersPath(c.uid)]);
  } else {
    out.push(["--", "delegation not checked without a user bus", null]);
  }
  const name = userName(c.uid);
  const user = name ?? String(c.uid);
  const linger = lingering(c.root, name);
  out.push(linger ? ["ok", "linger for " + user, null] : [bad, "no linger for " + user, "loginctl enable-linger; without it sessions stay unconfined"]);
  const lim = asOSError(() => limits(c.root, environ), null);
  if (lim !== null) {
    out.push(["ok", "limits " + lim.map(([k, v]) => `${k} ${k === "CPUWeight" ? String(v) : size(Number(v))}`).join(", "), null]);
  } else {
    out.push([bad, "no MemTotal in /proc/meminfo", null]);
  }
  const works = v2 && runtimeDir !== null && busctl !== null && isDelegated && linger && lim !== null;
  const [pid, path] = session(c.root, c.start);
  if (pid === null || scopeOf(path) !== null) {
    out.push([pid ? "ok" : "--", "this session: " + sessionText(pid, path), null]);
  } else {
    out.push([
      works && !off ? "FAIL" : "--",
      "this session: " + sessionText(pid, path),
      works && !off ? "sessions are confined when they start; start a new one" : null
    ]);
  }
  return ["stage 1, confine sessions: " + (off ? "off (LOADGUARD_CONFINE=0)" : works ? "on" : "cannot work here"), out];
}
function stage23(rep) {
  if (!rep.throttle)
    return ["stage 2/3, refuse heavy commands: off (LOADGUARD_THROTTLE=0)", []];
  const lim = rep.limits;
  return ["stage 2/3, refuse heavy commands: on", [[
    "ok",
    `limits memory PSI full ${d(lim.psi_full)}%, swap ${d(lim.swap_used)}% used, ${d(lim.slots)} heavy slots`,
    null
  ]]];
}
function learning(c, rep) {
  const lrn = rep.learn;
  if (!lrn.on)
    return ["learning, heavy by what ran: off (LOADGUARD_LEARN=0)", [["--", "no watcher, the list is ignored", null]]];
  const out = [];
  const where = lrn.file;
  if (where === null) {
    out.push(["FAIL", "no list: neither $XDG_STATE_HOME nor $HOME is an absolute path", null]);
  } else if (lrn.state === "ok") {
    out.push(["ok", `${d(lrn.entries)} learned command${plural(lrn.entries)} in ${where}`, null]);
  } else if (lrn.state === "none") {
    out.push(["ok", `no learned commands yet (${where})`, null]);
  } else {
    out.push([
      "FAIL",
      `${where} is ${lrn.state === "too-large" ? "too large" : "unreadable"}: the hook ignores it`,
      "loadguard forget all"
    ]);
  }
  const total = asOSError(() => memTotal(c.root), null);
  out.push(["ok", `a command is learned at ${d(lrn.rss_limit)}% of MemTotal` + (total ? ` (${size(Number(total * BigInt(lrn.rss_limit) / 100n))})` : ""), null]);
  const scope = scopeOf(session(c.root, c.start)[1]);
  if (scope === null) {
    out.push(["--", "no watcher: this session is not confined", null]);
  } else {
    const found = watcher(c.environ, scope, c.root);
    out.push(found ? ["ok", `watcher of this session: pid ${found}`, null] : ["FAIL", "no watcher for this session", "it starts with the session; start a new session"]);
  }
  return ["learning, heavy by what ran: on", out];
}
function runtime(c) {
  const out = [];
  const running = process.versions.bun ?? "none";
  out.push(running === PIN ? ["ok", `this runs on Bun ${running}, the pin, at ${process.execPath}`, null] : [
    "FAIL",
    `this runs on Bun ${running}, the pin is ${PIN} (${process.execPath})`,
    `the getty-bun starter runs Bun ${PIN}`
  ]);
  const slot = findSlot(c.environ, c.root);
  let state;
  if ("error" in slot) {
    state = "cannot work here";
    out.push(["FAIL", "no getty-bun slot: " + slot.error, "the starter fails the same way"]);
  } else {
    state = slot.state;
    if (slot.state === "ready")
      out.push(["ok", `getty-bun slot ${slot.slot} ready`, null]);
    else if (slot.state === "missing")
      out.push(["--", `no getty-bun slot yet at ${slot.slot}`, "the first hook installs Bun there (one download)"]);
    else
      out.push([
        "FAIL",
        `getty-bun slot ${slot.slot} does not match the pin ${PIN} ${slot.target}`,
        "remove that directory; the next hook installs it again"
      ]);
  }
  return [`runtime, Bun ${PIN} from getty-bun: ${state}`, out];
}
function doctorSections(c) {
  const rep = doc(reportStatus(c.root));
  const sections = [stage1(c), stage23(rep), learning(c, rep), runtime(c)];
  const names = [...rep.ignored, ...confineIgnored(c.environ)];
  if (names.length > 0)
    sections.push(["environment", ignoredLines(names, c.environ).map((line) => ["FAIL", line, null])]);
  return sections;
}
function doctor(c) {
  const lines = ["loadguard doctor"];
  let fails = 0;
  for (const [title, checks] of doctorSections(c)) {
    lines.push(title);
    for (const [state, text, hint] of checks) {
      if (state === "FAIL")
        fails++;
      lines.push(`  ${state.padEnd(4)}  ${text}`);
      if (hint !== null)
        lines.push("        -> " + hint);
    }
  }
  lines.push(fails === 0 ? "all good" : `${fails} problem${plural(fails)}`);
  return { rc: fails ? 1 : 0, stdout: lines.join(`
`) + `
`, stderr: "" };
}
var USAGE = `usage: loadguard status | doctor | explain '<command>' | learned
                 | forget <n>... | forget all | help
  status    memory pressure, heavy slots and who holds them, as the hook
            sees them
  doctor    can loadguard work here? exit 1 if something is broken
  explain   what the hook would do with this Bash command now (dry run);
            without a command it reads one from stdin, the way to pass
            a command that starts with -
  learned   commands that once took a lot of memory: their exact text is
            heavy from then on
  forget    drop learned commands by their number in \`learned\`, or all
  help      this text`;
function usage(rc) {
  return rc === 0 ? { rc, stdout: USAGE + `
`, stderr: "" } : { rc, stdout: "", stderr: USAGE + `
` };
}
function fromStdin(raw) {
  const s = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString("latin1");
  return s.endsWith(`
`) ? s.slice(0, -1) : s;
}
async function main2(args, stdin, where = {}) {
  const c = {
    root: where.root ?? "",
    uid: where.uid ?? process.getuid?.() ?? -1,
    me: where.me ?? process.pid,
    start: where.start ?? process.ppid,
    self: where.self ?? import.meta.path,
    environ: process.env
  };
  const [cmd, ...rest] = args;
  if (cmd === "help")
    return usage(0);
  if (cmd === "status" && rest.length === 0)
    return status(c);
  if (cmd === "doctor" && rest.length === 0)
    return doctor(c);
  if (cmd === "explain" && rest.length === 0) {
    const command = fromStdin(await stdin());
    return command === "" ? usage(2) : explain(c, command);
  }
  if (cmd === "explain" && !rest[0].startsWith("-"))
    return explain(c, utf8Bytes(rest.join(" ")));
  if (cmd === "learned" && rest.length === 0)
    return learned(c.environ);
  if (cmd === "forget" && rest.length > 0)
    return forget2(c.environ, rest);
  return usage(2);
}

// ts/scope-call.ts
function props(o) {
  return Object.entries(o);
}
function host(o) {
  const h = o, out = {};
  if (typeof h["root"] === "string")
    out.root = h["root"];
  if (typeof h["environ"] === "object" && h["environ"] !== null)
    out.environ = h["environ"];
  if (typeof h["uid"] === "number")
    out.uid = h["uid"];
  if ("user" in h)
    out.user = h["user"];
  if (typeof h["start"] === "number")
    out.start = h["start"];
  if (typeof h["me"] === "number")
    out.me = h["me"];
  if (typeof h["confirmS"] === "number")
    out.confirmS = h["confirmS"];
  if (typeof h["entry"] === "string")
    out.entry = h["entry"];
  if (typeof h["execPath"] === "string")
    out.execPath = h["execPath"];
  return out;
}
var FNS = {
  findSession: (root, start) => findSession(root, start),
  sessionName: (root, pid) => sessionName(root, pid),
  descendants: (root, pid) => descendants(root, pid),
  cgroup: (root, pid) => cgroup(root, pid),
  limits: (root, environ) => {
    const l = limits(root, environ);
    return l === null ? null : Object.fromEntries(l.map(([k, v]) => [k, Number(v)]));
  },
  delegated: (root, runtimeDir, uid) => delegated(root, runtimeDir, uid),
  lingering: (root, user) => lingering(root, user),
  scopeName: (id, pid) => scopeName(id, pid),
  inLoadguardScope: (path) => inLoadguardScope(path),
  busctlArgv: (b, name, pids, p, d) => busctlArgv(b, name, pids, props(p), d),
  startScope: (b, name, pids, p, d) => startScope(b, name, pids, props(p), d),
  attach: (b, name, pids) => attach(b, name, pids),
  waitAttached: (root, pid, name, s) => waitAttached(root, pid, name, s),
  findBusctl: (environ) => findBusctl(environ),
  confine: (id, h) => confine(id, host(h)),
  startWatcher: (status, h) => startWatcher(status, host(h))
};
function scopeCall(text) {
  const call = JSON.parse(text);
  const fn = FNS[call.fn];
  if (fn === undefined)
    return JSON.stringify({ raise: "NoSuchFunction" }) + `
`;
  try {
    return JSON.stringify({ value: fn(...call.args) ?? null }) + `
`;
  } catch (e) {
    return JSON.stringify({ raise: e instanceof PyError ? e.kind : "Error" }) + `
`;
  }
}

// ts/watcher.ts
import { closeSync as closeSync4, fsyncSync as fsyncSync2, ftruncateSync, mkdirSync as mkdirSync3, openSync as openSync4, readFileSync as readFileSync4, readlinkSync as readlinkSync2, renameSync as renameSync3, unlinkSync as unlinkSync2, writeSync as writeSync4, constants as constants6 } from "fs";
import { setPriority as setPriority2 } from "os";
var TICK_S = 2;
var RUNS = 16;
var MAX_DEPTH3 = 64;
var LEARNED_LOCK = "learned.lock";
var LEARNED_MAX = 100;
var LEARN_COMMAND_MAX = 4096;
var INT_MAX3 = 2147483647;
var LONG_MAX = (1n << 63n) - 1n;
var LONG_MIN = -(1n << 63n);
var ULL_MAX = (1n << 64n) - 1n;
function strtol(s, i) {
  let p = i;
  while (isSpace(s[p]))
    p++;
  let neg = false;
  if (s[p] === "+" || s[p] === "-")
    neg = s[p++] === "-";
  const q = p;
  while (isDigit(s[p]))
    p++;
  if (p === q)
    return { v: 0n, end: i };
  let v = BigInt(s.slice(q, p));
  if (neg)
    v = -v;
  return { v: v > LONG_MAX ? LONG_MAX : v < LONG_MIN ? LONG_MIN : v, end: p };
}

class Scan {
  s;
  p = 0;
  constructor(s) {
    this.s = s;
  }
  ws() {
    while (isSpace(this.s[this.p]))
      this.p++;
  }
  char() {
    if (this.p >= this.s.length)
      return false;
    this.p++;
    return true;
  }
  word() {
    this.ws();
    const q = this.p;
    while (this.p < this.s.length && !isSpace(this.s[this.p]))
      this.p++;
    return this.p > q;
  }
  digits() {
    this.ws();
    let p = this.p, neg = false;
    if (this.s[p] === "+" || this.s[p] === "-")
      neg = this.s[p++] === "-";
    const q = p;
    while (isDigit(this.s[p]))
      p++;
    if (p === q)
      return null;
    this.p = p;
    return { neg, v: BigInt(this.s.slice(q, p)) };
  }
  int() {
    const d = this.digits();
    if (d === null)
      return null;
    let v = d.neg ? -d.v : d.v;
    v = v > LONG_MAX ? LONG_MAX : v < LONG_MIN ? LONG_MIN : v;
    return Number(BigInt.asIntN(32, v));
  }
  ull() {
    const d = this.digits();
    if (d === null)
      return null;
    if (d.v > ULL_MAX)
      return ULL_MAX;
    return d.neg ? u64(-d.v) : d.v;
  }
}
function readStat(root, pid) {
  const raw = slurp(root, "/proc/" + pid + "/stat", 1024);
  if (raw === null || raw.length === 0)
    return null;
  const buf = cstr(raw);
  const open = buf.indexOf("("), close = buf.lastIndexOf(")");
  if (open < 0 || close < 0)
    return null;
  const comm = fit(close - open - 1 >= 0 ? buf.slice(open + 1, close) : buf.slice(open + 1), 64);
  const sc = new Scan(buf.slice(close + 1));
  sc.ws();
  if (!sc.char())
    return null;
  const ppid = sc.int();
  if (ppid === null)
    return null;
  for (let i = 0;i < 17; i++)
    if (!sc.word())
      return null;
  const start = sc.ull();
  return start === null ? null : { comm, ppid, start };
}
function readRss(w, pid) {
  const raw = slurp(w.root, "/proc/" + pid + "/statm", 256);
  if (raw === null || raw.length === 0)
    return null;
  const sc = new Scan(cstr(raw));
  if (!sc.word())
    return null;
  const pages = sc.ull();
  return pages === null ? null : u64(pages * w.page);
}
function pageSize() {
  try {
    const auxv = readFileSync4("/proc/self/auxv");
    for (let i = 0;i + 16 <= auxv.length; i += 16) {
      const type = auxv.readBigUInt64LE(i);
      if (type === 0n)
        break;
      if (type === 6n)
        return auxv.readBigUInt64LE(i + 8);
    }
  } catch {}
  return 4096n;
}
function harnessOf(root, pid, comm) {
  let name = comm;
  if (name !== "claude" && name !== "codex") {
    const raw = slurp(root, "/proc/" + pid + "/cmdline", 4096);
    if (raw === null || raw.length === 0)
      return 0 /* ANY */;
    name = base(cstr(raw));
  }
  return name === "claude" ? 1 /* CLAUDE */ : name === "codex" ? 2 /* CODEX */ : 0 /* ANY */;
}
function scopeOf2(root, pid) {
  const raw = slurp(root, "/proc/" + pid + "/cgroup", 4096);
  if (raw === null || raw.length === 0)
    return null;
  const buf = cstr(raw);
  let p = 0;
  while (!buf.startsWith("0::", p)) {
    const nl = buf.indexOf(`
`, p);
    if (nl < 0)
      return null;
    p = nl + 1;
  }
  const nl = buf.indexOf(`
`, p);
  const line = nl < 0 ? buf.slice(p) : buf.slice(p, nl);
  const slash = line.lastIndexOf("/");
  if (slash < 0)
    return null;
  const name = line.slice(slash + 1);
  if (!name.startsWith("loadguard-") || name.length <= 16 || !name.endsWith(".scope"))
    return null;
  const procs = "/sys/fs/cgroup" + line.slice(3) + "/cgroup.procs";
  return procs.length < PATH_MAX && name.length < 256 ? { procs, name } : null;
}
function makeDirs(file) {
  if (file.length >= PATH_MAX)
    return false;
  const s = file.lastIndexOf("/");
  if (s <= 0)
    return false;
  const dir = file.slice(0, s);
  for (let i = 1;i < dir.length; i++) {
    if (dir[i] !== "/")
      continue;
    try {
      mkdirSync3(pathOf(dir.slice(0, i)), { mode: 448 });
    } catch {}
  }
  try {
    mkdirSync3(pathOf(dir), { mode: 448 });
    return true;
  } catch (e) {
    return e.code === "EEXIST";
  }
}
function setItem(o, key, item) {
  if (o.t !== "obj")
    return;
  const at = o.items.findIndex(([k]) => k === key);
  if (at >= 0)
    o.items[at][1] = item;
  else
    o.items.push([key, item]);
}
function lastSeen(o) {
  return str(get(o, "last_seen")) ?? "";
}
function writeAll(fd, data) {
  for (let off = 0;off < data.length; )
    off += writeSync4(fd, data, off, data.length - off);
}
function writeLessons(path, all) {
  const tmp = path + "." + process.pid + ".tmp";
  let fd;
  try {
    fd = openSync4(pathOf(tmp), constants6.O_WRONLY | constants6.O_CREAT | constants6.O_TRUNC, 384);
  } catch {
    return;
  }
  let ok = true;
  try {
    writeAll(fd, toBuffer(all.map((o) => print(o) + `
`).join("")));
    fsyncSync2(fd);
  } catch {
    ok = false;
  }
  try {
    closeSync4(fd);
  } catch {
    ok = false;
  }
  try {
    if (!ok)
      throw new Error("write");
    renameSync3(pathOf(tmp), pathOf(path));
  } catch {
    try {
      unlinkSync2(pathOf(tmp));
    } catch {}
    return;
  }
  const slash = path.lastIndexOf("/");
  if (slash > 0) {
    try {
      const dfd = openSync4(pathOf(path.slice(0, slash)), constants6.O_RDONLY | constants6.O_DIRECTORY);
      try {
        fsyncSync2(dfd);
      } finally {
        closeSync4(dfd);
      }
    } catch {}
  }
}
function stamp(now) {
  return new Date(now * 1000).toISOString().slice(0, 19) + "Z";
}
function learnedUpdate(r, now) {
  const path = stateFile(LEARNED_FILE), lockPath = stateFile(LEARNED_LOCK);
  if (path === null || lockPath === null || !makeDirs(lockPath))
    return;
  let lock;
  try {
    lock = openSync4(pathOf(lockPath), constants6.O_RDWR | constants6.O_CREAT, 384);
  } catch {
    return;
  }
  try {
    if (!lockFile(lock, false))
      return;
    const { buf } = readRegular(path, LEARNED_BYTES);
    const all = buf === null ? [] : lessonObjects(buf);
    const when = stamp(now), command = r.command;
    let hit = all.find((o) => str(get(o, "command")) === command);
    if (hit === undefined) {
      hit = jobj([["command", jstr(command)]]);
      all.push(hit);
    }
    const peak = get(hit, "peak_rss"), mine = Number(r.peak);
    setItem(hit, "peak_rss", jnum(peak !== null && peak.t === "num" && peak.v > mine ? peak.v : mine));
    setItem(hit, "cwd", jstr(r.cwd));
    if (get(hit, "first_seen") === null)
      setItem(hit, "first_seen", jstr(when));
    setItem(hit, "last_seen", jstr(when));
    while (all.length > LEARNED_MAX) {
      let oldest = 0;
      for (let i = 1;i < all.length; i++)
        if (lastSeen(all[i]) < lastSeen(all[oldest]))
          oldest = i;
      all.splice(oldest, 1);
    }
    writeLessons(path, all);
  } finally {
    closeSync4(lock);
  }
}
function logRun(w, event, r, why) {
  if (w.log === null)
    return;
  const o = [
    ["tick", jnum(w.pass)],
    ["event", jstr(event)],
    ["pid", jnum(r.pid)],
    ["peak", jnum(Number(r.peak))]
  ];
  if (r.command !== null)
    o.push(["command", jstr(r.command)]);
  if (why !== null)
    o.push(["why", jstr(why)]);
  w.log.push(print(jobj(o)) + `
`);
}
function record(w, r, now, event) {
  learnedUpdate(r, now);
  r.written = r.peak;
  logRun(w, event, r, null);
}
function runCommand(w, pid) {
  const size = 1 << 18;
  const buf = slurp(w.root, "/proc/" + pid + "/cmdline", size);
  if (buf === null || buf.length === 0 || buf.length >= size - 1)
    return { cmd: null, why: "cmdline" };
  const cmd = shellCommand(splitArgv(buf, MAX_WORDS), w.harness);
  if (cmd === null)
    return { cmd: null, why: "form" };
  if (cmd.length === 0 || cmd.length > LEARN_COMMAND_MAX || !validUtf8(cmd))
    return { cmd: null, why: "text" };
  if (heavyCommand(cmd) !== null)
    return { cmd: null, why: "fixed" };
  return { cmd, why: "" };
}
function startRun(w, sh, now) {
  if (w.runs.length === RUNS) {
    logRun(w, "skip", { pid: sh.pid, peak: sh.sum, command: null }, "full");
    return;
  }
  const r = { pid: sh.pid, learning: false, start: sh.start, peak: sh.sum, written: 0n, command: null, cwd: "" };
  w.runs.push(r);
  const { cmd, why } = runCommand(w, sh.pid);
  if (cmd === null) {
    logRun(w, "skip", r, why);
    return;
  }
  r.command = cmd;
  try {
    r.cwd = fromBuffer(readlinkSync2(pathOf(w.root + "/proc/" + sh.pid + "/cwd"), { encoding: "buffer" })).slice(0, PATH_MAX - 1);
  } catch {
    r.cwd = "";
  }
  r.cwd = sanitize(cstr(r.cwd));
  r.learning = true;
  record(w, r, now, "learn");
}
function endRun(w, i, now) {
  const r = w.runs[i];
  if (r.learning)
    record(w, r, now, "end");
  w.runs[i] = w.runs[w.runs.length - 1];
  w.runs.pop();
}
function findW(ps, pid) {
  let l = 0, u = ps.length;
  while (l < u) {
    const idx = l + u >> 1, other = ps[idx].pid;
    if (pid < other)
      u = idx;
    else if (pid > other)
      l = idx + 1;
    else
      return idx;
  }
  return -1;
}
function topShell(ps, i, session) {
  let top = -1, p = i;
  for (let depth = 0;depth < MAX_DEPTH3 && ps[p].pid !== session; depth++) {
    const proc = ps[p];
    if (proc.shell)
      top = p;
    if (proc.ppid === session)
      return top;
    if ((p = findW(ps, proc.ppid)) < 0)
      return -1;
  }
  return -1;
}
function watchTick(w, now) {
  const st = readStat(w.root, w.session);
  const buf = st === null || st.start !== w.since ? null : slurp(w.root, w.procs, 1 << 16);
  if (buf === null) {
    while (w.runs.length > 0)
      endRun(w, w.runs.length - 1, now);
    return false;
  }
  const text = cstr(buf), ps = [];
  for (let p = 0;; ) {
    const { v, end } = strtol(text, p);
    if (end === p)
      break;
    p = end;
    if (v <= 0n || v > BigInt(INT_MAX3) || v === BigInt(w.self))
      continue;
    const pid = Number(v), s = readStat(w.root, pid);
    const rss = s === null ? null : readRss(w, pid);
    if (s === null || rss === null)
      continue;
    ps.push({ pid, ppid: s.ppid, shell: SHELLS.includes(s.comm), start: s.start, rss, sum: 0n });
  }
  ps.sort((a, b) => a.pid - b.pid);
  for (let i = 0;i < ps.length; i++) {
    const top = topShell(ps, i, w.session);
    if (top >= 0)
      ps[top].sum = u64(ps[top].sum + ps[i].rss);
  }
  for (let j = w.runs.length - 1;j >= 0; j--) {
    const r = w.runs[j], at = findW(ps, r.pid);
    if (at < 0 || ps[at].start !== r.start) {
      endRun(w, j, now);
      continue;
    }
    const sh = ps[at];
    if (sh.sum > r.peak)
      r.peak = sh.sum;
    if (r.learning && r.peak >= r.written + r.written / 10n)
      record(w, r, now, "grow");
  }
  for (const sh of ps) {
    if (!sh.shell || sh.sum < w.limit)
      continue;
    if (!w.runs.some((r) => r.pid === sh.pid && r.start === sh.start))
      startRun(w, sh, now);
  }
  return true;
}
function watchSetup(root, pid, log) {
  const st = readStat(root, pid);
  if (st === null)
    return null;
  const harness = harnessOf(root, pid, st.comm);
  if (harness === 0 /* ANY */)
    return null;
  const sc = scopeOf2(root, pid);
  if (sc === null)
    return null;
  const buf = slurp(root, "/proc/meminfo", 8192);
  const total = buf === null || buf.length === 0 ? null : meminfo(cstr(buf), "MemTotal:");
  if (total === null || total === 0n)
    return null;
  const w = {
    root,
    session: pid,
    self: process.pid,
    since: st.start,
    harness,
    procs: sc.procs,
    limit: u64(u64(u64(total * 1024n) / 100n) * BigInt(limit("learnRss", LEARN_RSS_DEFAULT))),
    page: pageSize(),
    runs: [],
    log,
    pass: 0
  };
  return { w, scope: sc.name };
}
function watchLock(scope) {
  const run = getenv("XDG_RUNTIME_DIR");
  if (run === null || run[0] !== "/")
    return null;
  const path = run + "/loadguard/" + scope + ".watch";
  if (path.length >= PATH_MAX || !makeDirs(path))
    return null;
  let fd;
  try {
    fd = openSync4(pathOf(path), constants6.O_RDWR | constants6.O_CREAT, 384);
  } catch {
    return null;
  }
  if (!lockFile(fd, true)) {
    closeSync4(fd);
    return null;
  }
  try {
    ftruncateSync(fd, 0);
    writeAll(fd, toBuffer(process.pid + `
`));
  } catch {}
  return { fd, path };
}
function watchUnlock(lock) {
  try {
    unlinkSync2(pathOf(lock.path));
  } catch {}
  closeSync4(lock.fd);
}
function watch(arg) {
  const { v, end } = strtol(arg, 0);
  if (arg === "" || end !== arg.length || v <= 1n || v > BigInt(INT_MAX3) || learnOff())
    return;
  try {
    process.chdir("/");
  } catch {
    return;
  }
  try {
    setPriority2(10);
  } catch {}
  const setup = watchSetup("", Number(v), null);
  if (setup === null)
    return;
  const lock = watchLock(setup.scope);
  if (lock === null)
    return;
  while (watchTick(setup.w, Math.floor(Date.now() / 1000)))
    Bun.sleepSync(TICK_S * 1000);
  watchUnlock(lock);
}

// ts/driver.ts
function driverWatch(arg, roots) {
  const now = process.env["LOADGUARD_TEST_NOW"];
  const base = now !== undefined ? Number(strtol(now, 0).v) : 1790000000;
  const log = [];
  const { v, end } = strtol(arg, 0);
  let status = "done";
  const setup = end !== arg.length || v <= 0n || v > 2147483647n ? null : watchSetup(roots[0], Number(v), log);
  if (setup === null) {
    status = "no-scope";
  } else {
    const lock = watchLock(setup.scope);
    if (lock === null) {
      status = "locked";
    } else {
      for (let i = 0;i < roots.length; i++) {
        setup.w.root = roots[i];
        setup.w.pass = i + 1;
        if (!watchTick(setup.w, base + TICK_S * i)) {
          status = "gone";
          break;
        }
      }
      watchUnlock(lock);
    }
  }
  return log.join("") + '{"watch":"' + status + `"}
`;
}
var args = process.argv.slice(2);
var mode = args[0] ?? "";
var nproc = Number(process.env["LOADGUARD_TEST_NPROC"]);
if (Number.isInteger(nproc) && nproc > 0)
  setNproc(nproc);
var out = "";
var rc = 0;
if (args.length === 1 && mode === "--report") {
  out = reportStatus("");
} else if (args.length === 1 && mode === "scope-call") {
  out = utf8Bytes(scopeCall(await Bun.stdin.text()));
} else if (args.length === 3 && mode === "hook") {
  rc = await runHook(args[1], utf8Bytes(args[2]));
} else if (args.length >= 4 && mode === "cli") {
  const r = await main2(args.slice(4), async () => new Uint8Array(await Bun.stdin.arrayBuffer()), { root: args[1], start: Number(args[2]), me: Number(args[3]) });
  await writeFd2(1, r.stdout);
  await writeFd2(2, r.stderr);
  rc = r.rc;
} else {
  const buf = await readAll(Bun.stdin.stream());
  const payload = buf === null ? null : parsePayload(buf);
  const command = bashCommand(payload);
  const root = args[1] ?? "";
  if (args.length === 1 && mode === "--explain") {
    out = reportExplain("", payload);
  } else if (args.length === 1 && mode === "command" && command !== null) {
    out = command;
  } else if (args.length === 1 && mode === "heavy" && command !== null) {
    out = heavyCommand(command)?.label ?? "";
  } else if (args.length === 2 && mode === "measure") {
    const pr = readPressure(root);
    out = "full=" + fixed(pr.full, 2) + " swap=" + pr.swap + " zram=" + zramFill(root);
  } else if (args.length === 2 && mode === "slots") {
    const sl = scanSlots(root);
    out = sl.busy + `
` + sl.holders.map((h) => h + `
`).join("");
  } else if (args.length === 2 && mode === "decide") {
    out = hook(root, payload);
  } else if (args.length === 2 && mode === "report") {
    out = reportStatus(root);
  } else if (args.length === 2 && mode === "explain") {
    out = reportExplain(root, payload);
  } else if (args.length === 1 && mode === "extract") {
    const av = children(get(payload, "argv")).flatMap((a) => a.t === "str" ? [a.v] : []).slice(0, MAX_WORDS);
    const h = str(get(payload, "harness"));
    const cmd = shellCommand(av, h === "claude" ? 1 /* CLAUDE */ : h === "codex" ? 2 /* CODEX */ : 0 /* ANY */);
    if (cmd === null)
      rc = 1;
    else
      out = cmd;
  } else if (args.length >= 3 && mode === "watch") {
    out = driverWatch(args[1], args.slice(2).map(utf8Bytes));
  } else if (args.length === 1 && (mode === "command" || mode === "heavy")) {
    rc = 1;
  } else {
    rc = command !== null ? 64 : 1;
  }
}
if (out !== "")
  await writeFd2(1, toBuffer(out));
process.exit(rc);

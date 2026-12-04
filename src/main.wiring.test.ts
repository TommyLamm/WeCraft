// `main.ts` 的**結構性接線釘子**都集中在這一支檔案。
//
// 背景：`main.ts` 是**組裝根**（建立 renderer、綁 DOM 事件、module 層級就跑
// boot 流程）→ 在 jsdom 裡 import 會直接炸掉，沒有可測的介面。所以這支測試
// 只做**結構釘子**（沿用 Task 8 的慣例）：確認「規則接在哪裡、接線有沒有被漏掉」。
// **真正的行為驗證以瀏覽器驗收為證**（task-9-report.md 的〈人工驗收〉）。
//
// 收斂紀錄（B3 hygiene 回合）：
// - B3 Task 8 的 `src/ui/worldgen-notice.wiring.test.ts` **搬進來**：它測的從來
//   都是 `main.ts`（`?raw` 內嵌的是 `../main.ts`），放在 `src/ui/` 底下會誤導
//   讀者 → 「main.ts 的結構釘子集中在同一支檔案」。
// - 釘子比對前**先剔除註解**（`stripComments`）→ 把某個接線**註解掉**不再能
//   矇混過關（詳見 `stripComments` 的說明與同檔的自我檢查案例）。
//
// 釘子涵蓋：
// ① 出生點的「不可在水裡」保護（Task 9 Step 3 第 3 項）：水判斷、區塊內的螺旋搜尋、
//    整塊在水裡時的警告。
// ② 放置目標的 world-aware 計算（Task 9 Step 4）：目標格從世界讀、放進被點擊格本身、
//    **覆蓋植被時不放任何掉落流程**。
// ③ 危險傷害與生物群系取樣的每幀接線（Task 9 Step 3 第 2／4 項）。
// ④ 「地形已改變」提示的時機（Task 8）：套用點不跳、進場點才跳、本機條目回歸。
// ⑤ 被動生物跨存檔的接線（B4 Task 10）：存檔帶的是**場上名單**、還原結果**指派回**
//    驅動遊戲的那個變數（AST 層的「結構 + 語意」釘子 → 擋得住「假綠」）。

import { describe, it, expect } from 'vitest';
import * as ts from 'typescript';
// `?raw` 由 Vite 在轉譯期內嵌成字串——不需 node 的檔案系統 API（本專案沒有
// @types/node）。
import rawMainSource from './main.ts?raw';

/** 一個 token：種類＋在原始碼裡的位置＋文字。 */
interface Token {
  kind: ts.SyntaxKind;
  start: number;
  end: number;
  text: string;
}

/** 這兩種是**註解** token（scanner 的 trivia 之一）。 */
function isComment(kind: ts.SyntaxKind): boolean {
  return (
    kind === ts.SyntaxKind.SingleLineCommentTrivia ||
    kind === ts.SyntaxKind.MultiLineCommentTrivia
  );
}

/** 空白／換行／註解——這些都不影響「程式碼」的意義。 */
function isTrivia(kind: ts.SyntaxKind): boolean {
  return (
    isComment(kind) ||
    kind === ts.SyntaxKind.WhitespaceTrivia ||
    kind === ts.SyntaxKind.NewLineTrivia ||
    kind === ts.SyntaxKind.ShebangTrivia
  );
}

/**
 * 前一個 token 結束了**一個運算式** → 這時的 `/` 是**除法**，不是 regex 的開頭
 * （regex 常值只可能出現在「運算式即將開始」的位置）。
 */
function canStartRegex(prev: ts.SyntaxKind): boolean {
  switch (prev) {
    case ts.SyntaxKind.Identifier:
    case ts.SyntaxKind.PrivateIdentifier:
    case ts.SyntaxKind.NumericLiteral:
    case ts.SyntaxKind.BigIntLiteral:
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
    case ts.SyntaxKind.RegularExpressionLiteral:
    case ts.SyntaxKind.CloseParenToken:
    case ts.SyntaxKind.CloseBracketToken:
    case ts.SyntaxKind.PlusPlusToken:
    case ts.SyntaxKind.MinusMinusToken:
      return false;
    default:
      return true;
  }
}

/**
 * 用 **TypeScript 自己的 scanner** 掃原始碼 → 拿到 token 序列（含註解）。
 *
 * **為什麼不用手寫的字串掃描器**：scanner 認得字串常數（含跳脫字元）、樣板字串
 * 與 regex 常值 → **字串裡的 `//`（例如 URL `https://…`）不會被誤判成註解**。
 * 這正是手寫掃描器最容易出錯的地方（把 URL 的後半段當成註解 → 整個檔案被砍掉）。
 *
 * **樣板字串要自己接**：scanner 只把 `` `${ `` 掃成 TemplateHead，插值結束的 `}`
 * 是**parser** 才會重新掃成 TemplateMiddle／TemplateTail → 這裡若不接，scanner
 * 會把插值後面**整段程式碼**當成樣板字串的內容（於是那段裡的註解全部找不到）。
 */
function scanTokens(source: string): Token[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    /* skipTrivia */ false,
    ts.LanguageVariant.Standard,
    source,
  );
  const tokens: Token[] = [];
  let prev: ts.SyntaxKind = ts.SyntaxKind.Unknown;
  // 是否正在樣板字串的插值區段（TemplateHead／TemplateMiddle 之後）。
  let inTemplate = false;
  let kind = scanner.scan();
  while (kind !== ts.SyntaxKind.EndOfFileToken) {
    if (kind === ts.SyntaxKind.CloseBraceToken && inTemplate) {
      // 插值結束 → 重新掃成 TemplateMiddle／TemplateTail。
      kind = scanner.reScanTemplateToken(/* isTaggedTemplate */ false);
    }
    if (kind === ts.SyntaxKind.SlashToken && canStartRegex(prev)) {
      // 可能是 regex 常值 → 用 regex 的規則重掃（否則 regex 裡的引號會讓後續
      // 掃描錯位、註解也就找錯了）。
      kind = scanner.reScanSlashToken();
    }
    if (kind === ts.SyntaxKind.TemplateHead || kind === ts.SyntaxKind.TemplateMiddle) inTemplate = true;
    else if (kind === ts.SyntaxKind.TemplateTail) inTemplate = false;
    tokens.push({
      kind,
      start: scanner.getTokenStart(),
      end: scanner.getTextPos(),
      text: scanner.getTokenText(),
    });
    if (!isTrivia(kind)) prev = kind;
    kind = scanner.scan();
  }
  return tokens;
}

/**
 * 用 **TypeScript 的 parser**（context-aware）收集註解的位置 → 當作 scanner 的
 * **交叉檢查**：parser 認得 regex／樣板字串的語境，scanner 則只看字面 → 兩者
 * 應當一致（scanner 多找到的只是 parser 的走訪沒覆蓋到的位置，不影響正確性）。
 */
function parserCommentPositions(source: string): number[] {
  const sf = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true);
  const positions = new Set<number>();
  const visit = (node: ts.Node): void => {
    const leading = ts.getLeadingCommentRanges(source, node.getFullStart());
    if (leading) for (const r of leading) positions.add(r.pos);
    const trailing = ts.getTrailingCommentRanges(source, node.getEnd());
    if (trailing) for (const r of trailing) positions.add(r.pos);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...positions].sort((a, b) => a - b);
}

/**
 * 剔除原始碼裡的**註解**（行註解 `//` 與區塊註解），其餘一字不改。
 *
 * **為什麼需要**：接線釘子是用「子串比對」確認接線還在 → 但只要有人把某個接線
 * **註解掉**，子串依然存在 → 釘子還是綠的。剔除註解之後，被註解掉的接線就會讓
 * 釘子轉紅（hygiene 回合補的就是這個洞）。
 *
 * 註解以**空白**取代（不是直接刪除）→ 「刪掉註解就把兩個 token 黏成一個」的情況
 * 不會發生（例：`return` 與 `value` 之間夾著註解，刪掉註解會黏成 `returnvalue`）；
 * 註解裡的換行保留 → 行號不亂。
 */
function stripComments(source: string): string {
  const cuts = scanTokens(source).filter((t) => isComment(t.kind));
  let out = source;
  // 由後往前取代 → 前面的位置不受影響。
  for (let i = cuts.length - 1; i >= 0; i--) {
    const c = cuts[i];
    out = out.slice(0, c.start) + c.text.replace(/[^\n]/g, ' ') + out.slice(c.end);
  }
  return out;
}

/**
 * 自我檢查：剔除註解**前後**，非 trivia 的 token 序列必須一模一樣（種類＋文字）。
 * 不一樣 → 剔除邏輯誤傷了程式碼 → 直接報錯，不讓它安靜地放行。
 */
function assertSameCode(before: string, after: string): void {
  const a = scanTokens(before).filter((t) => !isTrivia(t.kind));
  const b = scanTokens(after).filter((t) => !isTrivia(t.kind));
  const same =
    a.length === b.length && a.every((t, i) => t.kind === b[i].kind && t.text === b[i].text);
  if (!same) {
    throw new Error('剔除註解時動到了程式碼本身——請檢查 stripComments 的實作');
  }
}

/** `main.ts` 的原始碼（**含註解**）。 */
const rawMain = rawMainSource;
/** `main.ts` 的原始碼（**剔除註解**）→ 所有接線釘子都用它做子串比對。 */
const mainSource = stripComments(rawMain);

/** 取出 `main.ts` 裡某個頂層函式的**本體**（大括號配對；巢狀函式也正確配對）。 */
function functionBody(name: string): string {
  // 一般函式是 `function name(`；generator 是 `function* name(` → 兩種都找。
  const start = Math.max(
    ...['function ', 'function* '].map((prefix) => mainSource.indexOf(`${prefix}${name}(`)),
  );
  if (start === -1) throw new Error(`main.ts 裡找不到函式 ${name}()——請更新這支釘子`);
  // 函式本體的開頭大括號＝**後面接著換行**的那一個：回傳型別裡的物件型別
  // （`: { x: number; … }`）後面接的是內容、不是換行 → 不會誤抓。
  const open = mainSource.indexOf('{\n', start);
  if (open === -1) throw new Error(`函式 ${name}() 找不到本體的大括號`);
  return braceMatchedBody(open);
}

/** 從某個大括號開始，取出配對的大括號所包住的**本體**。 */
function braceMatchedBody(open: number): string {
  let depth = 0;
  for (let i = open; i < mainSource.length; i++) {
    const ch = mainSource[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return mainSource.slice(open + 1, i);
    }
  }
  throw new Error('大括號沒有配對');
}

/** 取出 `const name = (…) => { … }` 這種箭頭函式常數的**本體**。
 *
 *  `functionBody()` 只找 `function name(`；`openEnchantingAt` 以 arrow const
 *  定義（見 Task 12 偏離 3），所以另外用同一套大括號配對取本體。 */
function constArrowBody(name: string): string {
  const at = mainSource.indexOf(`const ${name} = (`);
  if (at === -1) throw new Error(`main.ts 裡找不到箭頭常數 ${name}——請更新這支釘子`);
  const open = mainSource.indexOf('{\n', at);
  if (open === -1) throw new Error(`箭頭常數 ${name} 找不到本體的大括號`);
  return braceMatchedBody(open);
}

/** `if (state === 'playing') { … }` 這個分支的**本體**（主迴圈裡的遊戲中分支）。 */
function playingBranchBody(): string {
  // 錨點有兩層：先定位**動畫迴圈**，再在迴圈**裡面**找遊戲中分支。
  // 只用 `if (state === 'playing') {` 當唯一錨點不夠——檔案裡任何較早的函式
  // （例如雲端衝突的三選一：要先暫停場中遊戲）只要寫出同樣的形狀，就會把
  // 這個「第一個命中」搶走，於是 9 條主迴圈接線釘子會抓到錯的分支。
  const loopAt = mainSource.indexOf('gs.renderer.setAnimationLoop(() => {');
  if (loopAt === -1) throw new Error('main.ts 裡找不到動畫迴圈——請更新這支釘子');
  // 用**完整**的 `if (state === 'playing') {` 當錨點：檔案裡還有別的
  // `state === 'playing' && …` 形式的判斷（暫停、死亡檢查…），用它們當錨點會
  // 抓錯分支。
  const marker = "if (state === 'playing') {";
  const at = mainSource.indexOf(marker, loopAt);
  if (at === -1) throw new Error("main.ts 裡找不到 state === 'playing' 分支——請更新這支釘子");
  return braceMatchedBody(at + marker.length - 1);
}

/** 某個字串在整個 main.ts 裡出現的次數。 */
function countOf(needle: string): number {
  let n = 0;
  let at = mainSource.indexOf(needle);
  while (at !== -1) {
    n++;
    at = mainSource.indexOf(needle, at + needle.length);
  }
  return n;
}

/** 某個錨點（形如 `if (wantPlace) {`）之後那個大括號所包住的**本體**。
 *
 *  與 `playingBranchBody()` 同一手法（都是「用完整錨點 → 抓配對大括號」），
 *  只是換成任意錨點 → 同一支檔案裡可以再釘別的分支（例如右鍵脈衝分支）。 */
function blockAfter(marker: string): string {
  const at = mainSource.indexOf(marker);
  if (at === -1) throw new Error(`main.ts 裡找不到 ${marker}——請更新這支釘子`);
  return braceMatchedBody(at + marker.length - 1);
}

// ---- AST 層的「結構 + 語意」釘子 -----------------------------------------
//
// **為什麼需要 AST**：字串比對**分不出**「存檔傳的是場上的名單」與「存檔傳的是
// 空陣列」——兩者的原始碼都含 `passiveMobs` 這幾個字 → 那是**假綠**的釘子。
// AST 看得到「屬性的值是**哪一種節點**」→ 短名屬性（`passiveMobs,`＝模組級變數
// 本身）與陣列字面值（`passiveMobs: []`）是不同的節點種類 → 釘得住。

/** `main.ts` 的 AST（`setParentNodes = true` → 節點的 `parent` 可用）。 */
const mainAst = ts.createSourceFile('main.ts', rawMain, ts.ScriptTarget.Latest, true);

/** 走訪某個節點的整棵子樹（含自己）。 */
function walkAst(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walkAst(child, visit));
}

/** 某個**頂層**函式的宣告節點（找不到 → null）。 */
function findFunctionDecl(name: string): ts.FunctionDeclaration | null {
  for (const st of mainAst.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && st.name.text === name) return st;
  }
  return null;
}

/** 呼叫的「被呼叫者」名稱：識別字（`foo()`）或方法存取（`obj.foo()` → `foo`）。 */
function calleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.name)) return expr.name.text;
  return null;
}

/** 某個函式本體裡「把 `target` 指派成 `callName(...)` 的呼叫」的呼叫節點。
 *
 *  **這是「結果有沒有指派回驅動遊戲的那個變數」的結構判準**：右邊必須是
 *  `callName(...)`、左邊必須是 `target` 這個識別字。 */
function findAssignmentCall(
  fnName: string,
  target: string,
  callName: string,
): ts.CallExpression | null {
  const fn = findFunctionDecl(fnName);
  if (!fn) return null;
  let found: ts.CallExpression | null = null;
  walkAst(fn, (n) => {
    if (found) return;
    if (!ts.isExpressionStatement(n)) return;
    const e = n.expression;
    if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
    if (!ts.isIdentifier(e.left) || e.left.text !== target) return;
    if (!ts.isCallExpression(e.right)) return;
    if (calleeName(e.right.expression) !== callName) return;
    found = e.right;
  });
  return found;
}

/** 某個函式裡「以 `callName(...)` 呼叫、且第一個引數是物件字面值」的呼叫節點。 */
function findObjectLiteralCall(fnName: string, callName: string): ts.CallExpression | null {
  const fn = findFunctionDecl(fnName);
  if (!fn) return null;
  let found: ts.CallExpression | null = null;
  walkAst(fn, (n) => {
    if (found) return;
    if (!ts.isCallExpression(n)) return;
    if (calleeName(n.expression) !== callName) return;
    const first = n.arguments[0];
    if (!first || !ts.isObjectLiteralExpression(first)) return;
    found = n;
  });
  return found;
}

/** 全檔的某個函式呼叫（給「驅動遊戲的那個變數」用的跨函式檢查）。 */
function findAllCalls(callName: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  walkAst(mainAst, (n) => {
    if (ts.isCallExpression(n) && calleeName(n.expression) === callName) out.push(n);
  });
  return out;
}

/** `new WaterSim({ … })` 的引數**物件字面值**（AST 層）；找不到回 null。
 *
 *  `new X(…)` 是 NewExpression（不是 CallExpression）→ `findAllCalls` 抓不到
 *  → 這裡另外走一次 AST。 */
function waterSimOptions(): ts.ObjectLiteralExpression | null {
  let found: ts.ObjectLiteralExpression | null = null;
  walkAst(mainAst, (n) => {
    if (found) return;
    if (!ts.isNewExpression(n)) return;
    if (!ts.isIdentifier(n.expression) || n.expression.text !== 'WaterSim') return;
    const arg = n.arguments?.[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) return;
    found = arg;
  });
  return found;
}

/** 物件字面值裡某個屬性的**箭頭函式**值（短名屬性／非箭頭函式 → null）。 */
function arrowProperty(obj: ts.ObjectLiteralExpression, key: string): ts.ArrowFunction | null {
  for (const p of obj.properties) {
    if (!ts.isPropertyAssignment(p)) continue;
    if (!ts.isIdentifier(p.name) || p.name.text !== key) continue;
    if (ts.isArrowFunction(p.initializer)) return p.initializer;
  }
  return null;
}

/** 物件字面值裡某個屬性的**值節點**（短名屬性 → 它自己的識別字）。 */
function propertyValue(obj: ts.ObjectLiteralExpression, key: string): ts.Expression | null {
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p)) {
      if (ts.isIdentifier(p.name) && p.name.text === key) return p.initializer;
    } else if (ts.isShorthandPropertyAssignment(p) && p.name.text === key) {
      // 短名屬性（`passiveMobs,`）→ 值就是**那個識別字本身**（模組級變數）。
      return p.name;
    }
  }
  return null;
}

/** 模組層級（頂層 `let`／`const`）的變數宣告名。 */
function moduleLevelVarNames(): string[] {
  const names: string[] = [];
  for (const st of mainAst.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name)) names.push(d.name.text);
    }
  }
  return names;
}

/** 函式**內部**的區域變數宣告名（**不含**模組層級的 `let`／`const`）。 */
function localVarNames(): string[] {
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const list = node.parent; // VariableDeclarationList
      const stmt = list && list.parent; // VariableStatement
      // 模組層級的宣告 → 它的祖先是頂層的 VariableStatement → 不算「區域」。
      if (!stmt || !ts.isVariableStatement(stmt)) names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(mainAst);
  return names;
}

describe('接線釘子的工具（剔除註解）', () => {
  it('the comment stripping keeps the code tokens identical', () => {
    // 保守實作的最後一道保險：剔除註解只該動到註解本身。
    expect(() => assertSameCode(rawMain, mainSource)).not.toThrow();
  });

  it('the scanner finds every comment the TypeScript parser finds', () => {
    // 交叉檢查：parser 是 context-aware 的 → 它認得 regex／樣板字串的語境。
    // scanner 若漏掉任何一個註解（最典型的就是樣板字串插值後面接的那一整段），
    // 這裡就會紅。
    const scannerPositions = new Set(
      scanTokens(rawMain)
        .filter((t) => isComment(t.kind))
        .map((t) => t.start),
    );
    const missing = parserCommentPositions(rawMain).filter((p) => !scannerPositions.has(p));
    expect(missing).toEqual([]);
    expect(scannerPositions.size).toBeGreaterThan(0);
  });

  it('a commented-out wiring no longer satisfies the substring check', () => {
    // 這正是 hygiene 回合要補的洞：接線被「註解掉」時，釘子必須轉紅。
    const sample = [
      'function tryPlaceBlock(target: RayHit): void {',
      '  // world.getBlock(target.x, target.y, target.z)',
      '}',
    ].join('\n');
    const stripped = stripComments(sample);
    expect(stripped).not.toContain('world.getBlock(');
    expect(stripped).toContain('function tryPlaceBlock(');
  });

  it('a URL inside a string literal is not treated as a comment', () => {
    const sample = ["const u = 'https://example.com/a';", '// gone', 'const v = 1;'].join('\n');
    const stripped = stripComments(sample);
    expect(stripped).toContain("'https://example.com/a'");
    expect(stripped).not.toContain('gone');
    expect(stripped).toContain('const v = 1;');
  });

  it('a template literal with a substitution is still scanned correctly', () => {
    // 樣板字串的插值區段是 scanner 與 parser 的分歧點 → 插值後面的註解一樣要
    // 找得到（不然整段程式碼會被當成樣板字串的內容）。
    const sample = [
      'const k = (x: number, y: number, z: number): string => `${x},${y},${z}`;',
      '// gone',
      'const v = 1;',
    ].join('\n');
    const stripped = stripComments(sample);
    expect(stripped).not.toContain('gone');
    expect(stripped).toContain('const v = 1;');
    expect(stripped).toContain('`${x},${y},${z}`');
  });
});

describe('main.ts 接線（A3：本機存檔失敗可見）', () => {
  it('a failed autosave pushes a toast and schedules a retry', () => {
    const body = functionBody('persistNow');
    expect(body).toContain("saveFailurePolicy('autosave')");
    expect(body).toContain('toasts.push(');
    expect(body).toContain('localSaveRetryDue = Date.now() +');
  });

  it('the retry is consumed by the playing loop', () => {
    const body = playingBranchBody();
    expect(body).toContain('localSaveRetryDue');
    expect(body).toContain('persistNow()');
  });

  it('a failed Save & Quit keeps the player in the game instead of quitting', () => {
    const body = functionBody('onSaveQuitFailed');
    expect(body).toContain("saveFailurePolicy('save-quit')");
    expect(body).toContain("setState('paused')");
    // The A3 core: a failed save must NEVER look like a successful quit.
    expect(body).not.toContain('quitToTitle');
  });

  it('the Save & Quit button wires the failure handler (not a silent quit)', () => {
    const body = functionBody('handleSaveQuit');
    expect(body).toContain('onSaveQuitFailed');
    // the SUCCESS path still quits — only the failure path stays in the game
    expect(body).toContain('quitToTitle()');
  });

  it('the pause menu quit asks for confirmation before leaving (B9)', () => {
    // 回到標題＝不存檔離開 → 走二次確認（行為測試在 ui.test.ts）；取消回到
    // 暫停選單，不是直接離開、也不是放著消失。
    expect(mainSource).toContain('confirmQuitToTitle(menus, quitToTitle, () => setState(\'paused\'))');
    // 死亡畫面的離開**不**經確認（已無進度可救）——維持單一直接接線。
    expect(countOf('onQuit: handleQuitToTitle')).toBe(1);
  });
});

describe('main.ts 接線（A4：session 邊界重置 UI 狀態）', () => {
  it('the boundary reset drains the cursor and empties the crafting grid', () => {
    const body = functionBody('resetUiOwnedState');
    expect(body).toContain('inv.close()');
    expect(body).toContain('inv.returnCursor()');
    expect(body).toContain('resetCraftGrid(');
    expect(body).toContain('craftExcess.length = 0');
  });

  it('all four session boundaries reset the UI-owned state', () => {
    for (const fn of ['startGame', 'continueGame', 'applyCloudData', 'quitToTitle']) {
      expect(functionBody(fn)).toContain('resetUiOwnedState(');
    }
  });

  it('quit-to-title drops the leftover at the player (the world survives)', () => {
    // 回到標題不換世界 → 放不下的餘量丟在腳邊（不得留在 UI 狀態裡）。
    expect(functionBody('quitToTitle')).toContain('resetUiOwnedState(dropAtPlayer)');
    const drop = functionBody('dropAtPlayer');
    expect(drop).toContain('spawnDrop(');
    expect(drop).toContain('player.position');
  });

  it('the save path flushes the craft grid unconditionally', () => {
    const body = functionBody('sessionSavePayload');
    expect(body).toContain('resetCraftGrid(');
    // 舊碼的守衛（面板開著就跳過沖刷）＝掉料 → 不得復活。
    expect(body).not.toContain('!inv.isOpen()');
  });

  it('resetCraftGrid flushes in place and repaints every view of it', () => {
    const body = functionBody('resetCraftGrid');
    expect(body).toContain('flushCraftGrid(');
    // 沖刷把物品交還槽位 → 熱鍵列 HUD、開著的合成面板、開著的背包面板
    // 三者都必須看到新狀態（存檔時的沖刷可能發生在完全沒開面板的遊戲中）。
    expect(body).toContain('hud.setHotbar(slots, selected)');
    expect(body).toContain('craftUi.refresh()');
    expect(body).toContain('inv.refreshCrafting()');
  });

  it('startGame never REASSIGNS the grid (the UI holds the array identity)', () => {
    const body = functionBody('startGame');
    expect(body).not.toContain('craftGrid =');
    expect(body).not.toContain('craftExcess =');
  });
});

describe('main.ts 接線（A1：標題先掛、雲端背景載入）', () => {
  it('the title mounts synchronously and the cloud read runs in the background check', () => {
    // The title must be on screen BEFORE the cloud answers — the boot block
    // mounts it and only THEN starts the background check.
    expect(mainSource).toContain("setState('title');\nbootSettled = runBootCheck();");
    const body = functionBody('runBootCheck');
    expect(body).toContain('await cloud.load()');
    expect(body).toContain('await cloud.init()');
  });

  it('the boot payload is never applied over a session that already started', () => {
    const body = functionBody('runBootCheck');
    expect(body).toContain("state === 'title' && !sessionStarted");
  });

  it('the title settle clears the pending flag and re-renders only on the title', () => {
    const body = functionBody('runBootCheck');
    expect(body).toContain('bootCheckPending = false');
    expect(body).toContain("if (state === 'title') setState('title');");
  });

  // 修復波 review CR-1：標題三態**推導、不快取**。
  // 快取（只在開機 settle 時寫入）會在場中存檔後過期 → 「繼續遊戲」消失、
  // 新遊戲不再問 B1.4 的覆蓋確認（下一次 autosave 蓋掉剛存的進度）。
  it('the title tri-state is derived per render, never cached (CR-1)', () => {
    // 不得再有「只在開機寫一次」的模組變數（賦值或宣告都不行）。
    expect(mainSource).not.toContain('let titleSaveState');
    expect(mainSource).not.toContain('titleSaveState =');
    // 推導器：pending 旗標 ＋ 現況（savedPayload／cloudAppliedAtBoot）→ 純函式。
    const body = functionBody('titleSaveStateNow');
    expect(body).toContain('bootCheckPending');
    expect(body).toContain('savedPayload !== null');
    expect(body).toContain('cloudAppliedAtBoot');
    expect(body).toContain('titleTriState(');
    // 兩個消費者都走推導器：按鈕顯示（setState 的 title 分支）與 B1.4 的
    // 覆蓋確認（handleNewGame）——同一個來源，不可能再不一致。
    expect(functionBody('setState')).toContain('titleSaveStateNow()');
    const hg = functionBody('handleNewGame');
    expect(hg).toContain('titleSaveStateNow()');
    // 順序：**先推導、再決定**（確認框／開局都必須在推導之後）。只斷言
    // 「有呼叫」不夠——猜一個寫死的值、把呼叫留在後面的 .then 裡也會過；
    // 這一條讓「先決定才推導（或根本沒推導）」當場紅。
    expect(hg.indexOf('showNewGameConfirm()')).toBeGreaterThan(hg.indexOf('titleSaveStateNow()'));
    expect(hg.indexOf('startGame()')).toBeGreaterThan(hg.indexOf('titleSaveStateNow()'));
  });
});

// 修復波 review CR-2：C1 的「採用雲端」可能發生在**標題畫面**上（儲存並離開
// 的檢查點撞 409 → 對話框疊在標題上）。那時套用等同「開機套用過的雲端進度」
// → 必須補記號並重繪標題，否則「繼續遊戲」會用舊的本機 payload 蓋掉剛採用的
// 遠端進度（玩家選了採用雲端卻得到相反結果）。
describe('main.ts 接線（C1：標題上的「採用雲端」CR-2）', () => {
  it('take-cloud on the title marks the payload as boot-applied and re-renders the title', () => {
    const body = functionBody('resolveCloudConflict');
    expect(body).toContain("const onTitle = state === 'title' && !sessionStarted;");
    expect(body).toContain('cloudAppliedAtBoot = true');
    expect(body).toContain("setState('title')");
    // 標題上的套用不得就地跳提示（toast 會疊在標題畫面上、玩家進場後看不到）
    // ——flush 只在非標題的分支呼叫。
    expect(body).toContain('flushWorldgenNotice();');
  });
});

// ---- B3 Task 8 ／ Task 20：世界生成提示的接線 ------------------------------
// 時機**規則**（版本判準、同 session 一次、arm/flush 的分工）已抽到
// `world/worldgen-notice.ts` 的純函式，並以行為測試釘住（worldgen-notice.test.ts）
// ——原本這批字串掃描（9 個 assertion：哪個函式出現 push/arm/flush）依 Task 20
// 移除（審查 Minor 14：掃描對搬家、改名、換皮的迴歸無感）。這裡只留一行錨點：
// main.ts 的提示決策確實經過抽取後的純函式。
describe('main.ts 接線（B3 Task 8：worldgen 提示走抽取後的純函式）', () => {
  it('the notice decision routes through shouldArmNotice', () => {
    expect(mainSource).toContain('shouldArmNotice(');
  });
});

describe('main.ts 接線（B3 Task 9 Step 3：出生點不可在水裡）', () => {
  it('the spawn point checks the sea level before accepting the surface height', () => {
    const body = functionBody('spawnPoint');
    // 精確比對那個判斷式：只檢查「有沒有提到 SEA_LEVEL」會被死碼（`if (false)`）
    // 骗過 → 這裡釘的是**比較式本身**。
    expect(body).toContain('h0 <= SEA_LEVEL');
    expect(body).toContain('surfaceHeight(0.5, 0.5, settings.seed)');
  });

  it('the dry-column search stays inside the synchronously generated (0,0) chunk', () => {
    // 搜尋範圍硬性限制在 (0,0) 區塊（0..15）→ 出生點不會被移到「尚未生成」的
    // 區塊（那會讓玩家掉進虛空）。
    const order = functionBody('spawnColumnOrder');
    expect(order).toContain('CHUNK_SIZE - 1');
    const search = functionBody('findDrySpawnColumn');
    expect(search).toContain('SEA_LEVEL');
    expect(search).toContain('spawnColumnOrder');
  });

  it('a fully flooded chunk falls back to the original formula and warns', () => {
    const body = functionBody('spawnPoint');
    expect(body).toContain('findDrySpawnColumn');
    expect(body).toContain('console.warn');
  });
});

describe('main.ts 接線（B3 Task 9 Step 4：放置目標指向被點擊格本身）', () => {
  it('the placement target is world-aware (the hit cell is read from the world)', () => {
    const body = functionBody('tryPlaceBlock');
    expect(body).toContain('world.getBlock(');
    expect(body).toContain('resolvePlacementTarget(');
    // 舊接線是「命中格 ＋ 法線」→ 目標恆為面鄰格，cross 的放行不可達。
    expect(body).not.toMatch(/\bplaceTarget\(/);
  });

  it('overwriting vegetation spawns no drop (the plant is replaced, not harvested)', () => {
    const body = functionBody('tryPlaceBlock');
    expect(body).not.toContain('spawnBlockDrop');
    expect(body).not.toContain('dropItemFor');
  });

  it('the player-overlap rule is still applied to the resolved target', () => {
    const body = functionBody('tryPlaceBlock');
    // B6 Task 6：閘門換成統一的 canPlaceBlockAt（火把略過 AABB、其餘方塊在
    // canPlaceBlockAt 內部沿用 canPlaceAt 的同一套重疊檢查——非弱化，規則搬家）。
    expect(body).toContain('canPlaceBlockAt(world, t.x, t.y, t.z, player.position, placeId)');
  });
});

describe('main.ts 接線（B6 Task 6：火把的放置閘門與支撐掉落）', () => {
  it('placement routes through the unified gate (torches included)', () => {
    // 原本唯一呼叫點：tryPlaceBlock 的放行一律走 canPlaceBlockAt（含火把）。
    // B16 Task 7：水桶倒水的目標格走**同一套**放置閘門
    // （`tryEmptyBucket` 內的 `canPlaceBlockAt(..., BLOCK.WATER)`——不能把水
    // 倒進玩家站的格子）→ 1 → 2；兩處都沒有私設的放行規則。
    expect(countOf('canPlaceBlockAt(')).toBe(2);
  });

  it('the break branch pops unsupported torches after the block is removed', () => {
    const playing = playingBranchBody();
    const setAt = playing.indexOf('world.setBlock(hit.x, hit.y, hit.z, BLOCK.AIR)');
    const popAt = playing.indexOf('popUnsupportedTorches(world, hit.x, hit.y, hit.z)');
    expect(setAt).toBeGreaterThan(-1);
    expect(popAt).toBeGreaterThan(setAt); // 先移除方塊，再檢查依附其上的火把
    expect(countOf('popUnsupportedTorches(')).toBe(1); // 全檔唯一呼叫點
  });

  it('each popped torch becomes a drop through the shared spawn path', () => {
    const playing = playingBranchBody();
    // 被收回的火把走與「挖掉方塊」同一條掉落路徑（生存掉自身、創造不掉）
    expect(playing).toContain('spawnBlockDrop(drops, currentMode, BLOCK.TORCH');
  });
});

describe('main.ts 接線（B2 Task 11：cross 的支撐掉落）', () => {
  it('the break branch pops unsupported crosses after the block is removed', () => {
    const playing = playingBranchBody();
    const setAt = playing.indexOf('world.setBlock(hit.x, hit.y, hit.z, BLOCK.AIR)');
    const popAt = playing.indexOf('popUnsupportedCrosses(world, hit.x, hit.y, hit.z)');
    expect(setAt).toBeGreaterThan(-1);
    expect(popAt).toBeGreaterThan(setAt); // 先移除方塊，再檢查長在它上面的植被
    expect(countOf('popUnsupportedCrosses(')).toBe(1); // 全檔唯一呼叫點
  });

  it('each popped cross becomes a drop through the shared spawn path', () => {
    const playing = playingBranchBody();
    // 掉落要用**挖除前**讀到的 cross id（上面那一格）——收走後格子已是 AIR。
    expect(playing).toContain('world.getBlock(hit.x, hit.y + 1, hit.z)');
    expect(playing).toContain('spawnBlockDrop(drops, currentMode, aboveId');
  });
});

// ---- B5 接線：疾跑取消原因進 HUD ------------------------------------------
// 純 UI 元件（ui/hud-hint.ts）有自己的行為測試；這裡只釘**接線**——
// 「什麼時候顯示」與「用哪個角度」的規則住在 main.ts（jsdom 進不來）。
describe('main.ts 接線（B5：疾跑取消原因進 HUD）', () => {
  it('the HUD hint instance is mounted once', () => {
    expect(countOf('createHudHint(uiRoot)')).toBe(1);
  });

  it('a hint appears only when an ACTIVE sprint was cancelled', () => {
    const playing = playingBranchBody();
    const wasActive = playing.indexOf('const sprintWasActive = sprintState.active;');
    const update = playing.indexOf('sprintState = updateSprint(');
    expect(wasActive).toBeGreaterThan(-1);
    expect(update).toBeGreaterThan(wasActive); // 先記住「上一幀在疾跑」，再更新
    // 站著按 Shift 也有 lastCancel === 'sneaking'（狀態機每幀都算）→ 必須用
    // 「上一幀真的在疾跑」擋掉，否則每個潛行/停步都會跳提示。
    expect(playing).toContain(
      "if (sprintWasActive && cancelReason !== null && cancelReason !== 'no-forward')",
    );
    // 撞牆角度用餵進狀態機的那個值（上一幀 stepPlayer 的實測夾角）。
    expect(playing).toContain('hudHint.show(sprintCancelHint(cancelReason, lastWallAngleDeg))');
  });

  it('session boundaries hide the hint and reset its throttle', () => {
    const reset = functionBody('resetSprintAndFov');
    expect(reset).toContain('hudHint.hide()');
    // dispose() 會永久拆掉元素——這個函式每次換場次／死亡／回標題都跑，
    // 用了 dispose 之後就再也不會有提示。
    expect(reset).not.toContain('hudHint.dispose()');
  });
});

// ---- A8 接線：編輯卡頓分幀（單塊重算＋就緒優先的網格） ----------------------
// 量測在 lighting-perf.test.ts（真路徑 < 33 ms）；這裡釘住 main.ts 的接線
// 不被改回「一項＝整個 3×3 群組」或「只看隊頭的 mesh」。
describe('main.ts 接線（A8：單塊光照分幀）', () => {
  it('the light budget is one chunk per frame and relights a SINGLE chunk', () => {
    const body = functionBody('processQueues');
    expect(body).toContain('const budgetLight = 1;');
    expect(body).toContain('computeChunkLightOnly(world, cx, cz)');
    // 群組版不得回到幀內佇列（那正是 52.6 ms 卡頓的來源）；開局同步點亮
    // （spawnPoint）用群組版是刻意的、不在 processQueues 裡。
    expect(body).not.toContain('computeChunkLight(world');
  });

  it('the mesh pass picks the first LIGHT-READY entry, not just the queue head', () => {
    const body = functionBody('processQueues');
    expect(body).toContain('pendingMesh.findIndex(');
    expect(body).toContain('!c.lightDirty && neighborsReady(cx, cz)');
    expect(body).toContain('if (readyAt === -1) break;');
  });
});

// ---- B4 Task 15 接線：worker 逾時與分幀退路 ----------------------------------
// 行為在 worker-client.test.ts（逾時拒絕＋降級、messageerror、逐幀排空）；
// 這裡釘住 main.ts 的三條接線不被拆掉。
describe('main.ts 接線（B4 Task 15：worker 逾時與分幀退路）', () => {
  it('the fallback is drained inside processQueues, two chunks per frame', () => {
    // 降級後每個請求都由主迴圈的 drainFallback 逐幀 settle（不再同步生成）。
    expect(functionBody('processQueues')).toContain('terrain.drainFallback(2)');
  });

  it('both construction sites attach the one-time degrade callback', () => {
    // 建構點：boot 一次、applyCloudData 重建一次 → 兩處都要接回呼（否則雲端
    // 換世界後的降級沒有提示）。
    expect(countOf('new TerrainWorkerClient(')).toBe(2);
    expect(countOf('terrain.onDegrade = onTerrainDegrade')).toBe(2);
    // 回呼內容＝一次性 toast（不新增 UI 元件）。
    expect(mainSource).toContain('世界生成已切換至備援模式');
  });
});

describe('main.ts 接線（B3 Task 9 Step 3：危險傷害與生物群系取樣）', () => {
  it('the hazard step runs inside the playing branch, exactly once per frame', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('stepHazards(');
    // import 那行是 `stepHazards,`（沒有括號）→ 呼叫點應該只有一個。
    expect(countOf('stepHazards(')).toBe(1);
  });

  it('a world reset and a new game both clear the hazard timers', () => {
    expect(functionBody('resetWorld')).toContain('hazardState = createHazardState()');
    expect(functionBody('startGame')).toContain('hazardState = createHazardState()');
  });

  it('the biome sample and the fog tint live in the playing branch', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('biomeAt(');
    expect(playing).toContain('applyBiomeTint(');
  });
});

// ---- B4 Task 4 審查 I-2：生物死亡 → 掉落（單一路徑，不看死因）-------------
describe('main.ts 接線（B4 Task 4 I-2：任何死因都會掉落）', () => {
  it('the shared death→drop helper is the only place the drop table is used', () => {
    const body = functionBody('spawnMobDeathDrops');
    expect(body).toContain('dropsForDeaths('); // 掉落表在 mob-drops.ts（單一真值）
    expect(body).toContain('spawnDrop('); // 這裡只負責把它變成地上的掉落物
    // 掉落表**不在 main.ts 裡被重複呼叫**（否則兩條死因路徑會各擲一次骰子）
    expect(countOf('rollMobDrops(')).toBe(0);
  });

  it('both the melee kill and the death-removal path use the shared helper', () => {
    // 近戰支（當場擊殺）→ 共用函式
    expect(countOf('spawnMobDeathDrops(dead)')).toBe(1);
    // 死亡移除支（**任何其他死因**：箭、白天燃燒…）→ 同一個共用函式。
    // B10 審查 I2：死者**分成兩組**結算——玩家箭擊殺、其他死因（燃燒）。
    expect(countOf('spawnMobDeathDrops(playerDead)')).toBe(1);
    expect(countOf('spawnMobDeathDrops(otherDead, { killedByPlayer: false })')).toBe(1);
    // 定義 + 三個呼叫端（沒有第三條私藏的掉落路徑）
    expect(countOf('spawnMobDeathDrops(')).toBe(4);
  });

  it('the death-removal path drops the loot before the corpse leaves the world', () => {
    // 死亡移除的那一段（本體：過濾死亡／超距的生物）必須**先**算掉落再移除
    const playing = playingBranchBody();
    const at = playing.indexOf('spawnMobDeathDrops(playerDead)');
    const filterAt = playing.indexOf('!isDead(m)');
    expect(at).toBeGreaterThan(-1);
    expect(filterAt).toBeGreaterThan(-1);
    expect(at).toBeLessThan(filterAt);
  });
});

// ---- B4 Task 5：白天燃燒接線＋生怪光照閘門 -------------------------------
describe('main.ts 接線（B4 Task 5：白天燃燒＋生怪光照閘門）', () => {
  it('the mob step keeps applying the attack events before the sun-burn step', () => {
    // **事件不可省略**：只取 `stepped.mobs` 會把 `stepped.events` 整包丟掉 →
    // 殭屍近戰／骷髏射箭失效、怪物不再攻擊玩家（Task 5 的主要接線風險）。
    const playing = playingBranchBody();
    const eventsAt = playing.indexOf('applyMobEvent(ev)');
    const burnAt = playing.indexOf('stepSunBurn(');
    expect(eventsAt).toBeGreaterThan(-1);
    expect(burnAt).toBeGreaterThan(-1);
    expect(eventsAt).toBeLessThan(burnAt); // 事件先套用，再算白天燃燒
    expect(countOf('stepSunBurn(')).toBe(1); // 每幀只算一次
  });

  it('the sun-burn context carries daylight, solidity, water and dt', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('isDaylight(clock.t)'); // 只有白天會著火
    // B16：水判定改走 `isWaterBlock`（水源＋流動水／水柱都算水）——原釘子比對的
    // `BLOCK.WATER` 只認水源；`isWaterAt` 本體落在 playing 分支（sunCtx 的上游）。
    expect(playing).toContain('isWaterBlock('); // 站在水裡（含流動水）不著火
    // 第二針鎖 `isWaterAt` 的完整本體：playing 分支另有釣魚的 `isWaterBlock(`，
    // 只靠前一針的話，日曬這份壞掉（退回水源-only）也不會紅（mutation 實測）。
    expect(playing).toContain('isWaterBlock(world.getBlock(x, y, z))');
    expect(playing).toContain('stepSunBurn(m, sunCtx)');
  });

  it('the spawn tick gates on the per-block light rules (the old clock light is gone)', () => {
    const body = functionBody('spawnTick');
    // B6 Task 7：候選格落地後查**真的 per-block 光照**（`lighting.spawnLightAt`）；
    // B4 的 `clockLight` 時鐘近似已刪除。
    expect(body).toContain('lightAt: (x, y, z) => spawnLightAt(world, x, y, z, clock.t)');
    expect(body).not.toContain('clockLight');
    expect(countOf('clockLight')).toBe(0);
    expect(body).not.toContain('isNight');
    expect(countOf('isNight:')).toBe(0);
  });
});

// ---- B4 Task 9 接線：進食＝按住右鍵 1.6 秒（脈衝即吃的舊路徑已刪除）-------
// 這批把「右鍵脈衝即吃」整段刪掉、換成每幀的 `eatTick` 路徑 —— 屬於**結構性
// 改變** → 用釘子守住（「舊路徑回來了」＝ 右鍵點一下就吃掉東西）。
describe('main.ts 接線（B4 Task 9：按住右鍵 1.6 秒才吃）', () => {
  it('the eating path runs through the per-frame eatTick', () => {
    const playing = playingBranchBody();
    // 進食的規則本體是 `player/eat.ts` 的 `eatTick()`（純邏輯）→ 每幀推進。
    expect(playing).toContain('eatTick(');
    expect(countOf('eatTick(')).toBe(1); // 全檔只有這一條進食路徑
    // `held` 帶的是 B2（0.5.0）擁有的 `input.state.placeHeld`（右鍵「還按著」）
    // —— 不是單擊脈衝 `state.place`。
    expect(playing).toContain('held: input.state.placeHeld');
    // 營養值來自食物值表（`foodFor`）→ 不寫死蘋果的 4／2.4。
    expect(playing).toContain('foodFor(eatItem)');
  });

  it('the old right-click pulse eating path is gone', () => {
    // 舊路徑：右鍵**脈衝**（`wantPlace`）→ 立刻 `eatFromSlot` → 套用寫死的
    // 蘋果營養值（`APPLE_FOOD`／`APPLE_SAT`）→ 成就事件寫死 `item: 'apple'`。
    // **整段刪除**後：扣物品的呼叫只剩新路徑那一處。
    expect(countOf('eatFromSlot(')).toBe(1);
    // 右鍵脈衝分支裡不得再有扣物品的呼叫（＝舊路徑回來了就會紅）。
    const pulse = blockAfter('if (wantPlace) {');
    expect(pulse).not.toContain('eatFromSlot(');
    // 脈衝分支只負責「進入進食模式」（歸零進度），不吃東西。
    expect(pulse).toContain('eatProgress.reset()');
    // 舊的寫死營養值 / 寫死 'apple' 的成就事件都不在了。
    expect(mainSource).not.toContain('APPLE_FOOD');
    expect(mainSource).not.toContain('APPLE_SAT');
    expect(mainSource).not.toContain("item: 'apple'");
  });

  it('leaving the playing state hides the eat progress bar', () => {
    // 進度條的 DOM 節點平常是靠 playing 分支裡**每幀**的 `hide()` 收掉的 →
    // 離開 playing（暫停／死亡／標題）後那個分支不再跑 → 必須在 `setState`
    // 裡收掉，否則畫面上會留著一條不會再動的進度條。
    const body = functionBody('setState');
    const leaving = body.indexOf("state === 'playing' && next !== 'playing'");
    const hide = body.indexOf('eatProgressUi.hide()');
    expect(leaving).toBeGreaterThan(-1);
    expect(hide).toBeGreaterThan(leaving); // 在「離開 playing」的那個分支裡
    expect(hide).toBeLessThan(body.indexOf('state = next;')); // 且在狀態換掉之前
  });
});

// ---- A5 接線：被動生物只在白天生成 -----------------------------------------
// 純邏輯層（`world/passive-mobs.ts`）的時間閘門是**注入**的（那裡不 import
// 時鐘）→ 「main.ts 有沒有把時鐘接上」只能由這支接線釘子守住。少了它，閘門
// 恆為 undefined → 整個白天規則消失（夜間照樣生成）。
describe('main.ts 接線（A5：被動生物只在白天生成）', () => {
  it('the passive spawn ctx injects the clock daylight gate', () => {
    const body = playingBranchBody();
    expect(body).toContain('trySpawnPassiveGroup(');
    expect(body).toContain('isDaylight: () => isDaylight(clock.t)');
  });
});

// ---- B4 Task 10 接線：被動生物跨存檔（附加欄位 `passiveMobs`）---------------
// 這批把「被動生物每場重來」改成「被動生物跟著存檔走」→ 屬於**行為改變** →
// 用釘子守住（「接線被拆掉」＝ 存／讀之間生物會無聲消失）。
//
// **釘子分兩層（AST 層）**：
// - **結構層**：確實呼叫 `restorePassiveMobs(`；確實把它**指派回** `passiveMobs`。
// - **語意層**：存檔時傳的是**當前場上的名單**（不是空陣列、不是別名）；被指派
//   的那個識別字，必須就是渲染器與打擊路徑讀的那一個。
// （只用字串比對的釘子會**假綠**：把存檔改成傳 `passiveMobs: []`、或把還原結果
//   丟掉不指派回去，字串釘子都照樣綠。）
describe('main.ts 接線（B4 Task 10：被動生物跨存檔）', () => {
  it('the save path stores the LIVE roster (not an empty array)', () => {
    // `collectSavePayload({...})` 的 `passiveMobs` 屬性值必須是**模組級的
    // `passiveMobs` 變數本身**（短名屬性）→ 傳 `[]`（空陣列）或傳別的別名都紅。
    const call = findObjectLiteralCall('sessionSavePayload', 'collectSavePayload');
    expect(call).not.toBeNull();
    if (!call) throw new Error('sessionSavePayload 沒有呼叫 collectSavePayload');
    const value = propertyValue(call.arguments[0] as ts.ObjectLiteralExpression, 'passiveMobs');
    expect(value).not.toBeNull();
    if (!value) throw new Error('collectSavePayload 沒有 passiveMobs 屬性');
    expect(ts.isIdentifier(value)).toBe(true);
    expect(ts.isIdentifier(value) ? value.text : '').toBe('passiveMobs');
    // 明確擋掉「空陣列」這個退化（型別上它會是 ArrayLiteralExpression）。
    expect(ts.isArrayLiteralExpression(value)).toBe(false);
  });

  // （Task 20：`saveCloudNow` → `buildCloudData({ passiveMobs })` 的 AST 掃描已
  // 移除——payload 內容本身由 `core/cloud-save.test.ts` 的行為測試釘住
  // （`built.passiveMobs` 來自來源、逐欄快照），雲端流程由 cloud-session 測試
  // 釘住；這裡不必再對 main.ts 比對識別字。）

  it('the continue path assigns the restored roster back to the live variable', () => {
    // **結構層**：確實呼叫 `restorePassiveMobs(`；**語意層**：結果**指派回**
    // 模組級的 `passiveMobs`（不是丟掉、不是指派到別的變數）。
    const call = findAssignmentCall('continueGame', 'passiveMobs', 'restorePassiveMobs');
    expect(call).not.toBeNull();
    if (!call) throw new Error('continueGame 沒有把還原結果指派回 passiveMobs');
    // 還原的輸入必須先過載入政策（同版本才逐筆正規化；跨地形版本回空陣列）。
    const arg = call.arguments[0];
    expect(ts.isCallExpression(arg)).toBe(true);
    if (arg && ts.isCallExpression(arg) && ts.isIdentifier(arg.expression)) {
      expect(arg.expression.text).toBe('passiveMobsForLoad');
    }
    // 還原必須發生在「清掉舊生物」之後（否則會被清掉）。
    const body = functionBody('continueGame');
    const clearAt = body.indexOf('resetSessionEntities()');
    const restoreAt = body.indexOf('restorePassiveMobs(');
    expect(clearAt).toBeGreaterThan(-1);
    expect(restoreAt).toBeGreaterThan(clearAt);
  });

  it('the cloud apply path assigns the restored roster back to the live variable', () => {
    const call = findAssignmentCall('applyCloudData', 'passiveMobs', 'restorePassiveMobs');
    expect(call).not.toBeNull();
    if (!call) throw new Error('applyCloudData 沒有把還原結果指派回 passiveMobs');
    const arg = call.arguments[0];
    expect(ts.isCallExpression(arg)).toBe(true);
    if (arg && ts.isCallExpression(arg) && ts.isIdentifier(arg.expression)) {
      expect(arg.expression.text).toBe('passiveMobsForLoad');
    }
    const body = functionBody('applyCloudData');
    const clearAt = body.indexOf('resetSessionEntities()');
    const restoreAt = body.indexOf('restorePassiveMobs(');
    expect(clearAt).toBeGreaterThan(-1);
    expect(restoreAt).toBeGreaterThan(clearAt);
  });

  it('the live roster variable is the one the game renders, steps and fights with', () => {
    // **語意閉環**：被指派回去的那個識別字，必須就是「渲染器吃的名單」「AI 步進
    // 吃的名單」「近戰打擊吃的名單」——否則「指派回 passiveMobs」只是字面上的。
    for (const callName of ['syncPassiveMobs', 'stepPassiveMobs', 'attackPassiveMob']) {
      const calls = findAllCalls(callName);
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) {
        const first = c.arguments[0];
        expect(ts.isIdentifier(first)).toBe(true);
        expect(first && ts.isIdentifier(first) ? first.text : '').toBe('passiveMobs');
      }
    }
  });

  it('`passiveMobs` is a single module-level roster (no local shadow)', () => {
    // 模組層級宣告存在 → 「指派回 module 級變數」才有意義。
    expect(moduleLevelVarNames()).toContain('passiveMobs');
    // 沒有任何函式裡的同名區域變數（否則指派回的可能是一個被遮蔽的局部變數）。
    expect(localVarNames()).not.toContain('passiveMobs');
  });

  it('a new game restores nothing (the roster starts empty)', () => {
    const body = functionBody('startGame');
    expect(body).not.toContain('restorePassiveMobs(');
    // 新遊戲走的是 resetWorld → resetSessionEntities（真的清空）。
    expect(functionBody('resetSessionEntities')).toContain('passiveMobs = []');
  });
});

// ---- B5 Task 7b 接線：跨地形版本載入不還原被動生物 -------------------------
// `worldgenVersion` 不同 → 地形已改、舊座標不可信 → 兩條載入路徑都必須經過
// `passiveMobsForLoad`（而不是直接 `normalizePassiveMobs`），且「版本是否改變」
// 必須來自**同一份 payload** 的 `worldgenVersion`（不能寫死 false／true）。
describe('main.ts 接線（B5 Task 7b：跨地形版本不還原被動生物）', () => {
  it('both load paths call passiveMobsForLoad exactly once (and nowhere else)', () => {
    expect(countOf('passiveMobsForLoad(')).toBe(2);
    expect(findAllCalls('passiveMobsForLoad')).toHaveLength(2);
    // 舊的「直接 normalize」接線已不存在（載入政策是唯一入口）。
    expect(countOf('normalizePassiveMobs(')).toBe(0);
  });

  it('each path feeds its own payload records and worldgen check into the policy', () => {
    const paths = [
      { fn: 'continueGame', payload: 'payload' },
      { fn: 'applyCloudData', payload: 'data' },
    ] as const;
    for (const { fn, payload } of paths) {
      const restore = findAssignmentCall(fn, 'passiveMobs', 'restorePassiveMobs');
      expect(restore).not.toBeNull();
      if (!restore) throw new Error(`${fn} 沒有把還原結果指派回 passiveMobs`);
      const load = restore.arguments[0];
      expect(load && ts.isCallExpression(load)).toBe(true);
      if (!load || !ts.isCallExpression(load)) throw new Error(`${fn} 沒有經過 passiveMobsForLoad`);
      expect(calleeName(load.expression)).toBe('passiveMobsForLoad');

      // 第一引數：該 payload 的 `passiveMobs` 屬性（不是別的來源、不是空陣列）。
      const raw = load.arguments[0];
      expect(raw && ts.isPropertyAccessExpression(raw)).toBe(true);
      if (raw && ts.isPropertyAccessExpression(raw)) {
        expect(raw.expression.getText(mainAst)).toBe(payload);
        expect(raw.name.text).toBe('passiveMobs');
      }

      // 第二引數：同一份 payload 的 `worldgenVersion` 丟進既有的版本判斷
      // （不能寫死 false → 那樣跨地形版本會照樣還原）。
      const changed = load.arguments[1];
      expect(changed && ts.isCallExpression(changed)).toBe(true);
      if (changed && ts.isCallExpression(changed)) {
        expect(calleeName(changed.expression)).toBe('needsWorldgenNotice');
        const version = changed.arguments[0];
        expect(version && ts.isPropertyAccessExpression(version)).toBe(true);
        if (version && ts.isPropertyAccessExpression(version)) {
          expect(version.expression.getText(mainAst)).toBe(payload);
          expect(version.name.text).toBe('worldgenVersion');
        }
      }
    }
  });

  it('needsWorldgenNotice still guards every load-side decision', () => {
    // 原本 4 處（armWorldgenNotice 排隊＋continueGame 的提示＋兩個載入端的還原
    // 政策）。Task 20 把 arm 的**決策**搬進 `world/worldgen-notice.ts`（該檔內用
    // needsWorldgenNotice → shouldArmNotice 的行為測試覆蓋 undefined／同版／舊版／
    // 新版的判準）→ main.ts 剩 3 處；四個決策點仍共用同一個版本判準。
    expect(countOf('needsWorldgenNotice(')).toBe(3);
  });
});

// ---- B6 Task 4 接線：每幀把天空比例餵給地形著色器（只改 uniform、不重網格）--
// Review Focus #4：日夜切換不得引發重網格風暴——太陽落下時地形只准即時變暗
// （uniform），不得重算光照、不得重建網格。
describe('main.ts 接線（B6 Task 4：每幀更新天空比例 uniform）', () => {
  it('the playing branch feeds skyLightScale(clock.t) into the chunk renderer every frame', () => {
    const playing = playingBranchBody();
    // 呼叫必須在 playing 分支的晝夜區塊內、吃的是**當幀**的 clock.t。
    // B15：再乘上天氣比例（雨天／雷雨讓地表變暗、閃光時提亮）。
    expect(playing).toContain(
      'chunkRenderer.setSkyScale(skyLightScale(clock.t) * weatherLightScale(weatherMode, weatherFlash))',
    );
    // 全檔唯一呼叫點（每幀一次；寫死數值或只在開局呼叫都會紅）。
    expect(countOf('setSkyScale(')).toBe(1);
    expect(countOf('skyLightScale(')).toBe(1);
  });
});

// ---- B4 分診⑧（B6 T8b）：音訊播放呼叫點釘子 -------------------------------
// B4 final review ⑧：進食音效借用放置 thud（`main.ts` 進食路徑裡唯一的
// `audio.play('place', 'grass', …)`）——當時沒有 facade 層的播放紀錄可斷言。
// 這批把「播放呼叫點」釘死：專屬進食音色是 B4 Task 11 的裁決延後項（未排程），
// 未來真的換音色時這條會紅，屆時同步改。
describe('main.ts 接線（B4 分診⑧：音訊播放呼叫點）', () => {
  it('the eating path still borrows the place thud (grass) until a dedicated eat sound lands', () => {
    expect(countOf("audio.play('place', 'grass'")).toBe(1);
  });

  it('all eight play call sites stay wired (place / step / break / dig / eat-thud / tool-break / farming / bucket)', () => {
    // 以實測釘死（place 方塊、腳步、破壞、挖掘、進食 thud、工具損壞、農業
    // 共用泥土聲共 7 處）——防止未來重構時**靜默刪掉**任何一條音效路徑。
    // B7 Task 5：新增工具損壞音（`damageHeldTool` 內的
    // `audio.play('tool_break', …)`）→ 5 → 6；B13 新增 `playFarmingSound`
    // （一個呼叫點、三種農業動作共用）→ 6 → 7；B16 Task 7 新增
    // `playBucketSound`（**一個**呼叫點、裝水與倒水共用）→ 7 → 8；
    // 這條釘的是「路徑被刪」，新增（本批）本來就會轉紅一次 → 已依實測同步。
    expect(countOf('audio.play(')).toBe(8);
  });
});

// ---- B7 最終修正波：耐久扣損呼叫點釘子 ---------------------------------------
// 音訊釘子釘了 `audio.play(` 的呼叫點數，但 `damageHeldTool(1)` 沒有對應的
// 計數 → 刪掉任何一處扣損接線（挖完方塊／敵對命中／被動命中）都不會被定位。
// 同一套 `countOf`（剔除註解後比對）→ 把接線「註解掉」也躲不過。
describe('main.ts 接線（B7：耐久扣損呼叫點）', () => {
  it('all nine damageHeldTool(1) call sites stay wired (dig / zombie-skeleton / creeper / spider / passive / bow / flint-and-steel / till / fishing catch)', () => {
    // 實測：敵對生物命中、苦力怕命中（B9）、蜘蛛命中（B9）、被動生物命中、
    // 挖完方塊、射箭（B10）、點燃 TNT（B11）各一處；`function damageHeldTool(`
    // 的定義不是呼叫點。
    // B7 當時是 3 處；B9 新增苦力怕／蜘蛛兩條攻擊分支 → 5；B10 新增弓 → 6；
    // B11 新增打火石點燃 → 7；B13 新增鋤地 → 8；B14 新增釣魚成功收線 → 9。
    expect(countOf('damageHeldTool(1)')).toBe(9);
  });
});

// ---- B13：農業接線（右鍵分流、成長 tick、耐久與消耗） ------------------------
describe('main.ts 接線（B13：農業）', () => {
  it('the farming action runs before generic placement on a hit', () => {
    const body = blockAfter('if (wantPlace) {');
    expect(body).toContain('tryFarmingAction(hit)');
    expect(body).toContain('if (!tryFarmingAction(hit)) tryPlaceBlock(hit)');
    expect(body.indexOf('tryFarmingAction(hit)')).toBeLessThan(body.indexOf('tryPlaceBlock(hit)'));
  });

  it('farming never preempts block use, bow or eating', () => {
    const body = blockAfter('if (wantPlace) {');
    const farmingAt = body.indexOf('tryFarmingAction(hit)');
    for (const marker of [
      'hitBlock === BLOCK.CRAFTING_TABLE',
      'hitBlock === BLOCK.FURNACE',
      'hitBlock === BLOCK.CHEST',
      'hitBlock === BLOCK.BED',
      'hitBlock === BLOCK.TNT',
      'heldIsBow()',
      'heldIsFood()',
    ]) {
      expect(body.indexOf(marker), `${marker} must run before farming`).toBeLessThan(farmingAt);
    }
  });

  it('the wheat growth tick runs once from the playing loop', () => {
    expect(countOf('growWheatBatch(')).toBe(1);
    const playing = playingBranchBody();
    expect(playing).toContain('WHEAT_GROWTH_INTERVAL_SEC');
    expect(playing).toContain('world.setBlock(u.x, u.y, u.z, u.to)');
  });

  it('the farming action owns one till durability and two one-item spends', () => {
    const body = functionBody('tryFarmingAction');
    expect(body).toContain('canTill(');
    expect(body).toContain('canPlantWheat(');
    expect(body).toContain('boneMealWheat(');
    expect(body.match(/spendFromSlot\(selected, 1\)/g) ?? []).toHaveLength(2);
    expect(body).toContain('damageHeldTool(1)');
    expect(functionBody('playFarmingSound')).toContain("audio.play('dig', 'dirt'");
  });

  it('planting refuses out-of-bounds above cells before spending the seed', () => {
    // 批末審查（I-1）：世界頂層（耕地疊到 y=255）的作物格超過世界高度——
    // getBlock 越界回空氣會讓 canPlantWheat 誤過，但 setBlock 必拒絕。
    // 守衛必須存在、且**在扣款之前**，否則種子先被扣掉卻寫不進世界。
    const body = functionBody('tryFarmingAction');
    const guardAt = body.indexOf('hit.y + 1 >= CHUNK_HEIGHT');
    const spendAt = body.indexOf('spendFromSlot(selected, 1)');
    expect(guardAt).toBeGreaterThan(-1);
    expect(spendAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(spendAt);
  });
});

// ---- B9 最終審查修復：組裝根的行為釘子 ---------------------------------------
// `src/main.ts` 是組裝根（沒有單元測試）→ 最終審查抓到的四個迴歸全部住在這裡。
// 每一條都對應一個**修復前會紅**的實際缺陷（不是為了釘而釘）：
describe('main.ts 接線（B9 審查修復：爆炸與近戰鏈）', () => {
  it('the exploding creeper is removed BEFORE runExplosion, and stale explode events are skipped', () => {
    const playing = playingBranchBody();
    const at = playing.indexOf('runExplosion(');
    expect(at).toBeGreaterThan(-1);
    // ① 引爆者先被移出清單（原版 discard → 不掉火藥、也不再有自己的屍體）。
    expect(playing.slice(0, at)).toContain('creepers.filter((c) => c.id !== ev.creeperId)');
    // ② 同一幀稍早的爆炸可能已經炸死牠（批次事件是一起算的）→ 不在清單就跳過，
    //    否則同一幀會多爆一次、多炸一批方塊（審查發現）。
    expect(playing.slice(0, at)).toContain('if (!creepers.some((c) => c.id === ev.creeperId)) continue;');
  });

  it('explosion kills never claim a player kill (spider eyes must not drop)', () => {
    // 四條被炸死的路徑（殭屍／骷髏、苦力怕、蜘蛛、被動生物）都傳 false；
    // 只有玩家近戰擊殺傳 true。註解已被剔除 → 這個數字是**呼叫點**數。
    // B10 審查 I2：死亡移除支的「其他死因」（白天燃燒）也傳 false → 5。
    const body = functionBody('runExplosion');
    expect(countOf('killedByPlayer: false')).toBe(5);
    expect(body).toContain('killedByPlayer: false');
  });

  it('explosion mob loot is survival-only (creative gets nothing, like every other death)', () => {
    const body = functionBody('runExplosion');
    expect(body).toContain("if (currentMode !== 'survival') return false;");
  });

  it('explosion destroys chest/furnace block entities through the shared spill path', () => {
    // 審查 Critical：爆炸只 setBlock(AIR) → 箱子內容無聲消失＋存檔留下孤兒實體
    // （之後放新箱子會把舊內容接回去）。修復後走與挖除同一條 spill。
    const body = functionBody('runExplosion');
    expect(body).toContain('spillBlockEntity(');
    expect(body).toContain('blockEntities.delete(key)');
  });

  it('one swing hits at most one mob: the B9 chain is the else of the zombie/skeleton branch', () => {
    const playing = playingBranchBody();
    // 殭屍／骷髏分支之後必須是 `} else {` 才輪到苦力怕（修復前：苦力怕那一段
    // 直接接在分支後面 → 命中殭屍時**同一揮擊也打苦力怕**，且沒命中殭屍時
    // 苦力怕／蜘蛛／被動生物全都打不到）。
    expect(playing).toMatch(
      /if \(atk\.hitId !== null\) \{[\s\S]*?\} else \{[\s\S]*?attackCreeper\(/,
    );
    // 四條攻擊查詢各自只有一個呼叫點（import 那幾行沒有括號 → 不會被算到）。
    expect(countOf('attackMob(')).toBe(1);
    expect(countOf('attackCreeper(')).toBe(1);
    expect(countOf('attackSpider(')).toBe(1);
    expect(countOf('attackPassiveMob(')).toBe(1);
  });

  it('the spawn tick uses the unified hostile allocator only', () => {
    const body = functionBody('spawnTick');
    expect(body).toContain('trySpawnHostile(');
    // B4 的舊分配器已被移除（B9 Task 7）；留著會變成兩條抽權重的路徑。
    expect(countOf('trySpawnMob(')).toBe(0);
    expect(countOf('chooseSpawnKind(')).toBe(0);
  });
});

// ---- B10：弓與玩家箭的接線 ---------------------------------------------------
describe('main.ts 接線（B10：弓與玩家箭）', () => {
  it('B10: the bow is wired through charge -> spawnPlayerArrow -> durability', () => {
    expect(countOf('spawnPlayerArrow(')).toBe(1);
    expect(countOf('bowShotFor(')).toBe(1);
    expect(countOf('damageHeldTool(1)')).toBe(9); // B7 的 5 處 ＋ 弓（B10）＋ 打火石（B11）＋ 鋤地（B13）＋ 釣魚收線（B14）
    expect(playingBranchBody()).toContain('heldIsBow()');
    expect(playingBranchBody()).toContain('viewmodel.setDraw(');
  });

  it('B10: player arrow hits are applied to all four mob families', () => {
    const body = functionBody('applyPlayerArrowHit');
    expect(body).toContain("case 'zombie'");
    expect(body).toContain("case 'creeper'");
    expect(body).toContain("case 'spider'");
    expect(body).toContain('damagePassiveMob(');
  });

  it('B10: arrow targets are built from all four families and passed to stepArrows', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('arrowTargets');
    expect(playing).toContain('stepArrows(arrows, dt, isSolidAt, player.position, arrowTargets)');
    expect(playing).toContain("kind: 'creeper'");
    expect(playing).toContain("kind: 'spider'");
  });

  it('B10: a landed player arrow drops a recoverable arrow item in survival only', () => {
    const playing = playingBranchBody();
    expect(playing).toContain("ev.type === 'arrow-landed'");
    expect(playing).toContain("spawnDrop(drops, 'arrow', 1, ev.pos)");
  });

  it('B10 審查 I2: the death sweep attributes arrow kills as player kills (bow only from player kills)', () => {
    // 箭殺 → 記進本幀的玩家擊殺集合（殭屍／骷髏）。
    expect(functionBody('applyPlayerArrowHit')).toContain('playerArrowKills.add(');
    const playing = playingBranchBody();
    // 死亡移除支把死者分開：玩家箭擊殺 → 可掉玩家擊殺限定掉落；其他死因（白天
    // 燃燒）→ 明確 `killedByPlayer: false`（否則日出的骷髏會噴弓——審查實證）。
    expect(playing).toContain('playerArrowKills.has(m.id)');
    expect(playing).toContain('spawnMobDeathDrops(playerDead)');
    expect(playing).toContain('spawnMobDeathDrops(otherDead, { killedByPlayer: false })');
    // 當幀集合用完即清（不會跨幀殘留）。
    expect(playing).toContain('playerArrowKills.clear()');
  });

  it('B10 審查 I3: releaseBow spawns the arrow BEFORE spending durability (the last arrow still fires)', () => {
    // 順序就是行為：先扣耐久的話，最後一發會在箭生成前把弓弄壞 → 箭不射。
    // indexOf 比較會釘住兩行的相對順序（對調兩行 → 這條轉紅）。
    const body = functionBody('releaseBow');
    const spawnAt = body.indexOf('spawnPlayerArrow(');
    const durAt = body.indexOf('damageHeldTool(1)');
    expect(spawnAt).toBeGreaterThan(-1);
    expect(durAt).toBeGreaterThan(-1);
    expect(spawnAt).toBeLessThan(durAt);
  });
});

// ---- B10 Task 8：床的接線、睡眠流程與重生 -----------------------------------
describe('main.ts 接線（B10：床與重生）', () => {
  it('B10: right-click on a bed uses it before food/placement', () => {
    const playing = playingBranchBody();
    const bed = playing.indexOf('hitBlock === BLOCK.BED');
    const food = playing.indexOf('heldIsFood()');
    expect(bed).toBeGreaterThan(-1);
    expect(food).toBeGreaterThan(bed); // 床先於進食
  });

  it('B10: sleeping has an exit: sleepT >= SLEEP_DURATION_SEC -> clock t=0 -> playing', () => {
    // 釘「sleeping 分支在**外層**迴圈」（tick clock 的那一個 if），不是內層的遊戲尾段：
    expect(mainSource).toContain("if (state === 'sleeping') {");
    expect(mainSource).toContain('sleepT += dt');
    expect(mainSource).toContain('sleepT >= SLEEP_DURATION_SEC');
    expect(mainSource).toContain("setState('sleeping')");
    expect(mainSource).toContain('clock = { ...clock, t: 0 }');
    expect(mainSource).toContain("setState('playing')");
  });

  it('B10: respawn uses the bed only while the bed still exists; title/new game keep world spawn', () => {
    expect(functionBody('respawnPoint')).toContain('BLOCK.BED');
    expect(functionBody('respawnPlayer')).toContain('respawnPoint()');
    expect(functionBody('handleRespawn')).toContain('respawnPlayer()');
    expect(functionBody('resetPlayerToSpawn')).not.toContain('bedSpawn');
  });

  it('B10 審查 I1: only a LOADED chunk is evidence the bed is gone (unloaded ≠ broken)', () => {
    // `getBlock` 對未載入的區塊回 AIR——直接拿它當「床沒了」的證據時，玩家離家
    // 超過載入距離死亡會失去床的重生。修復後：先查區塊在不在（`world.hasChunk`），
    // 未載入 → `'unloaded'`（信賴記錄）；已載入才敢說 `'placed'`／`'missing'`。
    const body = functionBody('respawnPoint');
    expect(body).toContain('world.hasChunk(');
    expect(body).toContain('respawnPointFor(');
    expect(body).toContain("'unloaded'");
    expect(body).toContain("'missing'");
  });

  it('B10: breaking or exploding a bed clears the spawn point', () => {
    expect(mainSource).toContain('clearBedSpawnAt(');
    expect(functionBody('runExplosion')).toContain('clearBedSpawnAt(');
  });
});

// ---- B11：TNT 與打火石的接線 -----------------------------------------------
describe('main.ts 接線（B11：TNT 與打火石）', () => {
  it('B11: right-click on TNT with flint and steel ignites before bow/food/placement', () => {
    const playing = playingBranchBody();
    const tnt = playing.indexOf('hitBlock === BLOCK.TNT');
    const bow = playing.indexOf('heldIsBow()');
    expect(tnt).toBeGreaterThan(-1);
    expect(bow).toBeGreaterThan(tnt); // TNT 先於弓（弓在手上時才看得到；順序不影響）
    expect(playing.slice(tnt, bow)).toContain('heldIsFlintAndSteel()');
    expect(playing.slice(tnt, bow)).toContain('tryIgniteTnt(');
  });

  it('B11: tryIgniteTnt verifies the block first, spawns the entity before spending durability', () => {
    const body = functionBody('tryIgniteTnt');
    // 已點燃（方塊已換成 AIR）→ 再點同一格是 no-op（不能重複扣耐久）。
    expect(body).toContain('world.getBlock(');
    expect(body).toContain('world.setBlock(');
    expect(body).toContain('createPrimedTnt(');
    expect(body).toContain('audio.playTntFuse(');
    // 順序＝行為：先建立引信實體（`createPrimedTnt`）再扣耐久；反過來會在
    // 「最後一次使用」把打火石弄壞前就失敗（與 B10 弓箭同一條釘法）。
    const spawnAt = body.indexOf('createPrimedTnt(');
    const durAt = body.indexOf('damageHeldTool(1)');
    expect(spawnAt).toBeGreaterThan(-1);
    expect(durAt).toBeGreaterThan(-1);
    expect(spawnAt).toBeLessThan(durAt);
  });

  it('B11: runExplosion is parameterised (creeper source vs tnt source with power 4 and 100% drops)', () => {
    const body = functionBody('runExplosion');
    expect(body).toContain("opts.source === 'tnt'"); // 死因分流
    expect(body).toContain('dropChance');
    // 連鎖引爆：爆炸波及的 TNT 會轉成引信實體（不是掉落物）。
    expect(body).toContain('primeTntChain(');
    const playing = playingBranchBody();
    expect(playing).toContain("source: 'creeper'");
    expect(playing).toContain("source: 'tnt'");
    expect(playing).toContain('power: TNT_EXPLOSION_POWER');
    expect(playing).toContain('dropChance: 1');
    expect(countOf('runExplosion(')).toBe(3); // 定義 + 苦力怕呼叫 + TNT 呼叫
    // 舊守門照舊：第一個 runExplosion( 之前仍有苦力怕的過濾（TNT 事件迴圈在後）。
    const at = playing.indexOf('runExplosion(');
    expect(playing.slice(0, at)).toContain('creepers.filter((c) => c.id !== ev.creeperId)');
  });

  it('B11: the tnt fuse is stepped every playing frame and explodes with the tnt source', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('stepPrimedTnts(');
    expect(playing).toContain('primedTnts = tntStep.tnts');
    expect(playing).toContain("source: 'tnt'");
    expect(playing).toContain('dropChance: 1');
  });

  it('B11: session boundaries clear primed tnt (no stray fuse in the next session)', () => {
    expect(functionBody('resetSessionEntities')).toContain('primedTnts = [];');
    expect(mainSource).toContain('createTntRenderer(');
    expect(mainSource).toContain('tntRenderer.syncTnts(');
  });

  it('B11: the debug hook exposes primed tnt states (fuse + position) for browser probes', () => {
    // 介面簽名與唯讀映射都要在（批末審查：只斷言 `tntStates` 字串太弱）。
    expect(mainSource).toContain(
      'tntStates: () => Array<{ id: number; x: number; y: number; z: number; fuse: number }>',
    );
    expect(mainSource).toContain(
      'primedTnts.map((t) => ({ id: t.id, x: t.pos.x, y: t.pos.y, z: t.pos.z, fuse: t.fuse }))',
    );
  });

  it('B11: explosion block drops are survival-only (creative never litters)', () => {
    // 與挖除／容器／生物掉落同一條「創造不灑」規則。批末審查：B9 起爆炸是
    // 唯一會在創造模式留下（撿不起的）地面掉落物的路徑——0.14.0 起一致。
    expect(functionBody('runExplosion')).toContain('resultDrops.length > 0 && currentMode');
  });

  it('B11: chained priming plays the fuse hiss for every newly primed tnt', () => {
    // 原版對任何被引爆的 TNT 都會播 `entity.tnt.primed`（點燃路徑已播）。
    const body = functionBody('runExplosion');
    expect(body).toContain('playTntFuse(');
    expect(body).toContain('tntAt.slice(0, primed.primedCount)');
  });

  it('B12: armor is applied to four damage paths but not fall/starve', () => {
    expect(countOf('applyArmorDamage(')).toBe(5); // 1 定義 + 4 呼叫
    expect(functionBody('applyMobEvent')).toContain('applyArmorDamage(ev.amount)');
    expect(functionBody('applySpiderDamage')).toContain('applyArmorDamage(ev.amount)');
    expect(functionBody('runExplosion')).toContain('applyArmorDamage(playerDmg)');
    expect(playingBranchBody()).toContain('applyArmorDamage(hazard.damage)');
    // 墜落與飢餓不得套盔甲（fall 只走 fallDamage，starve 在 tickVitals）。
    expect(functionBody('continueGame')).not.toContain('applyArmorDamage');
    expect(mainSource).toContain('fallDamage(fall.distance)');
    expect(mainSource).toContain('tickVitals(v, dt)');
  });

  it('B12: armor travels through both save paths and both restore paths', () => {
    expect(functionBody('sessionSavePayload')).toContain('armor');
    expect(functionBody('continueGame')).toContain('normalizeArmorSet(payload.player.armor)');
    expect(functionBody('applyCloudData')).toContain('normalizeArmorSet(data.armor)');
    expect(functionBody('saveCloudNow')).toContain('armor');
    expect(mainSource).toContain('playerModel.setArmor(armor)');
  });
});

// ---- B14：釣魚的接線（右鍵分流、每幀推進、發獎與渲染） ------------------------
describe('main.ts 接線（B14：釣魚）', () => {
  it('the rod branch is after block use / before bow / food / placement', () => {
    const body = blockAfter('if (wantPlace) {');
    const fishingAt = body.indexOf('heldIsFishingRod()');
    expect(fishingAt).toBeGreaterThan(-1);
    for (const marker of [
      'hitBlock === BLOCK.CRAFTING_TABLE',
      'hitBlock === BLOCK.FURNACE',
      'hitBlock === BLOCK.CHEST',
      'hitBlock === BLOCK.BED',
      'hitBlock === BLOCK.TNT',
    ]) {
      expect(body.indexOf(marker), `${marker} must run before the rod`).toBeLessThan(fishingAt);
    }
    expect(fishingAt).toBeLessThan(body.indexOf('heldIsBow()'));
    expect(fishingAt).toBeLessThan(body.indexOf('heldIsFood()'));
  });

  it('an active line reels before every block interaction, even with no hit', () => {
    const body = blockAfter('if (wantPlace) {');
    const reelAt = body.indexOf('tryReelFishing()');
    expect(reelAt).toBeGreaterThanOrEqual(0);
    expect(reelAt).toBeLessThan(body.indexOf('hitBlock === BLOCK.CRAFTING_TABLE'));
    expect(body).toContain('if (fishing)');
  });

  it('the cast ray is water-only within the fishing range', () => {
    const body = functionBody('tryCastFishing');
    expect(body).toContain('includeWater: true');
    expect(body).toContain('FISHING_CAST_RANGE');
    // B16：水判定改 `isWaterBlock`（水源＋流動水／水柱都算水；原釘子比對的
    // `BLOCK.WATER` 只認水源）——命中格不是水時仍必須直接 return。
    expect(body).toContain('isWaterBlock(');
    expect(body).toContain('beginFishing(');
    expect(body).toContain('rollFishingWait(');
  });

  it('the catch path gives the item, spawns overflow, and only then damages the rod', () => {
    const body = functionBody('tryReelFishing');
    const giveAt = body.indexOf('giveItem(');
    const overflowAt = body.indexOf('spawnDrop(');
    const durAt = body.indexOf('damageHeldTool(1)');
    expect(giveAt).toBeGreaterThanOrEqual(0);
    expect(overflowAt).toBeGreaterThan(giveAt);
    expect(durAt).toBeGreaterThan(overflowAt);
    expect(body).toContain('reelFishing(');
  });

  it('the playing loop steps the line once and cancels on slot / distance / water loss', () => {
    const playing = playingBranchBody();
    expect(countOf('stepFishing(')).toBe(1);
    expect(playing).toContain('selected !== fishing.slot');
    expect(playing).toContain('FISHING_CAST_RANGE');
    // B16：浮標的水面判定改走 `isWaterBlock`（水面換成 flow／fall 不算水消失）——
    // 原釘子比對的 `BLOCK.WATER` 只認水源；此針仍要求判定落在 playing 分支內。
    expect(playing).toContain('isWaterBlock(');
    // 第二針鎖 waterGone 本體：playing 分支另有日曬的 `isWaterBlock(`，只靠前一針
    // 的話，waterGone 壞掉（退回水源-only）也不會紅（mutation 實測）。
    expect(playing).toContain('waterGone = !isWaterBlock(');
    expect(playing).toContain('tryReelFishing');
  });

  it('the fishing line is rendered every frame and only while playing', () => {
    expect(countOf('fishingRenderer.sync(')).toBe(1);
    expect(mainSource).toContain("state === 'playing' && fishing");
    expect(mainSource).toContain('fishingRenderer.sync(');
  });

  it('leaving playing and resetting a session both drop the line', () => {
    const setStateBody = functionBody('setState');
    expect(setStateBody).toContain('fishing = null');
    expect(functionBody('resetSessionEntities')).toContain('fishing = null');
  });
});

// ---- B15：天氣接線（狀態機、天色、雨絲、音效、玩法效果、暫態重置） ----------
// 天氣的**規則本體**在純模組（`world/weather.ts`／`render/weather.ts`／
// `audio/index.ts`）；這批釘子只守「main 有沒有接上、接在哪裡、接幾次」。
// 天氣是**暫態**：不進存檔、不進雲端 → 每個場次入口都要重新建立。
describe('main.ts 接線（B15：天氣）', () => {
  it('the weather state machine is stepped once per playing frame', () => {
    const playing = playingBranchBody();
    expect(countOf('stepWeather(')).toBe(1);
    expect(playing).toContain('stepWeather(weather, dt)');
    expect(playing).toContain('weatherMode = weather.mode');
    expect(playing).toContain('weatherFlash = weatherTick.flash');
  });

  it('the weather tick runs after the clock tick and before the sky colours', () => {
    const playing = playingBranchBody();
    const clockAt = playing.indexOf('tickClock(clock, dt)');
    const weatherAt = playing.indexOf('stepWeather(weather, dt)');
    const skyAt = playing.indexOf('skyColors(clock.t)');
    expect(clockAt).toBeGreaterThan(-1);
    expect(weatherAt).toBeGreaterThan(clockAt); // 時鐘走完才推天氣
    expect(skyAt).toBeGreaterThan(weatherAt); // 天色要用當幀的天氣
  });

  it('a weather change swaps the soundscape and tells the player', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('if (weatherTick.changed)');
    expect(playing).toContain('audio.setWeather(weatherMode)');
    expect(playing).toContain('hudHint.show(weatherChangeText(weatherMode))');
    // 雷聲走專屬的 playThunder → 不新增 audio.play 呼叫點（既有 7 處不變）。
    // B16 Task 7：裝水／倒水新增 `playBucketSound`（一個呼叫點）→ 7 → 8。
    expect(playing).toContain('audio.playThunder({ volume: 0.9 })');
    expect(countOf('audio.play(')).toBe(8);
  });

  it('the sky colours carry the weather tint (both consumers, full statements)', () => {
    const playing = playingBranchBody();
    // 天穹吃**原始**天色的天氣色（保留既有色階）；霧／背景吃**群系色再吃**天氣
    // 色——`fog` 與 `sky` 兩個欄位都要經過 `applyBiomeTint`。逐句釘住：批末審查
    // 指出只數 `applyWeatherTint(` 的次數擋不住「拿掉 sky 的群系色」這類改動。
    expect(playing).toContain('const domeColors = applyWeatherTint(c, weatherMode, weatherFlash);');
    expect(playing).toContain('fog: applyBiomeTint(c.fog, biomeNow),');
    expect(playing).toContain('sky: applyBiomeTint(c.sky, biomeNow),');
    // 兩個消費者：光照／背景吃 `tinted`，天穹吃 `domeColors`（horizon 用天氣後的 sky）。
    expect(playing).toContain('gs.setDayNight(sunDir, tinted);');
    expect(playing).toContain('{ zenith: domeColors.zenith, horizon: domeColors.sky },');
    expect(countOf('applyWeatherTint(')).toBe(2);
  });

  it('the terrain sky scale is multiplied by the weather factor (one call site)', () => {
    const playing = playingBranchBody();
    expect(playing).toContain(
      'chunkRenderer.setSkyScale(skyLightScale(clock.t) * weatherLightScale(weatherMode, weatherFlash))',
    );
    expect(countOf('setSkyScale(')).toBe(1);
  });

  it('the rain renderer is created once and synced once per frame', () => {
    expect(countOf('createWeatherRenderer(')).toBe(1);
    expect(countOf('weatherRenderer.sync(')).toBe(1);
    // 雨絲只在遊戲中、且玩家曝露在天空下時可見（室內／水下整片隱藏）。
    expect(mainSource).toContain("visible: state === 'playing' && exposed");
    // 曝露判準走純邏輯 helper（Task 8 修正）：門檻是天空光 15（頭頂整柱無不透明
    // 方塊）——屋簷下是 14，≥8 的舊門檻會讓屋內照常下雨。
    expect(mainSource).toContain('const exposed = isSkyExposed(camLight, camInWater)');
    expect(mainSource).not.toContain('camLight.sky >= 8');
  });

  it('B16: rain exposure and underwater fog treat every water id as water', () => {
    // T5-1：相機在流動水／水柱裡時，雨絲與水下霧都必須走同一條 isWaterBlock 判定
    // （這兩個站點不在 playing 分支的 pin 範圍內，所以各自留一條錨點）。
    expect(mainSource).toMatch(/const camInWater = isWaterBlock\(/);
    expect(mainSource).toMatch(/gs\.setUnderwater\(\s*isWaterBlock\(/);
  });

  it('the gameplay hooks read the live weather', () => {
    const playing = playingBranchBody();
    // 農業（雨天視為濕潤）與白天燃燒（雨天不著火）各帶一份。
    expect(playing).toContain("raining: weatherMode !== 'clear'");
    expect(playing).toContain("isRaining: weatherMode !== 'clear'");
    // 全檔三處「現在是不是在下雨」的判斷：農業、燃燒、釣魚。
    expect(countOf("weatherMode !== 'clear'")).toBe(3);
    // 床：雷雨時白天也能睡。
    expect(functionBody('tryUseBed')).toContain("thunder: weatherMode === 'thunder'");
    // 釣魚：雨天等待縮短（×0.8）。
    expect(functionBody('tryCastFishing')).toContain(
      "rollFishingWait(Math.random, weatherMode !== 'clear')",
    );
  });

  it('the F3 overlay shows the weather', () => {
    expect(mainSource).toContain('weather: weatherMode');
  });

  it('the weather is transient: every session entry rebuilds it', () => {
    expect(functionBody('startGame')).toContain('resetWeather()');
    expect(functionBody('continueGame')).toContain('resetWeather()');
    expect(functionBody('applyCloudData')).toContain('resetWeather()');
    // 批末審查：`continueFromCloud` 是**第四個場次入口**（雲端接關的實際進場點，
    // 開機的 applyCloudData 只是把雲端進度先套進狀態）→ 也要重建天氣。
    expect(functionBody('continueFromCloud')).toContain('resetWeather()');
    // 天氣不進存檔（暫態）→ payload 裡不得出現天氣欄位。
    expect(functionBody('sessionSavePayload')).not.toContain('weather');
  });

  it('the debug hook exposes the weather for the acceptance probes', () => {
    expect(mainSource).toContain('weather: () => weatherMode');
    expect(mainSource).toContain('weatherRemaining: () => weather.remaining');
    expect(mainSource).toContain('weatherFlash: () => weatherFlash');
  });
});

// ---- B16 Task 6：流動水模擬的主迴圈接線 --------------------------------------
// 水的**規則本體**在純模組 `world/water.ts`（自己的行為測試覆蓋流動／退去／
// 未載入區塊）；`World.setFluid`／`setBlockChangeListener` 在 `world.test.ts`
// 釘住。這裡只釘**組裝根**：模擬有沒有接到世界、每幀推一次、場次邊界有沒有清
// 佇列並重排程、區塊生成後有沒有恢復水流。
//
// 兩層釘法（沿用本檔慣例）：
// - **字串層**：接線點還在（剔除註解 → 註解掉接線不能假綠）。
// - **AST 層**：adapter 的寫入必須走 `setFluid`（不重算光照、不召回呼）；
//   `water` 必須宣告在它讀的 `world` 之後（否則 module 層級就 TDZ 炸掉）。
describe('main.ts 接線（B16 流動水）', () => {
  it('the simulation is built on the world with setFluid and chunk loading', () => {
    expect(mainSource).toContain('new WaterSim({');
    expect(mainSource).toContain('getBlock: (x, y, z) => world.getBlock(x, y, z)');
    expect(mainSource).toContain('isLoaded: (x, z) => world.hasChunk(');
    // **語意層**：adapter 的寫入必須走 `setFluid`——`setBlock` 會標記光照重算
    // （水的每 0.25 秒一批各觸發八鄰）且會回召 listener（繞回自己）；兩者都
    // 不是水該走的路徑。`setFluid` 對未載入區塊 no-op（不建區塊）。
    const options = waterSimOptions();
    expect(options).not.toBeNull();
    if (!options) throw new Error('main.ts 裡沒有 new WaterSim({...})');
    const setter = arrowProperty(options, 'setBlock');
    expect(setter).not.toBeNull();
    if (!setter) throw new Error('WaterSim adapter 沒有 setBlock 箭頭屬性');
    const calls: Array<{ receiver: string; method: string }> = [];
    walkAst(setter, (n) => {
      if (!ts.isCallExpression(n)) return;
      if (!ts.isPropertyAccessExpression(n.expression)) return;
      const recv = n.expression.expression;
      calls.push({
        receiver: ts.isIdentifier(recv) ? recv.text : recv.getText(mainAst),
        method: n.expression.name.text,
      });
    });
    expect(calls).toContainEqual({ receiver: 'world', method: 'setFluid' });
    expect(calls.some((c) => c.method === 'setBlock')).toBe(false);
  });

  it('the simulation is declared after the world it reads', () => {
    // module 層級的 `const` 有 TDZ：宣告在 `world` 之前的話，模組載入當下的
    // 建構就會炸（而且 `setBlockChangeListener` 這行是立刻執行的）。
    const worldAt = mainSource.indexOf('const world = new World();');
    const waterAt = mainSource.indexOf('const water = new WaterSim({');
    expect(worldAt).toBeGreaterThan(-1);
    expect(waterAt).toBeGreaterThan(worldAt);
  });

  it('external block edits feed the simulation', () => {
    // 玩家／爆炸／存檔重套的 setBlock → 監聽器把「位元真的變了」的格子餵給
    // 模擬（同 id 重寫不通知由 world.test.ts 釘住）。允許換行 → 分段比對。
    expect(mainSource).toContain('world.setBlockChangeListener(');
    expect(mainSource).toContain('water.notifyBlockChanged(x, y, z)');
  });

  it('the simulation ticks once per playing frame before farming', () => {
    const playing = playingBranchBody();
    expect(playing).toContain('water.tick(dt)');
    expect(countOf('water.tick(')).toBe(1); // 全檔唯一呼叫點（每幀恰一次）
    const tickAt = playing.indexOf('water.tick(dt)');
    const farmAt = playing.indexOf('farmAcc += dt');
    const growAt = playing.indexOf('growWheatBatch');
    expect(tickAt).toBeGreaterThan(-1);
    expect(farmAt).toBeGreaterThan(-1);
    expect(growAt).toBeGreaterThan(-1);
    // 水先流（本幀的水位已定），農業才讀「耕地旁有沒有水」→ tick 必須在
    // 小麥成長之前（`tick` 自己累積 0.25 秒，不是每幀都真的處理批次）。
    expect(tickAt).toBeLessThan(farmAt);
    expect(tickAt).toBeLessThan(growAt);
  });

  it('chunk generation and the spawn chunk schedule from modified', () => {
    // worker 回應（區塊生成完成、reapply 之後）→ 用該區塊 ±1 的 modified 條目
    // 重排程：跨區塊邊界的水流要恢復，否則邊界水會停住。
    expect(functionBody('processQueues')).toContain(
      'water.scheduleFromModified(world.modified, { cx, cz })',
    );
    // 開局的 (0,0) 同步生成 → 同一套重排程。
    expect(functionBody('spawnPoint')).toContain(
      'water.scheduleFromModified(world.modified, { cx: 0, cz: 0 })',
    );
  });

  it('chunk generation and the spawn chunk also scan the water edges（B16 最終審查修正）', () => {
    // 生成的地形**不進** `modified` → 只靠 scheduleFromModified 看不到「生成時
    // 就開在海水旁的洞穴口」。兩個生成路徑（worker 回應、開局 (0,0)）都要補掃
    // 「海平面以下緊鄰水的空氣格」→ 洞穴口載入後水會灌進去。
    const gen = functionBody('processQueues');
    expect(gen).toContain('water.scheduleWaterEdges(cx, cz)');
    // 掃描排在 modified 重排程**之後**（先重套存檔編輯、再補掃生成邊界）。
    expect(gen.indexOf('water.scheduleFromModified(world.modified, { cx, cz })')).toBeLessThan(
      gen.indexOf('water.scheduleWaterEdges(cx, cz)'),
    );
    expect(functionBody('spawnPoint')).toContain('water.scheduleWaterEdges(0, 0)');
  });

  it('session boundaries reset or reschedule the queue', () => {
    // 新遊戲（resetWorld）／回到標題 → 上一場的水佇列不得留下來。
    expect(functionBody('resetWorld')).toContain('water.reset()');
    expect(functionBody('quitToTitle')).toContain('water.reset()');
    // 讀檔／雲端接關 → 先清舊佇列，再依 modified overlay 重排程。
    for (const fn of ['continueGame', 'continueFromCloud']) {
      const body = functionBody(fn);
      expect(body, `${fn} 必須重置水佇列`).toContain('water.reset()');
      expect(body, `${fn} 必須從 modified 重排程`).toContain('water.scheduleFromModified(');
      // **順序**也是行為：先 `reset` 才不會把上一場跑一半的批次帶進新場次
      // （`reset` 只是清佇列、不影響之後的重排程 → 順序反了也不會壞，但那是
      //  兩次呼叫的語意依賴 → 釘住「先清再排」）。
      expect(
        body.indexOf('water.reset()'),
        `${fn} 必須先重置水佇列、再從 modified 重排程`,
      ).toBeLessThan(body.indexOf('water.scheduleFromModified('));
    }
  });

  it('paused/dead/sleeping frames do not tick water', () => {
    // countOf === 1 ＋「那唯一的呼叫點在 playing 分支」→ 其他狀態（paused／
    // dead／sleeping／title／各種覆蓋層）不可能推進水。
    expect(countOf('water.tick(')).toBe(1);
    expect(playingBranchBody()).toContain('water.tick(dt)');
    // 睡覺分支在**外層**迴圈（世界凍結）→ 不得有水 tick。
    expect(blockAfter("if (state === 'sleeping') {")).not.toContain('water.tick(');
  });
});

// ---- B16 Task 7：水桶裝水／倒水的接線 ---------------------------------------
// 規則本體在純模組 `src/player/bucket.ts`（`canFillBucket`／`bucketAfterFill`／
// `bucketAfterEmpty`）；這裡只釘**組裝根**：右鍵分流的位置、射線選項、寫入世界
// 與音效呼叫點。
//
// **分流位置＝行為**：水桶分支必須排在「使用方塊」（工作台／熔爐／箱子／床／
// TNT）**之後**（那些方塊的使用優先），也要排在釣魚竿／弓／食物**之前**（手上
// 拿著桶時，右鍵是裝水／倒水，不是拋線／拉弓／進食）。
describe('main.ts 接線（B16 Task 7：水桶）', () => {
  it('the bucket helpers exist', () => {
    expect(mainSource).toContain('heldIsBucket()');
    expect(mainSource).toContain('heldIsWaterBucket()');
    expect(mainSource).toContain('tryFillBucket(');
    expect(mainSource).toContain('tryEmptyBucket(');
  });

  it('the bucket branches run after block use and before the rod/bow/food', () => {
    const body = blockAfter('if (wantPlace) {');
    const bucketAt = body.indexOf('heldIsBucket()');
    const waterBucketAt = body.indexOf('heldIsWaterBucket()');
    const rodAt = body.indexOf('heldIsFishingRod()');
    const tntAt = body.indexOf('hitBlock === BLOCK.TNT');
    expect(tntAt).toBeGreaterThan(-1);
    expect(bucketAt).toBeGreaterThan(tntAt); // TNT 點燃仍優先
    expect(waterBucketAt).toBeGreaterThan(tntAt);
    expect(bucketAt).toBeLessThan(rodAt); // 水桶先於釣魚竿
    expect(waterBucketAt).toBeLessThan(rodAt);
    expect(bucketAt).toBeLessThan(body.indexOf('heldIsBow()'));
    expect(bucketAt).toBeLessThan(body.indexOf('heldIsFood()'));
  });

  it('fill uses the water-inclusive ray and a source check', () => {
    const body = functionBody('tryFillBucket');
    // **水也必須能被射線命中**（一般挖掘／放置的射線照穿水看到水底）。
    expect(body).toContain('includeWater: true');
    // 規則本體在純模組（水源／最近命中才裝）。
    expect(body).toContain('canFillBucket(');
    // 裝走水源 → 那一格變成空氣（流動水會自己退下去）。
    expect(body).toContain('world.setBlock(');
    expect(body).toContain('BLOCK.AIR');
    // 裝完手上是水桶（不是「憑空加一個」）。
    expect(body).toContain('bucketAfterFill()');
    expect(body).toContain('inventory.setSlot(selected, bucketAfterFill())');
  });

  it('empty places a source and returns the empty bucket', () => {
    const body = functionBody('tryEmptyBucket');
    expect(body).toContain('BLOCK.WATER');
    expect(body).toContain('resolvePlacementTarget(');
    expect(body).toContain('canPlaceBlockAt(');
    expect(body).toContain('bucketAfterEmpty()');
    expect(body).toContain('inventory.setSlot(selected, bucketAfterEmpty())');
  });

  it('empty swaps the bucket only in survival (B16 最終審查修正：規格 §B16)', () => {
    // 規格 §B16：「生存模式消耗／替換物品，創造模式不消耗」→ `tryEmptyBucket`
    // 的互換必須被 `shouldConsumeBucket(currentMode)` **守衛**（創造倒水後
    // 水桶留在手上）；放水源這一步在守衛**之前**、兩種模式都會做。
    const body = functionBody('tryEmptyBucket');
    const guardMarker = 'if (shouldConsumeBucket(currentMode)) {';
    const guardAt = body.indexOf(guardMarker);
    expect(guardAt).toBeGreaterThan(-1);
    // 配對大括號 → 互換必須「真的在 guard 裡面」（不是只是排在後面）。
    let depth = 0;
    let guardEnd = -1;
    for (let i = guardAt + guardMarker.length - 1; i < body.length; i++) {
      if (body[i] === '{') depth++;
      else if (body[i] === '}') {
        depth--;
        if (depth === 0) {
          guardEnd = i;
          break;
        }
      }
    }
    expect(guardEnd).toBeGreaterThan(guardAt);
    const swapAt = body.indexOf('inventory.setSlot(selected, bucketAfterEmpty())');
    expect(swapAt).toBeGreaterThan(guardAt);
    expect(swapAt).toBeLessThan(guardEnd);
    // 放水源在 guard 之前 → 兩種模式都倒水（只是創造不換掉手上的桶）。
    const placeAt = body.indexOf('world.setBlock(t.x, t.y, t.z, BLOCK.WATER)');
    expect(placeAt).toBeGreaterThan(-1);
    expect(placeAt).toBeLessThan(guardAt);
  });

  it('fill keeps the unconditional swap (no mode guard)', () => {
    // 裝水是空桶 ↔ 水桶的**轉換**（不是消耗）→ 規格對裝水沒有模式差異，
    // `tryFillBucket` 維持無條件互換、**不得**出現 `shouldConsumeBucket`。
    const body = functionBody('tryFillBucket');
    expect(body).toContain('inventory.setSlot(selected, bucketAfterFill())');
    expect(body).not.toContain('shouldConsumeBucket');
  });

  it('bucket sounds keep one audio.play call site', () => {
    // 裝水與倒水共用**一個**音效呼叫點（`playBucketSound`）→ 全檔 7 → 8。
    expect(countOf('audio.play(')).toBe(8);
    expect(functionBody('playBucketSound')).toContain("audio.play('place', 'water'");
  });
});

// ---- B17：經驗主線接線（四種來源／球步進／HUD／音效／session） --------------
// 規則本體都在純模組（`core/experience.ts`／`world/xp-orbs.ts`／`world/xp-awards.ts`
// ＋各有行為測試）；這裡只釘**組裝根**：main.ts 有沒有把來源、球步進、HUD、
// 音效與 session 邊界接上、接在哪裡、接幾次。任何一條被拆掉都會紅。
describe('main.ts 接線（B17：經驗）', () => {
  it('the orb step and its renderer are wired exactly once', () => {
    // 步進只有 playing 分支一個呼叫點（import 那行沒有括號 → 不會被算到）；
    // 渲染尾巴也恰一次（暫停時 dt = 0 → 動畫凍結）。
    expect(countOf('stepXpOrbs(')).toBe(1);
    expect(countOf('xpOrbRenderer.syncOrbs(')).toBe(1);
    // 渲染尾巴緊接在掉落物的同步之後（同一個「每幀 reconcile」區段）。
    const syncAt = mainSource.indexOf('dropRenderer.syncDrops(');
    const orbSyncAt = mainSource.indexOf('xpOrbRenderer.syncOrbs(');
    expect(orbSyncAt).toBeGreaterThan(syncAt);
  });

  it('the orb step assigns the result back and credits collected xp through setExperience', () => {
    // **結果必須指派回驅動遊戲的變數**（`xpOrbs = orbStep.orbs`），且吸收到的
    // 點數走 `setExperience` 單一顯示路徑——兩者任一被拆掉都紅。
    const playing = playingBranchBody();
    const at = playing.indexOf('const orbStep = stepXpOrbs(');
    expect(at).toBeGreaterThan(-1);
    const after = playing.slice(at);
    expect(after).toContain('xpOrbs = orbStep.orbs');
    expect(after).toContain('setExperience(');
    // 吸收音在球步進之後、且全檔恰一個呼叫點（本地音——不需要 pos）。
    expect(after.indexOf('audio.playXpPickup(')).toBeGreaterThan(-1);
    expect(countOf('audio.playXpPickup(')).toBe(1);
    // 既有 8 個 `audio.play(` 呼叫點**不變**（撿取音走專屬 facade 方法）。
    expect(countOf('audio.play(')).toBe(8);
  });

  it('all seven awardXpAt call sites stay wired (mining / four death sources / furnace / fishing)', () => {
    // 1 個函式宣告 ＋ 7 個呼叫點：挖礦 1／三種死亡 helper 各 1（helper 內用
    // 迴圈逐隻呼叫同一個 `awardXpAt`）／被動生物箭殺 1／熔爐 1／釣魚 1。
    // 拆掉任何一個來源 → 數字變。
    expect(countOf('awardXpAt(')).toBe(8);
    // 三種死亡 helper 都以 `xpForMob` 給點（同一張點數表）。
    expect(functionBody('spawnMobDeathDrops')).toContain('awardXpAt(xpForMob(');
    expect(functionBody('spawnPassiveDeathDrops')).toContain('awardXpAt(xpForMob(');
    expect(functionBody('spawnB9DeathDrops')).toContain('awardXpAt(xpForMob(');
    // 挖礦／熔爐／釣魚各自用自己的點數來源。
    expect(playingBranchBody()).toContain('awardXpAt(xpForOre(id)');
    expect(functionBody('takeFurnaceOutput')).toContain('awardXpAt(xpPerSmelt() * out.count');
    expect(functionBody('tryReelFishing')).toContain('awardXpAt(xpForFishing(caught.category)');
  });

  it('a player-arrow kill of a passive mob awards xp at the damage site', () => {
    // 被動生物的每幀死亡過濾支傳 `false`（不發）→ 弓獵的點數只能在傷害當下發；
    // 拆掉這個呼叫點 → 雞／豬／羊／牛的箭殺會 0 經驗（本次修正的缺陷）。
    const body = functionBody('applyPlayerArrowHit');
    expect(body).toContain('awardXpAt(');
    expect(body).toContain('awardXpAt(xpForMob(next.kind)');
  });

  it('the mining award sits inside the canHarvest gate (survival harvestability)', () => {
    // spec §6：「手動挖破**且可收穫**（生存）」→ 經驗與掉落同一道 `canHarvest`
    // 閘門。只斷言 `awardXpAt(` 存在不夠（未閘門時也過）→ 斷言**閘門與發點
    // 相連的整段文字**：拿掉 `if (canHarvest(id, held)) {` 或把 award 移出閘門
    // → 這條轉紅。`held` 是破壞分支裡從 `slots[selected]` 讀到的同一把工具。
    expect(playingBranchBody()).toContain(
      'if (canHarvest(id, held)) {\n            awardXpAt(xpForOre(id)',
    );
  });

  it('explosion deaths never award xp (killedByPlayer plumbing)', () => {
    // 爆炸路徑的被動生物死亡過濾支明確傳 false（非玩家擊殺 → 不發）；
    // 敵對生物的死亡移除支（白天燃燒）也傳 false——既有 5 處 `killedByPlayer: false`。
    expect(playingBranchBody()).toContain('spawnPassiveDeathDrops(deadPassive, false)');
    expect(countOf('killedByPlayer: false')).toBe(5);
    // 三個 helper 的發點閘門：敵對＝`!== false`（undefined 視同玩家擊殺）、
    // 苦力怕／蜘蛛與被動＝真值判斷。
    expect(functionBody('spawnMobDeathDrops')).toContain('if (opts.killedByPlayer !== false)');
    expect(functionBody('spawnB9DeathDrops')).toContain('if (killedByPlayer)');
    expect(functionBody('spawnPassiveDeathDrops')).toContain('if (killedByPlayer)');
  });

  it('the orb roster is transient: resetSessionEntities clears it', () => {
    expect(functionBody('resetSessionEntities')).toContain('xpOrbs = [];');
  });

  it('startGame resets experience and honors the ?xp= override', () => {
    const body = functionBody('startGame');
    expect(body).toContain('xpOverride');
    expect(body).toContain('setExperience(');
    // 覆寫解析在模組層只做一次（與 `?weather=` 同一條慣例）。
    expect(mainSource).toContain('const xpOverride = parseXpOverride(');
  });

  it('the xp HUD is created once and shown only through setExperience', () => {
    expect(countOf('createXpHud(uiRoot)')).toBe(1);
    // 單一顯示路徑：`xpHud.set` 只出現在 `setExperience` 裡（模式切換／球吸收／
    // 新局都走它 → 創造隱藏不會有第二條寫入路徑漏掉）。
    expect(functionBody('setExperience')).toContain('xpHud.set(');
    const modeHandler = blockAfter("bus.on('mode-changed', ({ mode }) => {");
    expect(modeHandler).toContain('setExperience(experience)');
  });

  it('the F3 overlay carries the xp line from the live experience', () => {
    // main 組好整段字串（`L<等級> <xp>/<need>`）→ hud 只負責渲染。
    expect(mainSource).toContain('xp: `L${experience.level} ${experience.xp}/');
    expect(countOf('xpToNext(')).toBeGreaterThanOrEqual(1);
  });

  it('the debug hooks expose xpState and orbs (read-only)', () => {
    // 介面簽名與實作都要在（比照 B11 的 tntStates 釘法：只斷言欄位名太弱）。
    expect(mainSource).toContain('xpState: () => { level: number; xp: number; need: number }');
    expect(mainSource).toContain('orbs: () => number');
    expect(mainSource).toContain('orbs: () => xpOrbs.length');
  });

  // ---- B17 Task 7：經驗走本機＋雲端存檔＋兩條還原路徑 -----------------------
  it('the local save payload stores the LIVE experience as an identifier', () => {
    // `collectSavePayload({ player: { … xp } })` 的 `player.xp` 必須是**模組級的
    // `experience` 變數本身**（短名屬性）→ 傳 `{ level: 0, xp: 0 }` 字面值會紅
    //（存檔就不會反映玩家真實等級）。
    const call = findObjectLiteralCall('sessionSavePayload', 'collectSavePayload');
    expect(call).not.toBeNull();
    if (!call) throw new Error('sessionSavePayload 沒有呼叫 collectSavePayload');
    const player = propertyValue(call.arguments[0] as ts.ObjectLiteralExpression, 'player');
    expect(player).not.toBeNull();
    if (!player) throw new Error('collectSavePayload 沒有 player 屬性');
    expect(ts.isObjectLiteralExpression(player)).toBe(true);
    if (!ts.isObjectLiteralExpression(player)) return;
    const xp = propertyValue(player, 'xp');
    if (!xp) throw new Error('collectSavePayload 的 player 沒有 xp 屬性');
    expect(ts.isIdentifier(xp)).toBe(true);
    expect(ts.isIdentifier(xp) ? xp.text : '').toBe('experience');
  });

  it('both restore paths re-seed experience after the mode is restored', () => {
    // 兩條還原路徑都必須（a）以 `normalizeExperience(<payload 的 xp>)` 正規化、
    // （b）指派回 `experience`、（c）走 `setExperience`、（d）**排在 `currentMode
    // =` 指派之後**。`setExperience` 依當下模式決定 HUD 顯示／隱藏 → 先跑會用到
    // 還原前的舊模式：創造→生存把經驗條留在隱藏、生存→創造留在可見。
    const cases = [
      {
        fn: 'continueGame',
        normalize: 'normalizeExperience(payload.player.xp)',
        modeAssign: 'currentMode = payload.player.mode',
      },
      {
        fn: 'applyCloudData',
        normalize: 'normalizeExperience(data.xp)',
        modeAssign: 'currentMode = data.settings.mode',
      },
    ];
    for (const { fn, normalize, modeAssign } of cases) {
      const body = functionBody(fn);
      expect(body).toContain('experience =');
      expect(body).toContain(normalize);
      expect(body).toContain('setExperience(experience)');
      const modeAt = body.indexOf(modeAssign);
      const restoreAt = body.indexOf(normalize);
      const showAt = body.indexOf('setExperience(experience)');
      expect(modeAt, `${fn}: 找不到 currentMode 指派`).toBeGreaterThanOrEqual(0);
      expect(restoreAt, `${fn}: 找不到 normalizeExperience 還原`).toBeGreaterThanOrEqual(0);
      // 把還原區塊搬回模式指派之前（突變）→ 這兩行轉紅。
      expect(restoreAt).toBeGreaterThan(modeAt);
      expect(showAt).toBeGreaterThan(modeAt);
    }
  });

  it('the cloud checkpoint writes the LIVE experience', () => {
    const call = findObjectLiteralCall('saveCloudNow', 'buildCloudData');
    expect(call).not.toBeNull();
    if (!call) throw new Error('saveCloudNow 沒有呼叫 buildCloudData');
    const xp = propertyValue(call.arguments[0] as ts.ObjectLiteralExpression, 'xp');
    if (!xp) throw new Error('buildCloudData 的來源物件沒有 xp 屬性');
    expect(ts.isIdentifier(xp)).toBe(true);
    expect(ts.isIdentifier(xp) ? xp.text : '').toBe('experience');
  });
});

// ---- B17 Task 9：ItemStack.ench 貫穿所有堆疊路徑（接線釘子） ------------------
describe('main.ts 接線（B17 Task 9：附魔跟著堆疊走）', () => {
  it('giveStack exists and forwards dur AND ench to giveItem', () => {
    // 整疊搬運的單一入口：游標歸還、熔爐取物都走這裡——拆回三參數的
    // giveItem 呼叫會把附魔洗掉，這支釘子讓那種回退直接轉紅。
    expect(mainSource).toContain('function giveStack(');
    const body = functionBody('giveStack');
    expect(body).toContain('giveItem(stack.item, stack.count, stack.dur, stack.ench)');
  });

  it('dropAtPlayer drops the stack WITH its enchant', () => {
    const body = functionBody('dropAtPlayer');
    // session 邊界把放不下的附魔工具丟在腳邊：ench 必須跟著進 spawnDrop。
    expect(body).toContain('stack.ench');
    expect(body).toContain('spawnDrop(');
  });

  it('dropSelected throws the held stack WITH its enchant', () => {
    const body = functionBody('dropSelected');
    expect(body).toContain('ench: stack.ench');
    expect(body).toContain('dur: stack.dur');
  });

  it('giveItem takes the 4th ench parameter and forwards it to addItem', () => {
    // 簽名在 functionBody 之外（它只取大括號內的本體）→ 比對整份原始碼的標頭。
    expect(mainSource).toContain(
      'function giveItem(item: ItemId, count: number, dur?: number, ench?: Enchantment): number',
    );
    const body = functionBody('giveItem');
    expect(body).toContain('inventory.addItem(item, count, dur, ench)');
  });

  it('craftingParams.onGiveBack passes the enchant through to giveItem', () => {
    const body = functionBody('craftingParams');
    // 合成格交還：三引數簽名（item, dur, ench）→ giveItem 四參數呼叫。
    expect(body).toContain('onGiveBack: (item, dur, ench)');
    expect(body).toContain('giveItem(item, 1, dur, ench)');
  });

  it('the inventory cursor return path carries the enchant (giveStack + remainder)', () => {
    const body = functionBody('setState');
    // setState 的 inventory 分支包含 onReturnCursor（main 的背包面板參數）。
    expect(body).toContain('onReturnCursor: (stack) =>');
    expect(body).toContain('giveStack(stack)');
    // 放不下的餘量也要帶著附魔留在游標上（下次開面板再放下才不會洗掉）。
    expect(body).toContain('stack.ench !== undefined ? { ench: stack.ench } : {}');
  });

  it('the container cursor return path carries the enchant (giveStack + spread remainder)', () => {
    const body = functionBody('setState');
    // 兩個 onReturnCursor（背包面板＋容器面板）都走 giveStack 整疊搬運。
    expect(countOf('onReturnCursor: (stack) =>')).toBe(2);
    expect(countOf('giveStack(stack)')).toBe(2);
    // 容器面板的餘量走 spread 重建 → ench 原樣保留。
    expect(body).toContain('return overflow > 0 ? { ...stack, count: overflow } : null');
  });
});

// ---- B17 Task 10：五種附魔效果接線（近戰傷害走 meleeDamageFor） --------------
// 其餘四種效果住在純邏輯模組（interact/durability/armor 的行為測試）；
// 這裡只釘**組裝根**有沒有把近戰傷害換成吃 sharpness 的版本。
describe('main.ts 接線（B17 Task 10：近戰傷害吃 sharpness）', () => {
  it('the attack branch computes damage through meleeDamageFor(heldStack)', () => {
    const playing = playingBranchBody();
    const calcAt = playing.indexOf('const dmg = meleeDamageFor(heldStack);');
    expect(calcAt).toBeGreaterThan(-1);
    // 舊算法（只看物品 id）不得留在攻擊分支裡——它會讓 sharpness 無聲消失。
    expect(playing).not.toContain('toolDamage(');
    // 全檔也不再有舊呼叫（import 不含括號，所以這個計數只算呼叫點）。
    expect(countOf('toolDamage(')).toBe(0);
    // 算完再打：攻擊必須發生在這個計算之後（同一個攻擊區塊）。
    expect(playing.indexOf('attackMob(')).toBeGreaterThan(calcAt);
    expect(countOf('meleeDamageFor(')).toBe(1); // 全檔唯一傷害計算點
  });
});

// ---- B17 Task 12：附魔台面板與接線、兩個新進度 ------------------------------
describe('main.ts 接線（B17 Task 12：附魔台面板）', () => {
  it('the game state has an enchanting mode', () => {
    expect(mainSource).toMatch(/type GameState = [^;]*'enchanting'/);
  });

  it('every state transition closes the enchanting panel', () => {
    expect(functionBody('setState')).toContain('enchantUi.close()');
  });

  it('the right-click chain opens the table between bed use and held-item branches', () => {
    const pulse = blockAfter('if (wantPlace) {');
    const bed = pulse.indexOf('hitBlock === BLOCK.BED');
    const table = pulse.indexOf(
      "} else if (hit && hitBlock === BLOCK.ENCHANTING_TABLE) {",
    );
    const bucket = pulse.indexOf('heldIsBucket()');
    expect(bed).toBeGreaterThan(-1);
    expect(table).toBeGreaterThan(bed);
    expect(bucket).toBeGreaterThan(table);
    // Both modes may open it: the table branch carries no survival-only gate.
    const branch = pulse.slice(table, pulse.indexOf('hitBlock === BLOCK.TNT'));
    expect(branch).toContain('openEnchantingAt(hit.x, hit.y, hit.z)');
    expect(branch).not.toContain('currentMode ===');
  });

  it('the offer roll and panel open each have a single call site', () => {
    expect(countOf('openEnchantingAt(')).toBe(1);
    expect(countOf('enchantUi.open(')).toBe(1);
    expect(countOf('rollEnchantOffers(')).toBe(1);
  });

  it('openEnchantingAt enters the enchanting state and frees the pointer', () => {
    const body = constArrowBody('openEnchantingAt');
    // 右鍵分派只呼叫這個 helper → 它必須自己切狀態，否則 'enchanting' 分支
    // 永遠不跑（面板不開、世界不凍結）。
    expect(body).toContain("setState('enchanting')");
    expect(body).toContain('document.exitPointerLock?.()');
  });

  it("the 'enchanting' state branch renders the panel", () => {
    const branch = blockAfter("} else if (next === 'enchanting') {");
    // 少了這一行，setState 進 'enchanting' 卻不掛面板（只凍結世界）。
    expect(branch).toContain('renderEnchantPanel()');
  });

  it('renderEnchantPanel snapshots the offers and opened stack before opening', () => {
    const body = functionBody('renderEnchantPanel');
    const view = body.indexOf('const view = enchantView();');
    const offers = body.indexOf('enchantOffers = view.offers;');
    const opened = body.indexOf('enchantOpened = view.stack;');
    const open = body.indexOf('enchantUi.open(view);');
    expect(view).toBeGreaterThan(-1);
    expect(offers).toBeGreaterThan(view);
    expect(opened).toBeGreaterThan(view);
    // onChoose 的身分檢查與選項重驗都讀這兩個 snapshot → 必須在 open 之前寫好；
    // 先開面板再寫，畫面上一瞬間的 onChoose 會看到上一輪的殘留狀態。
    expect(open).toBeGreaterThan(offers);
    expect(open).toBeGreaterThan(opened);
  });

  it('onChoose rejects a stack that was swapped under the open panel', () => {
    const body = functionBody('onChoose');
    // 面板開著時玩家仍可能換手持格 → 舊 offer 不能套到新堆疊上。
    expect(body).toContain('stack !== enchantOpened');
  });

  it('onChoose gates the survival spend and rejects a no-op spendLevels', () => {
    const body = functionBody('onChoose');
    // 創造 free（cost 0）完全不碰經驗；只有生存才驗等級／扣等級。
    expect(body).toContain("const free = currentMode === 'creative';");
    expect(body).toContain('const cost = free ? 0 : offer.cost;');
    expect(body).toContain("if (currentMode === 'survival' && experience.level < cost) return;");
    // 同一參考＝沒扣到等級 → 絕不可免費附魔（守門必須在 setExperience 之前）。
    const spend = body.indexOf('spendLevels(experience, cost)');
    const guard = body.indexOf('if (spent === experience) return;');
    const commit = body.indexOf('setExperience(spent);');
    expect(spend).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(spend);
    expect(commit).toBeGreaterThan(guard);
  });

  it('the panel view explains why nothing can be enchanted', () => {
    const body = functionBody('enchantView');
    expect(body).toContain('手持物品才能附魔');
    expect(body).toContain('此物品不能附魔');
    expect(body).toContain('已達附魔上限');
    expect(body).toContain("currentMode === 'creative'");
  });

  it('onChoose spends levels, applies the enchant and unlocks the advancement', () => {
    const body = functionBody('onChoose');
    const spend = body.indexOf('spendLevels(');
    const apply = body.indexOf('applyEnchant(');
    const adv = body.indexOf("applyAdvancement({ type: 'enchanted'");
    expect(spend).toBeGreaterThan(-1); // survival spend path
    expect(apply).toBeGreaterThan(spend);
    expect(adv).toBeGreaterThan(apply);
    // The owner re-validates stale options and unaffordable levels.
    expect(body).toContain('compatibleEnchantments(');
    expect(body).toContain('experience.level < cost');
    expect(body).toContain('offer.enchant.level !== current.level + 1');
  });

  it('only a level INCREASE fires the level advancement', () => {
    const body = functionBody('setExperience');
    const compare = body.indexOf('next.level > experience.level');
    const assign = body.indexOf('experience = next;');
    const fire = body.indexOf("applyAdvancement({ type: 'level'");
    expect(compare).toBeGreaterThan(-1);
    expect(assign).toBeGreaterThan(compare); // compare BEFORE the assignment
    expect(fire).toBeGreaterThan(assign); // assign first, then fire
    expect(body).toContain('if (levelGained)');
  });

  it('the debug hook exposes a copied enchant snapshot', () => {
    expect(mainSource).toContain('enchants: () => Enchantment | null;');
    expect(mainSource).toContain('enchants: () => {');
    expect(mainSource).toContain('return enchant ? { ...enchant } : null;');
  });
});

// ---- B18：地牢箱開箱／掉落／進度接線 ----------------------------------------
describe('main.ts 接線（B18：地牢箱）', () => {
  it('the dungeon chest is opened through the shared chest panel and converted to a normal chest', () => {
    const body = functionBody('openChestAt');
    expect(body).toContain('dungeonChestForOpen(existing, x, y, z');
    expect(body).toContain('dungeonChestLoot(');
    expect(body).toContain('world.setBlock(x, y, z, BLOCK.CHEST)');
    expect(body).toContain('blockEntities.set(key, chest)');
    expect(body).toContain("applyAdvancement({ type: 'dungeon-loot'");
  });
  it('right-click and break/explosion paths include DUNGEON_CHEST', () => {
    expect(blockAfter('if (wantPlace) {')).toContain('hitBlock === BLOCK.DUNGEON_CHEST');
    expect(functionBody('runExplosion')).toContain('BLOCK.DUNGEON_CHEST');
    expect(playingBranchBody()).toContain('id === BLOCK.DUNGEON_CHEST');
  });
});

describe('main.ts 接線（B18：生怪磚）', () => {
  it('spawners are scanned and stepped from the playing loop', () => {
    expect(countOf('spawnersTick(dt)')).toBe(1);
    const scan = functionBody('scanSpawners');
    expect(scan).toContain('BLOCK.MONSTER_SPAWNER');
    expect(scan).toContain('createSpawnerState(');
    const tick = functionBody('spawnersTick');
    expect(tick).toContain('stepSpawner(');
    expect(tick).toContain('spawnLightAt(');
    expect(tick).toContain('mobs-changed');
  });
  it('a session reset clears the spawner registry', () => {
    expect(functionBody('resetSessionEntities')).toContain('spawners.clear()');
  });
  it('the debug hook exposes read-only block/spawner state', () => {
    expect(mainSource).toContain('blockAt: (x, y, z)');
    expect(mainSource).toContain('spawnerStates: ()');
  });
});

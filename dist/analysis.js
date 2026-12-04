// .build/analysis/common-analysis.js
import { StateEffect, StateField } from "@codemirror/state";
var structKinds = /* @__PURE__ */ new Set(["function", "class", "branch", "branch2", "loop", "loop2", "exception"]);
var declMuts = /* @__PURE__ */ new Set(["mutable", "immutable", "unknown"]);
var declScopes = /* @__PURE__ */ new Set(["function", "lexical", "member", "parameter", "unknown"]);
var syntaxKinds = /* @__PURE__ */ new Set([
  "comment",
  "keyword",
  "operator",
  "type",
  "class-definition",
  "function",
  "function-definition",
  "field-definition",
  "property-definition",
  "destructuring-shorthand",
  "variable",
  "literal",
  "invalid",
  "definition",
  "property",
  "local-variable",
  "local-reference",
  "variable-reference"
]);
var refRoles = /* @__PURE__ */ new Set(["definition", "reference"]);
function referencesFromSyntax(syntax) {
  const ref = /* @__PURE__ */ new Map();
  for (const { from, to, kind } of syntax) {
    const role = kind === "definition" ? "definition" : ["local-reference", "variable-reference"].includes(kind) ? "reference" : null;
    if (!role) continue;
    const key = `${role}:${from}:${to}`;
    const scope = kind === "local-reference" ? "local" : "unknown";
    const pref = ref.get(key);
    if (!pref || scope === "local") ref.set(key, { from, to, role, scope });
  }
  return [...ref.values()];
}
function createCommonAnalysis(data) {
  if (!data || !Number.isInteger(data.version) || data.version < 0 || !Number.isInteger(data.sourceLength) || data.sourceLength < 0 || typeof data.complete !== "boolean") {
    throw new TypeError("Invalid common analysis metadata");
  }
  const sts = copyRanges(data.structures, data.sourceLength, "structure", (item) => {
    if (!structKinds.has(item.kind)) {
      throw new TypeError("Invalid structure kind");
    }
    const bras = item.branches ?? [];
    if (!Array.isArray(bras) || bras.some((position) => !Number.isInteger(position) || position < item.from || position > item.to)) {
      throw new RangeError("Invalid structure branches");
    }
    return { kind: item.kind, branches: Object.freeze(bras.slice()) };
  });
  const decls = copyRanges(data.declarations, data.sourceLength, "declaration", (item) => {
    if (item.kind !== "variable" || !declMuts.has(item.mutability) || !declScopes.has(item.scope)) {
      throw new TypeError("Invalid declaration classification");
    }
    return { kind: item.kind, mutability: item.mutability, scope: item.scope };
  });
  const syntax = copyRanges(data.syntax, data.sourceLength, "syntax", (item) => {
    if (!syntaxKinds.has(item.kind)) {
      throw new TypeError("Invalid syntax kind");
    }
    return { kind: item.kind };
  });
  const refs = copyRanges(data.references, data.sourceLength, "reference", (item) => {
    if (!refRoles.has(item.role) || !["local", "unknown"].includes(item.scope)) {
      throw new TypeError("Invalid reference classification");
    }
    return { role: item.role, scope: item.scope };
  });
  const sects = copyPositions(data.sections, data.sourceLength);
  for (const rs of [sts, decls, syntax, refs, sects]) {
    for (const r of rs) {
      Object.freeze(r);
    }
    Object.freeze(rs);
  }
  return Object.freeze({
    version: data.version,
    sourceLength: data.sourceLength,
    complete: data.complete,
    syntaxComplete: data.syntaxComplete !== false,
    stale: data.stale === true,
    structures: sts,
    declarations: decls,
    syntax,
    references: refs,
    sections: sects
  });
}
function copyRanges(items, srcLen, label, copyClassification) {
  if (!Array.isArray(items)) {
    throw new TypeError(`Common analysis ${label}s must be an array`);
  }
  return items.map((item) => {
    if (!item || !Number.isInteger(item.from) || !Number.isInteger(item.to) || item.from < 0 || item.from >= item.to || item.to > srcLen) {
      throw new RangeError(`Invalid common analysis ${label} range`);
    }
    return { from: item.from, to: item.to, ...copyClassification(item) };
  });
}
function copyPositions(items, srcLen) {
  if (!Array.isArray(items)) {
    throw new TypeError("Common analysis sections must be an array");
  }
  let prev = -1;
  return items.map((item) => {
    if (!item || item.kind !== "function" || !Number.isInteger(item.from) || item.from < 0 || item.from >= srcLen || item.from < prev) {
      throw new RangeError("Invalid common analysis section");
    }
    prev = item.from;
    return { kind: item.kind, from: item.from };
  });
}
var setCommonAnalysis = StateEffect.define();
var commonAnalysisState = StateField.define({
  create: () => null,
  update(val, trans) {
    if (trans.isUserEvent("load")) val = null;
    else if (trans.docChanged && val) val = mapAnalysis(val, trans);
    for (const e of trans.effects) {
      if (!e.is(setCommonAnalysis)) continue;
      if (e.value === null) {
        val = null;
        continue;
      }
      const next = createCommonAnalysis(e.value);
      if (next.sourceLength !== trans.newDoc.length) {
        throw new RangeError("Common analysis does not match the document length");
      }
      if (val && (next.version < val.version || val.stale && next.version <= val.version)) {
        continue;
      }
      val = val ? reuseStructureRanges(val, next) : next;
    }
    return val;
  }
});
function reuseStructureRanges(prev, next) {
  const sameRanges = (before, after, sameDetails) => before.length === after.length && before.every((item, i) => {
    const other = after[i];
    return item.from === other.from && item.to === other.to && item.kind === other.kind && sameDetails(item, other);
  });
  const sts = sameRanges(prev.structures, next.structures, (a, b) => a.branches.length === b.branches.length && a.branches.every((offset, i) => offset === b.branches[i])) ? prev.structures : next.structures;
  const decls = sameRanges(prev.declarations, next.declarations, (a, b) => a.mutability === b.mutability && a.scope === b.scope) ? prev.declarations : next.declarations;
  if (sts === next.structures && decls === next.declarations) return next;
  return Object.freeze({ ...next, structures: sts, declarations: decls });
}
function mapAnalysis(analysis, trans) {
  const changes = [];
  trans.changes.iterChangedRanges((from, to) => {
    changes.push({ from, to });
  });
  const mapRange = (range, retainOnEdit) => {
    const affected = changes.some(({ from: from2, to: to2 }) => retainOnEdit ? from2 <= range.from && to2 >= range.to : from2 === to2 ? from2 >= range.from && from2 <= range.to : from2 < range.to && to2 > range.from);
    if (affected) return null;
    const from = trans.changes.mapPos(range.from, 1);
    const to = trans.changes.mapPos(range.to, -1);
    return from < to ? { ...range, from, to } : null;
  };
  const mapRanges = (ranges, retainOnEdit = false) => ranges.map((range) => mapRange(range, retainOnEdit)).filter(Boolean);
  const sts = mapRanges(analysis.structures, true).map((item) => ({
    ...item,
    branches: item.branches.map((position) => trans.changes.mapPos(position, 1)).filter((position) => position >= item.from && position <= item.to)
  }));
  const decls = mapRanges(analysis.declarations, true);
  const syntax = mapRanges(analysis.syntax);
  const refs = mapRanges(analysis.references);
  const sects = analysis.sections.filter((item) => !changes.some(({ from, to }) => from <= item.from && to > item.from)).map((item) => ({
    ...item,
    from: trans.changes.mapPos(item.from, 1)
  })).filter((item) => item.from < trans.newDoc.length);
  return createCommonAnalysis({
    ...analysis,
    sourceLength: trans.newDoc.length,
    stale: true,
    structures: sts,
    declarations: decls,
    syntax,
    references: refs,
    sections: sects
  });
}
export {
  commonAnalysisState,
  createCommonAnalysis,
  referencesFromSyntax,
  setCommonAnalysis
};

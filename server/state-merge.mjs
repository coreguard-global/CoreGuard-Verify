// CoreGuard Pi Verify — three-way merge for the shared state document.
//
// Active-active Postgres keeps the mutable ledger in one row. Every instance
// holds its own copy and writes with a revision compare-and-swap. When the
// swap loses (another instance wrote first), re-sending this instance's whole
// copy would erase whatever the winner wrote — a fresh payment intent, an
// approval, an installment. That was the live "authorization intent not
// found" → "Payment Expired" failure.
//
// mergeState(base, ours, theirs) folds the winner's document into ours IN
// PLACE instead:
//   base   — the document both sides last agreed on (what this instance last
//            saw in the database)
//   ours   — this instance's live state (mutated in place, identity kept so
//            handlers holding a record keep writing to the stored record)
//   theirs — the fresh document from the database
// Rule per value: only one side changed it → that side's value; both changed
// it → descend (objects by key, arrays by record identity); a true scalar
// conflict keeps the local write, because the local request already acted on
// it. Nothing a sibling added is ever dropped.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined ? 'u' : JSON.stringify(v));
const same = (a, b) => a === b || str(a) === str(b);

// Record identity inside arrays. A field qualifies only when every record on
// every side carries it and it is unique within each array.
const ID_FIELDS = ['id', 'receiptId', 'key', 'code', 'seq'];

function identityOf(arrays) {
  const all = [];
  for (const a of arrays) for (const x of a) all.push(x);
  if (all.length && all.every(isObj)) {
    for (const field of ID_FIELDS) {
      const typed = all.every((x) => typeof x[field] === 'string' || typeof x[field] === 'number');
      if (!typed) continue;
      const unique = arrays.every((a) => new Set(a.map((x) => String(x[field]))).size === a.length);
      if (unique) return (x) => `${field}:${x[field]}`;
    }
  }
  // No stable id: a record is identified by its content (append-only logs,
  // plain string lists). An edit then reads as "old removed, new added".
  return (x) => str(x);
}

function mergeArray(base, ours, theirs) {
  const key = identityOf([base, ours, theirs]);
  const baseMap = new Map(base.map((x) => [key(x), x]));
  const oursMap = new Map(ours.map((x) => [key(x), x]));
  const theirsKeys = new Set(theirs.map(key));

  const middle = [];
  for (const t of theirs) {
    const k = key(t);
    if (oursMap.has(k)) {
      middle.push(merge3(baseMap.get(k), oursMap.get(k), t));
    } else if (!baseMap.has(k)) {
      middle.push(t); // the sibling added it
    } else if (!same(t, baseMap.get(k))) {
      middle.push(t); // we removed it, but the sibling changed it: keep the change
    } // else: we removed it and the sibling did not touch it → stays removed
  }

  // Our records the sibling does not have: new ones are kept, ones the
  // sibling removed stay removed unless we changed them meanwhile.
  const firstShared = ours.findIndex((x) => theirsKeys.has(key(x)));
  const front = [];
  const back = [];
  ours.forEach((o, index) => {
    const k = key(o);
    if (theirsKeys.has(k)) return;
    if (baseMap.has(k) && same(o, baseMap.get(k))) return;
    (firstShared !== -1 && index < firstShared ? front : back).push(o);
  });

  ours.length = 0;
  for (const x of front) ours.push(x);
  for (const x of middle) ours.push(x);
  for (const x of back) ours.push(x);
}

function mergeObject(base, ours, theirs) {
  const keys = new Set([...Object.keys(ours), ...Object.keys(theirs)]);
  for (const k of keys) {
    const inOurs = Object.prototype.hasOwnProperty.call(ours, k);
    const inTheirs = Object.prototype.hasOwnProperty.call(theirs, k);
    const inBase = Object.prototype.hasOwnProperty.call(base, k);
    if (inOurs && inTheirs) {
      ours[k] = merge3(base[k], ours[k], theirs[k]);
    } else if (inTheirs) {
      // Missing here: we deleted it (keep the deletion unless the sibling
      // changed it) or the sibling added it.
      if (!inBase || !same(theirs[k], base[k])) ours[k] = theirs[k];
    } else if (inBase && same(ours[k], base[k])) {
      delete ours[k]; // the sibling deleted it and we never touched it
    }
  }
}

function merge3(base, ours, theirs) {
  if (same(ours, theirs)) return ours;
  if (same(theirs, base)) return ours; // only we changed it
  if (isObj(ours) && isObj(theirs)) {
    mergeObject(isObj(base) ? base : {}, ours, theirs);
    return ours;
  }
  if (Array.isArray(ours) && Array.isArray(theirs)) {
    mergeArray(Array.isArray(base) ? base : [], ours, theirs);
    return ours;
  }
  // Scalar or shape conflict: the local write wins when there is one.
  return same(ours, base) ? theirs : ours;
}

/** Fold `theirs` into `ours` in place; returns `ours`. */
export function mergeState(base, ours, theirs) {
  if (!isObj(ours) || !isObj(theirs)) return theirs;
  mergeObject(isObj(base) ? base : {}, ours, theirs);
  return ours;
}

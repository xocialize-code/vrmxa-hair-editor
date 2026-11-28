// The undo list: each step is a named snapshot of the whole document, as V1 does it ("Undo / redo (scene snapshots)",
// Stylized HairMesh Creator 1.0.3 by catarackta), with the step's name shown on the Undo and Redo buttons as the
// studio shows them. Documents are small (anchors and settings), so a snapshot is a JSON string.
export const MAX_STEPS = 200;

export function createHistory(doc, { max = MAX_STEPS } = {}) {
  let past = []; // [{ name, snap }] — the states before each step
  let future = [];
  let present = JSON.stringify(doc);
  return {
    /** Record that `doc` changed, under `name`. Nothing is recorded when it didn't. */
    commit(doc, name) {
      const snap = JSON.stringify(doc);
      if (snap === present) return false;
      past.push({ name, snap: present });
      if (past.length > max) past.shift();
      present = snap;
      future = [];
      return true;
    },
    /** The document before the last step, or null. */
    undo() {
      const s = past.pop();
      if (!s) return null;
      future.push({ name: s.name, snap: present });
      present = s.snap;
      return JSON.parse(present);
    },
    redo() {
      const s = future.pop();
      if (!s) return null;
      past.push({ name: s.name, snap: present });
      present = s.snap;
      return JSON.parse(present);
    },
    /** Start over from `doc` (a document opened). */
    reset(doc) { past = []; future = []; present = JSON.stringify(doc); },
    get undoName() { return past.length ? past[past.length - 1].name : null; },
    get redoName() { return future.length ? future[future.length - 1].name : null; },
    get size() { return past.length; },
  };
}

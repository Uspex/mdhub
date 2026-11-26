// Editor choice: CodeMirror if its libraries are installed and loaded; otherwise a plain text field.
// Both provide the same: createEditor(text, hooks) → { el, value, reset, focus, shown, cmd, caretInfo, setMarks? }.
export async function loadEditor() {
  if (document.querySelector('script[type="importmap"]')) {
    try { return await import('./editor-cm.js'); } catch (e) { console.error('CodeMirror failed to load, using the plain text field:', e); }
  }
  return import('./editor-plain.js');
}

// Выбор редактора: CodeMirror, если его библиотеки установлены и загрузились; иначе простое поле текста.
// Оба дают одно и то же: createEditor(text, hooks) → { el, value, reset, focus, shown, cmd, caretInfo, setMarks? }.
export async function loadEditor() {
  if (document.querySelector('script[type="importmap"]')) {
    try { return await import('./editor-cm.js'); } catch (e) { console.error('CodeMirror не загрузился, беру простое поле:', e); }
  }
  return import('./editor-plain.js');
}

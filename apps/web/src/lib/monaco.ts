import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';

// Bundle Monaco locally (no CDN): the platform must work without internet access.
self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === 'json') return new jsonWorker();
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    return new editorWorker();
  },
};

// Uploaded projects import packages the editor cannot resolve; only show syntax errors.
monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
monaco.languages.typescript.typescriptDefaults.setCompilerOptions({
  target: monaco.languages.typescript.ScriptTarget.ES2020,
  module: monaco.languages.typescript.ModuleKind.ESNext,
  allowJs: true,
  jsx: monaco.languages.typescript.JsxEmit.React,
});

loader.config({ monaco });

export function languageFor(path: string) {
  if (/\.(ts|tsx|mts|cts)$/.test(path)) return 'typescript';
  if (/\.(js|jsx|mjs|cjs)$/.test(path)) return 'javascript';
  if (/\.json$/.test(path)) return 'json';
  if (/\.(md|markdown)$/.test(path)) return 'markdown';
  if (/\.(ya?ml)$/.test(path)) return 'yaml';
  if (/\.(csv|txt|env)$/.test(path)) return 'plaintext';
  return 'plaintext';
}

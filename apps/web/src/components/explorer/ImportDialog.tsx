import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileArchive, Upload } from 'lucide-react';
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import type { Repository } from '@/lib/types';

interface ImportResult {
  repositoryId: string;
  revision: number;
  changed: number;
  files: string[];
  testFiles: string[];
  skipped: string[];
  warnings: string[];
  discovery: string;
}

/** Upload single spec files or a ZIP of a Playwright project. Code is stored, never executed here; discovery runs in the sandbox. */
export function ImportDialog({ open, onOpenChange, projectId, repository, folder }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; repository: Repository | null; folder?: string }) {
  const qc = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState(folder ?? '');
  const [newRepo, setNewRepo] = useState('');
  const [replace, setReplace] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const isZip = files.length === 1 && /\.zip$/i.test(files[0]!.name);

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      for (const f of files) fd.append('files', f, f.name);
      if (newRepo.trim()) fd.append('repositoryName', newRepo.trim());
      else if (repository) fd.append('repositoryId', repository.id);
      if (target.trim()) fd.append('folder', target.trim());
      if (replace) fd.append('replace', 'true');
      return api.post<ImportResult>(`/projects/${projectId}/playwright/import`, fd);
    },
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ['repositories', projectId] });
      qc.invalidateQueries({ queryKey: ['tree', r.repositoryId] });
      toast.success(`Imported ${r.files.length} file(s)`, { description: r.changed ? `Revision ${r.revision} · test discovery queued` : 'No changes' });
    },
    onError: (e) => toast.error('Import failed', { description: e instanceof ApiError ? e.message : String(e) }),
  });

  const close = (o: boolean) => {
    if (!o) {
      setFiles([]);
      setResult(null);
      setNewRepo('');
      setReplace(false);
    }
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Import Playwright tests</DialogTitle>
          <DialogDescription>
            Upload <code>.spec.ts</code>/<code>.test.ts</code> files and helpers, or one ZIP of a whole project. Uploaded code is stored and versioned; tests are discovered with <code>playwright test --list</code> inside an isolated sandbox. <code>node_modules</code> and package scripts are never installed or run.
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <>
            <label
              className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-6 text-center hover:border-primary/60 focus-within:ring-2 focus-within:ring-ring"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                setFiles([...e.dataTransfer.files]);
              }}
            >
              {isZip ? <FileArchive className="size-6 text-primary" /> : <Upload className="size-6 text-muted-foreground" />}
              <span className="text-sm">{files.length ? files.map((f) => f.name).join(', ') : 'Drop files here or click to choose'}</span>
              <span className="text-xs text-muted-foreground">.ts .js .json .csv .md · or a .zip (max 50 files per upload)</span>
              <input type="file" multiple className="sr-only" accept=".ts,.tsx,.js,.mjs,.cjs,.json,.csv,.txt,.md,.zip,.env.example" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Target repository</Label>
                <Input value={newRepo} onChange={(e) => setNewRepo(e.target.value)} placeholder={repository ? `${repository.name} (current) — or type a new name` : 'New repository name'} />
              </div>
              <div className="space-y-1">
                <Label>Into folder (optional)</Label>
                <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. tests/auth" />
              </div>
            </div>
            {isZip && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={replace} onCheckedChange={(v) => setReplace(v === true)} />
                Replace the repository contents (files missing from the ZIP are deleted in a new revision; history is kept)
              </label>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button disabled={!files.length || (!repository && !newRepo.trim())} loading={upload.isPending} onClick={() => upload.mutate()}>
                <Upload /> Upload
              </Button>
            </DialogFooter>
          </>
        ) : (
          <div className="space-y-3 text-sm">
            <p>
              Revision <b>{result.revision}</b> · {result.changed} changed file(s) · {result.testFiles.length} test file(s). Discovery: <b>{result.discovery}</b>
            </p>
            {!!result.warnings.length && (
              <div className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning">
                {result.warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
              </div>
            )}
            {!!result.skipped.length && (
              <details className="text-xs text-muted-foreground">
                <summary>{result.skipped.length} entries skipped</summary>
                <ul className="mt-1 max-h-40 overflow-y-auto font-mono">
                  {result.skipped.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </details>
            )}
            <ul className="max-h-48 overflow-y-auto rounded-md border border-border p-2 font-mono text-xs">
              {result.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
